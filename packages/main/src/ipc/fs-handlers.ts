import { err, ok, type Result } from '@nexnote/shared';
import type { DirEntry, FileInfo, RenameLinkedResult, TagStat } from '@nexnote/shared';
import * as pathLib from 'node:path';
import type { IpcRegistrar } from './registrar';
import { createNote, renameWithLinks, scanTags } from '../fs/page-ops';
import { MetadataStore } from '../document/metadata-store';
import { isDocumentPath } from '../document/document-domain';
import type { IpcServices } from './services';
import { tCurrent } from '@nexnote/shared';

/** fs:* — vault 沙箱文件能力。 */
export function registerFsHandlers(registrar: IpcRegistrar): void {
  const recordWrite = async (services: IpcServices, summary: string): Promise<void> => {
    services.git.scheduleAutoCommit(summary);
    // Git status is advisory; a slow/broken status query must not fail the FS mutation.
    try {
      services.windows.sendToMainWindow('git:statusChanged', await services.git.status());
    } catch {
      // The write already succeeded and the debounce remains scheduled.
    }
  };

  registrar.register('fs:readTextFile', async ({ path }, services): Promise<Result<string>> =>
    ok(await services.fs.readTextFile(path)),
  );
  registrar.register(
    'fs:writeTextFile',
    async ({ path, content, createParentDirs }, services): Promise<Result<FileInfo>> => {
      const result = await services.fs.writeTextFile(path, content, createParentDirs ?? true);
      await recordWrite(services, tCurrent('git.service.autosummary.save', { path }));
      return ok(result);
    },
  );
  registrar.register(
    'fs:createTextFile',
    async (
      { path, content, createParentDirs },
      services,
    ): Promise<Result<{ file: FileInfo | null; created: boolean }>> => {
      const result = await services.fs.createTextFile(path, content, createParentDirs ?? true);
      if (result.created) await recordWrite(services, tCurrent('git.service.autosummary.create', { path }));
      return ok(result);
    },
  );
  registrar.register(
    'fs:importBinaryFile',
    async (
      { path, data, suggestionName, mime, createParentDirs, overwrite },
      services,
    ): Promise<Result<{ path: string }>> => {
      // renderer 传 base64，这里解码成 Buffer 再交给 fs 服务；不接受 node Buffer 类型，
      // 避免类型穿越 IPC 边界。mime 仅校验语义，不用于写入。
      if (typeof data !== 'string' || data.length === 0) {
        return {
          ok: false,
          error: tCurrent('fs.error.PAYLOAD_DATA_EMPTY'),
          code: 'IPC_PAYLOAD_INVALID',
        };
      }
      let buffer;
      try {
        buffer = Buffer.from(data, 'base64');
      } catch (e) {
        return {
          ok: false,
          error: tCurrent('fs.error.PAYLOAD_DATA_INVALID_BASE64', {
            message: (e as Error).message,
          }),
          code: 'IPC_PAYLOAD_INVALID',
        };
      }
      const target = suggestionName ?? path;
      const result = await services.fs.importBinaryFile(target, buffer, {
        createParentDirs: createParentDirs ?? true,
        overwrite: overwrite ?? false,
      });
      await recordWrite(services, tCurrent('git.service.autosummary.import', { path: result }));
      void mime;
      return ok({ path: result });
    },
  );
  registrar.register('fs:exists', async ({ path }, services): Promise<Result<boolean>> =>
    ok(await services.fs.exists(path)),
  );
  registrar.register('fs:stat', async ({ path }, services): Promise<Result<FileInfo | null>> =>
    ok(await services.fs.stat(path)),
  );
  registrar.register('fs:listDir', async ({ path }, services): Promise<Result<DirEntry[]>> =>
    ok(await services.fs.listDir(path)),
  );
  registrar.register(
    'fs:mkdir',
    async ({ path, recursive }, services): Promise<Result<FileInfo>> => {
      const result = await services.fs.mkdir(path, recursive ?? false);
      await recordWrite(services, tCurrent('git.service.autosummary.mkdir', { path }));
      return ok(result);
    },
  );
  registrar.register('fs:rename', async ({ from, to }, services): Promise<Result<FileInfo>> => {
    const before = await services.fs.stat(from);
    const result = await services.fs.rename(from, to);
    const root = services.vaultSession.getCurrent()?.root;
    if (root) {
      const metadata = new MetadataStore(root,services.fs.writes);
      if (before?.kind === 'directory') await metadata.renameUnder(from, to);
      else if (isDocumentPath(from)) await metadata.rename(from, to);
    }
    await recordWrite(services, tCurrent('git.service.autosummary.rename', { from, to }));
    return ok(result);
  });
  registrar.register('fs:delete', async ({ path, toTrash }, services): Promise<Result<void>> => {
    if (path.trim().length === 0 || path.trim() === '.')
      return err(tCurrent('fs.error.VAULT_ROOT_OPERATION'), 'VAULT_ROOT_OPERATION');
    const before = await services.fs.stat(path);
    if (toTrash) {
      const { abs } = await services.fs.resolve(path);
      try {
        await services.trash(abs);
      } catch {
        const name = pathLib.basename(abs);
        const ext = pathLib.extname(name);
        const stem = ext.length > 0 ? name.slice(0, -ext.length) : name;
        let target = `.trash/${name}`;
        if (await services.fs.exists(target)) target = `.trash/${stem}-${Date.now()}${ext}`;
        await services.fs.mkdir('.trash', true);
        await services.fs.rename(path, target);
      }
    } else {
      await services.fs.delete(path);
    }
    const root = services.vaultSession.getCurrent()?.root;
    if (root) {
      const metadata = new MetadataStore(root,services.fs.writes);
      if (before?.kind === 'directory') await metadata.removeUnder(path);
      else if (isDocumentPath(path)) await metadata.remove(path);
    }
    await recordWrite(services, tCurrent('git.service.autosummary.delete', { path }));
    return ok(undefined);
  });
  registrar.register(
    'fs:createNote',
    async ({ parentDir, name, content, format }, services): Promise<Result<FileInfo>> => {
      const root = services.vaultSession.getCurrent()?.root;
      const sidecar = root ? new MetadataStore(root,services.fs.writes) : undefined;
      // 新建文档正文保持纯 Markdown；产品创建时间由 sidecar metadata 维护。
      // 当用户在属性面板添加 created/updated 字段后，DEV-077 保存链路才负责维护它们。
      const result = await createNote(
        services.fs,
        parentDir,
        name,
        content,
        sidecar,
        format ?? 'native-block',
      );
      await recordWrite(services, tCurrent('git.service.autosummary.createNote', { path: result.path }));
      return ok(result);
    },
  );
  registrar.register(
    'document:getMetadata',
    async ({ path }, services): Promise<Result<Record<string, unknown> | null>> => {
      const root = services.vaultSession.getCurrent()?.root;
      if (!root) return err(tCurrent('vault.error.NO_VAULT'), 'NO_VAULT');
      if (!isDocumentPath(path)) return ok(null);
      return ok(await new MetadataStore(root,services.fs.writes).read(path));
    },
  );
  registrar.register(
    'fs:listTree',
    async ({ showAllFiles }, services): Promise<Result<DirEntry[]>> =>
      ok(await enrichTreeFormats(await services.fs.listTree(showAllFiles ?? false), services)),
  );
  registrar.register(
    'fs:renameLinked',
    async ({ from, to }, services): Promise<Result<RenameLinkedResult>> => {
      const before = await services.fs.stat(from);
      const result = await renameWithLinks(services.fs, from, to);
      const root = services.vaultSession.getCurrent()?.root;
      if (root) {
        const metadata = new MetadataStore(root,services.fs.writes);
        if (before?.kind === 'directory') await metadata.renameUnder(from, to);
        else if (isDocumentPath(from)) await metadata.rename(from, to);
      }
      await recordWrite(services, tCurrent('git.service.autosummary.renameLinked', { from, to }));
      return ok(result);
    },
  );
  registrar.register('fs:revealInFinder', async ({ path }, services): Promise<Result<void>> => {
    const { abs } = await services.fs.resolve(path);
    await services.revealItem(abs);
    return ok(undefined);
  });
  registrar.register('fs:scanTags', async (_payload, services): Promise<Result<TagStat[]>> =>
    ok(await scanTags(services.fs)),
  );
}

async function enrichTreeFormats(entries: DirEntry[], services: IpcServices): Promise<DirEntry[]> {
  const root = services.vaultSession.getCurrent()?.root;
  if (!root) return entries;
  const metadata = new MetadataStore(root,services.fs.writes);
  return Promise.all(
    entries.map(async (entry) => {
      if (entry.kind !== 'file' || !isDocumentPath(entry.path) || /\.docx$/i.test(entry.path))
        return entry;
      const value = await metadata.read(entry.path).catch(() => null);
      const format =
        value?.format === 'markdown'
          ? 'markdown'
          : value?.format === 'native-block'
            ? 'native-block'
            : undefined;
      return format ? { ...entry, format } : entry;
    }),
  );
}
