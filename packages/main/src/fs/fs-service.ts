import { visibleRead } from '../sync/file-visibility';
import { MetadataStore } from '../document/metadata-store';
import { safeVaultPath } from '../vault/vault-manager';
import { randomUUID } from 'node:crypto';
import { WriteGate, fingerprint, digest, type Change } from '../sync/write-gate';
import { VaultCoordinator, type Transaction } from '../sync/coordinator';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { DirEntry, FileInfo } from '@nexnote/shared';
import { isDocumentPath } from '../document/document-domain';
import { AppWriteTracker } from './app-write-tracker';
import { tCurrent } from '@nexnote/shared';

export class FsError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'FsError';
  }
}

/** vault 内始终不出现在树/扫描/链接更新中的目录名。 */
export const EXCLUDED_DIRS = new Set(['.nexnote', '.git', '.trash', 'node_modules']);

async function realpathOrNull(target: string): Promise<string | null> {
  try {
    return await fsp.realpath(target);
  } catch {
    return null;
  }
}

/**
 * vault 沙箱文件服务：所有渲染层文件操作都必须经此校验。
 * - path 一律是相对 vault 根的相对路径
 * - 拒绝绝对路径、.. 逃逸、符号链接逃逸（realpath 校验）
 * - 未打开 vault 时全部拒绝
 */
export class VaultFsService {
  readonly writes: WriteGate;
  constructor(
    private readonly getVaultRoot: () => string | null,
    private readonly appWrites: AppWriteTracker = new AppWriteTracker(),
    registry?: {
      verifySource?: (root: string, source: string) => Promise<void>;
      registerWrites(root: string, writes: { path: string; sha256: string | null }[]): void;
    },
    readonly coordinator = new VaultCoordinator(),
    private readonly generation: () => number = () => 0,
  ) {
    this.writes = new WriteGate(coordinator, {
      checkSource: registry?.verifySource?.bind(registry),
      onInstalled: (root, entry, id, parent) =>
        this.appWrites.record(path.join(root, entry.path), entry.expected, id, parent),
      onApplied: (root, entries) => {
        registry?.registerWrites(
          root,
          entries.map((e) => ({ path: e.path, sha256: e.expected })),
        );
      },
    });
  }

  capture() {
    const root = this.requireRoot();
    const revision = this.generation();
    return {
      root,
      check: () => {
        if (root !== this.getVaultRoot() || revision !== this.generation())
          throw new FsError('STALE_VAULT', 'STALE_VAULT');
      },
    };
  }
  async mutate<T>(work: (tx: Transaction) => Promise<T>, session = this.capture()) {
    session.check();
    return this.coordinator.run(session.root, 'save', async (tx) => {
      const assertHeld = () => {
        session.check();
        tx.assertHeld();
      };
      assertHeld();
      return work({ ...tx, assertHeld });
    });
  }
  async writeBytes(
    relPath: string,
    bytes: Buffer,
    base?: string | null,
    createParents = true,
    session = this.capture(),
  ) {
    const data = Buffer.from(bytes);
    return this.mutate(async (tx) => {
      const { abs, root } = await this.resolve(relPath);
      if (!createParents) await fsp.access(path.dirname(abs));
      const initial = base === undefined ? await fingerprint(abs) : base;
      await this.writes.apply(tx, [
        { path: path.relative(root, abs).split(path.sep).join('/'), base: initial, bytes: data },
      ]);
      return toFileInfo(relPath, await fsp.stat(abs));
    }, session);
  }
  /** 该绝对路径是否在 TTL 内由应用自身写入（watcher 事件 origin 判定）。 */
  isRecentAppWrite(absPath: string): boolean {
    return this.appWrites.isRecent(absPath);
  }

  private requireRoot(): string {
    const root = this.getVaultRoot();
    if (!root) throw new FsError(tCurrent('vault.error.NO_VAULT'), 'NO_VAULT');
    return root;
  }

  private assertNotVaultRoot(relPath: string): void {
    if (relPath.trim().length === 0 || relPath.trim() === '.') {
      throw new FsError(tCurrent('fs.error.VAULT_ROOT_OPERATION'), 'VAULT_ROOT_OPERATION');
    }
  }

  /** 解析相对路径为绝对路径并做沙箱校验。 */
  async resolve(relPath: string): Promise<{ root: string; abs: string }> {
    const root = await this.requireRoot();
    if (typeof relPath !== 'string') {
      throw new FsError(tCurrent('fs.error.INVALID_PATH_TYPE'), 'INVALID_PATH');
    }
    const normalized = relPath.trim();
    if (normalized.length === 0) return { root, abs: root };
    if (path.isAbsolute(normalized)) {
      throw new FsError(tCurrent('fs.error.ABSOLUTE_PATH', { path: normalized }), 'ABSOLUTE_PATH');
    }
    if (/^[a-zA-Z]:[\\/]/.test(normalized)) {
      throw new FsError(tCurrent('fs.error.ABSOLUTE_PATH', { path: normalized }), 'ABSOLUTE_PATH');
    }
    const abs = path.resolve(root, normalized);
    const relFromRoot = path.relative(root, abs);
    if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
      throw new FsError(tCurrent('fs.error.OUTSIDE_VAULT', { path: normalized }), 'OUTSIDE_VAULT');
    }
    // 符号链接逃逸：目标存在则校验 realpath，不存在则校验其父目录 realpath。
    // 注意 root 自身也需 realpath 规范化（如 macOS /var → /private/var）。
    const rootReal = (await realpathOrNull(root)) ?? root;
    const targetReal = await realpathOrNull(abs);
    const probe = targetReal ?? (await realpathOrNull(path.dirname(abs)));
    if (probe && !probe.startsWith(`${rootReal}${path.sep}`) && probe !== rootReal) {
      throw new FsError(
        tCurrent('fs.error.OUTSIDE_VAULT_AFTER_RESOLUTION', { path: normalized }),
        'OUTSIDE_VAULT',
      );
    }
    return { root, abs };
  }

  async stat(relPath: string): Promise<FileInfo | null> {
    const { abs } = await this.resolve(relPath);
    try {
      const st = await visibleRead(abs, () => fsp.stat(abs));
      return toFileInfo(relPath, st);
    } catch {
      return null;
    }
  }

  async exists(relPath: string): Promise<boolean> {
    return (await this.stat(relPath)) !== null;
  }

  async readTextFile(relPath: string): Promise<string> {
    const { abs } = await this.resolve(relPath);
    try {
      return await visibleRead(abs, () => fsp.readFile(abs, 'utf8'));
    } catch (e) {
      throw new FsError(
        tCurrent('fs.error.READ_FAILED', { path: relPath, message: (e as Error).message }),
        'READ_FAILED',
      );
    }
  }

  async writeTextFile(
    relPath: string,
    content: string,
    createParentDirs = true,
    expectedSha256?: string | null,
  ): Promise<FileInfo> {
    return this.writeBytes(relPath, Buffer.from(content), expectedSha256, createParentDirs);
  }

  async appendTextFile(
    relPath: string,
    content: string,
    createParentDirs = true,
  ): Promise<FileInfo> {
    return this.mutate(async (tx) => {
      const { root, abs } = await this.resolve(relPath);
      if (!createParentDirs) await fsp.access(path.dirname(abs));
      const old = await fsp.readFile(abs).catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
      await this.writes.apply(tx, [
        {
          path: path.relative(root, abs).split(path.sep).join('/'),
          base: digest(old),
          bytes: Buffer.concat([old ?? Buffer.alloc(0), Buffer.from(content)]),
        },
      ]);
      return toFileInfo(relPath, await fsp.stat(abs));
    });
  }

  async createTextFile(relPath: string, content: string, createParentDirs = true) {
    return this.mutate(async (tx) => {
      const { root, abs } = await this.resolve(relPath);
      const file = await this.stat(relPath);
      if (file) return { file, created: false };
      if (!createParentDirs) await fsp.access(path.dirname(abs));
      await this.writes.apply(tx, [
        {
          path: path.relative(root, abs).split(path.sep).join('/'),
          base: null,
          bytes: Buffer.from(content),
        },
      ]);
      return { file: toFileInfo(relPath, await fsp.stat(abs)), created: true };
    });
  }

  async importBinaryFile(
    relPath: string,
    data: Buffer,
    opts: {
      createParentDirs?: boolean;
      overwrite?: boolean;
      sidecar?: (file: string) => Promise<Change>;
    } = {},
    session = this.capture(),
  ): Promise<string> {
    const bytes = Buffer.from(data);
    return this.mutate(async (tx) => {
      const { root, abs } = await this.resolve(relPath);
      if (opts.createParentDirs === false) await fsp.access(path.dirname(abs));
      const ext = path.extname(abs);
      let target = abs;
      if (!opts.overwrite) {
        for (
          let i = 2;
          await fsp.stat(target).catch((e: NodeJS.ErrnoException) => {
            if (e.code === 'ENOENT') return null;
            throw e;
          });
          i++
        ) {
          if (!opts.createParentDirs)
            throw new FsError(
              tCurrent('docx.error.TARGET_EXISTS', { path: relPath }),
              'TARGET_EXISTS',
            );
          if (i > 10000) throw new FsError('IMPORT_FAILED', 'IMPORT_FAILED');
          target = path.join(path.dirname(abs), path.basename(abs, ext) + ' ' + i + ext);
        }
      }
      const file = path.relative(root, target).split(path.sep).join('/');
      const plan: Change[] = [
        { path: file, base: opts.overwrite ? await fingerprint(target) : null, bytes },
      ];
      if (opts.sidecar) plan.push(await opts.sidecar(file));
      await this.writes.apply(tx, plan);
      return file;
    }, session);
  }

  async listDir(relPath: string): Promise<DirEntry[]> {
    const { abs } = await this.resolve(relPath);
    let dirents;
    try {
      dirents = await fsp.readdir(abs, { withFileTypes: true });
    } catch (e) {
      throw new FsError(
        tCurrent('fs.error.READ_DIR_FAILED', { path: relPath, message: (e as Error).message }),
        'READ_DIR_FAILED',
      );
    }
    return dirents
      .filter((d) => relPath.trim() !== '' || !EXCLUDED_DIRS.has(d.name))
      .map((d) => ({
        name: d.name,
        path: relPath.trim().length === 0 ? d.name : `${relPath}/${d.name}`,
        kind: d.isDirectory() ? ('directory' as const) : ('file' as const),
      }))
      .sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }

  async mkdir(relPath: string, recursive = false): Promise<FileInfo> {
    return this.mutate(async (tx) => {
      const { root, abs } = await this.resolve(relPath);
      const file = path.relative(root, abs).split(path.sep).join('/');
      const existing = await this.stat(file);
      if (existing && recursive && existing.kind === 'directory') return existing;
      if (existing) throw new FsError('MKDIR_FAILED', 'MKDIR_FAILED');
      if (!recursive) await fsp.access(path.dirname(abs));
      await this.writes.apply(tx, [{ path: file, base: null, bytes: null, directory: 'mkdir' }]);
      return toFileInfo(file, await fsp.stat(abs));
    });
  }

  private async movePath(relative: string) {
    const { root, abs } = await this.resolve(relative);
    const file = path.relative(root, abs).split(path.sep).join('/');
    this.assertNotVaultRoot(file);
    if (
      /^\.(git|nexnote)(\/|$)/i.test(file) &&
      !/^\.nexnote\/sessions\/[a-f0-9]{64}\.txt$/.test(file)
    )
      throw new FsError('INVALID_PATH', 'INVALID_PATH');
    await safeVaultPath(abs);
    return file;
  }

  async planMove(tx: Transaction, fromRel: string, toRel?: string) {
    const from = await this.movePath(fromRel);
    const to = toRel === undefined ? undefined : await this.movePath(toRel);
    if (from === to) throw new FsError(tCurrent('fs.error.SAME_PATH'), 'SAME_PATH');
    const before = await this.stat(from);
    if (!before)
      throw new FsError(tCurrent('fs.error.SOURCE_NOT_FOUND', { path: from }), 'NOT_FOUND');
    if (to && (await this.exists(to)))
      throw new FsError(tCurrent('docx.error.TARGET_EXISTS', { path: to }), 'TARGET_EXISTS');
    if (to && to.toLowerCase().startsWith(from.toLowerCase() + '/'))
      throw new FsError(tCurrent('fs.error.INVALID_MOVE'), 'INVALID_MOVE');
    const isDir = before.kind === 'directory';
    const changes = await new MetadataStore(tx.root, this.writes).planMove(
      from,
      to && !to.startsWith('.trash/') ? to : undefined,
      isDir,
    );
    const walk = async (file: string) => {
      const abs = await safeVaultPath(path.join(tx.root, file));
      const stat = await fsp.lstat(abs);
      const dest = to && to + file.slice(from.length);
      if (stat.isDirectory()) {
        changes.push({ path: file, base: null, bytes: null, directory: 'rmdir' });
        if (dest) changes.push({ path: dest, base: null, bytes: null, directory: 'mkdir' });
        for (const name of await fsp.readdir(abs)) await walk(file + '/' + name);
      } else if (stat.isFile()) {
        const bytes = await fsp.readFile(abs);
        changes.push({ path: file, base: digest(bytes), bytes: null });
        if (dest) changes.push({ path: dest, base: null, bytes });
      } else throw Error('UNSAFE_WRITE_PATH');
    };
    await walk(from);
    tx.assertHeld();
    return { from, to, changes, isDir };
  }

  async rename(fromRel: string, toRel: string): Promise<FileInfo> {
    return this.mutate(async (tx) => {
      const { changes, to } = await this.planMove(tx, fromRel, toRel);
      await this.writes.apply(tx, changes);
      return toFileInfo(to!, await fsp.stat(path.join(tx.root, to!)));
    });
  }

  /**
   * 全量列出 vault 树（DEV-003 页面树初始加载）。
   * 始终排除 .nexnote/、.git/、.trash/；showAllFiles=false 时非 .md 文件也不返回。
   * 返回扁平列表（含目录自身），顺序稳定（目录先、同层按名称）。
   */
  async listTree(showAllFiles = false): Promise<DirEntry[]> {
    const root = await this.requireRoot();
    const out: DirEntry[] = [];
    const walk = async (relDir: string): Promise<void> => {
      const absDir = relDir === '' ? root : path.join(root, relDir);
      let dirents;
      try {
        dirents = await fsp.readdir(absDir, { withFileTypes: true });
      } catch {
        return;
      }
      dirents.sort((a, b) => a.name.localeCompare(b.name));
      for (const d of dirents) {
        if (EXCLUDED_DIRS.has(d.name)) continue;
        const rel = relDir === '' ? d.name : `${relDir}/${d.name}`;
        if (d.isDirectory()) {
          out.push({ name: d.name, path: rel, kind: 'directory' });
          await walk(rel);
        } else if (d.isFile()) {
          // 默认视图只返回文档（.md/.markdown/.docx）；showAllFiles 时返回全部文件。
          if (!showAllFiles && !isDocumentPath(d.name)) continue;
          out.push({ name: d.name, path: rel, kind: 'file' });
        }
      }
    };
    await walk('');
    return out;
  }

  async delete(relPath: string, trash?: (abs: string) => Promise<void>): Promise<void> {
    await this.mutate(async (tx) => {
      const file = await this.movePath(relPath);
      if (!(await this.exists(file))) return;
      const target = trash ? '.trash/' + randomUUID() + '/' + path.basename(file) : undefined;
      const { changes } = await this.planMove(tx, file, target);
      await this.writes.apply(tx, changes);
      if (trash && target) {
        const abs = path.join(tx.root, target);
        // The transaction has already preserved the complete tree in .trash.
        // If the OS recycle bin is unavailable leave the vault copy intact.
        try {
          await trash(abs);
        } catch {
          return;
        }
        await fsp.rmdir(path.dirname(abs)).catch(() => undefined);
      }
    });
  }
}

function toFileInfo(
  relPath: string,
  st: { isDirectory(): boolean; size: number; mtimeMs: number },
): FileInfo {
  return {
    path: relPath,
    name: path.basename(relPath),
    kind: st.isDirectory() ? 'directory' : 'file',
    size: st.size,
    modifiedAt: new Date(st.mtimeMs).toISOString(),
  };
}
