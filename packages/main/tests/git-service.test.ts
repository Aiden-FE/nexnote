import { createHash } from 'node:crypto';
import { VaultCoordinator } from '../src/sync/coordinator';
import { execFileSync } from 'node:child_process';
import { promises as fsp, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { simpleGit } from 'simple-git';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SyncEngine,
  sanitizeGitProcessEnv,
  GitServiceError,
  DEFAULT_DEBOUNCE_MS,
  DEBOUNCE_RANGE_MS,
  isVaultSyncGuardedPath,
  normalizeDebounceMs,
  sanitizeRemoteText,
} from '../src/git/sync-engine';
import type { GitStatus } from '@nexnote/shared';

const SKIP = process.env.NEXNOTE_SKIP_GIT_TESTS === '1';
const isWindows = process.platform === 'win32';

function gitBinary(): string {
  return process.env.NEXNOTE_TEST_GIT ?? 'git';
}

function removeTempTree(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EBUSY')
      throw error;
  }
}

function countBufferOccurrences(haystack: Buffer, needle: Buffer): number {
  let count = 0;
  let offset = 0;
  while ((offset = haystack.indexOf(needle, offset)) >= 0) {
    count += 1;
    offset += needle.length;
  }
  return count;
}

function systemGitAvailable(): boolean {
  try {
    execFileSync(gitBinary(), ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function configureTestIdentity(repository: string): void {
  execFileSync(gitBinary(), ['config', 'user.name', 'NexNote Tests'], {
    cwd: repository,
    stdio: 'ignore',
  });
  execFileSync(gitBinary(), ['config', 'user.email', 'tests@nexnote.local'], {
    cwd: repository,
    stdio: 'ignore',
  });
}

const runIfGit = (): boolean => !SKIP && systemGitAvailable();

let root: string;
let service: SyncEngine;
async function registerEdit(abs: string) {
  const bytes = await fsp.readFile(abs).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  service.registerWrites(root, [
    {
      path: path.relative(root, abs).split(path.sep).join('/'),
      sha256: bytes === null ? null : createHash('sha256').update(bytes).digest('hex'),
    },
  ]);
}

let coordinator: VaultCoordinator;

beforeEach(() => {
  if (!runIfGit()) return;
  root = mkdtempSync(path.join(tmpdir(), 'nexnote-git-test-'));
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');

  vi.stubEnv('GIT_CONFIG_GLOBAL', process.platform === 'win32' ? 'NUL' : '/dev/null');
  coordinator = new VaultCoordinator();
  service = new SyncEngine({
    coordinator,
    useSystemGit: true,
    defaultDebounceMs: 50,
    minCommitIntervalMs: 0,
  });
  service.setRoot(root);
});

afterEach(async () => {
  if (!runIfGit() || !root) return;
  service.cancelAutoCommit();
  service.stopAutoSync();
  await coordinator.drain(root, async () => {});
  vi.unstubAllEnvs();
  service.setRoot(null);
  // Windows 上 simple-git 子进程退出与句柄释放存在毫秒级竞态；交给 Node 的
  // maxRetries 重试（覆盖 EBUSY/ENOTEMPTY/EPERM），而不是在测试里手写 sleep。
  removeTempTree(root);
});

describe.runIf(runIfGit())('SyncEngine（系统 Git，临时仓库）', () => {
  it('initialize 创建仓库、写 .gitignore（ADR-0016 整 .nexnote/ ignore）、提交初始版本', async () => {
    // DEV-083：`.nexnote/` 整目录 ignore，UI/config 状态仅在本设备保留。
    await fsp.mkdir(path.join(root, '.nexnote', 'index'), { recursive: true });
    await fsp.writeFile(path.join(root, '.nexnote', 'config.json'), '{"version":1}');
    await fsp.writeFile(path.join(root, '.nexnote', 'index', 'blob.bin'), 'idx');
    await fsp.writeFile(path.join(root, 'README.md'), '# 临时测试');
    await fsp.mkdir(path.join(root, '.nexnote', 'metadata'), { recursive: true });
    await fsp.writeFile(
      path.join(root, '.nexnote', 'metadata', 'cGFnZS5tZA.json'),
      '{"format":"markdown"}',
    );

    const result = await service.initialize(root);
    expect(result.status.repository).toBe(true);
    const ignore = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    // DEV-100：运行时产物忽略，但文档 sidecar 元数据目录随仓库同步。
    expect(ignore).toMatch(/^\.nexnote\/\*$/m);
    expect(ignore).toMatch(/^!\.nexnote\/metadata\/$/m);
    expect(ignore).toMatch(/^\.nexnote\/metadata\/\*\.tmp-\*$/m);
    expect(ignore).not.toMatch(/!\/\.nexnote\/config\.json/);
    expect(ignore).not.toMatch(/!\/\.nexnote\/layout\.json/);
    expect(ignore).toMatch(/^\.DS_Store$/m);
    expect(ignore).toMatch(/^Thumbs\.db$/m);
    expect(ignore).toMatch(/^desktop\.ini$/m);
    expect(isVaultSyncGuardedPath('.nexnote/metadata/cGFnZS5tZA.json')).toBe(false);
    expect(isVaultSyncGuardedPath('.nexnote/metadata/cGFnZS5tZA.json.tmp-1-a')).toBe(true);

    // config/layout MUST NOT be tracked; the index MUST NOT be tracked.
    const tracked = await simpleGit({ baseDir: root, binary: gitBinary() }).raw(['ls-files']);
    expect(tracked).not.toContain('.nexnote/config.json');
    expect(tracked).not.toContain('.nexnote/index/');
    // DEV-100：文档 sidecar 随仓库跟踪（format 跨设备不丢）。
    expect(tracked).toContain('.nexnote/metadata/cGFnZS5tZA.json');

    const log = await service.timeline();
    expect(log.length).toBe(1);
    expect(log[0]!.kind).toBe('initial');
    expect(log[0]!.isHead).toBe(true);
  });

  it('继承宿主拦截变量（编辑器/SSH/askpass 等）时 initialize 不被 simple-git 拦截', async () => {
    // 宿主 shell（如 VS Code 集成终端）遗留的这些变量会被 simple-git
    // block-unsafe-operations 插件拦截；剥离 + unsafe 豁免后 initialize 必须照常工作。
    const polluted = [
      'GIT_EDITOR',
      'GIT_SEQUENCE_EDITOR',
      'EDITOR',
      'GIT_PROXY_COMMAND',
      'GIT_EXTERNAL_DIFF',
      'GIT_CONFIG_COUNT',
      'GIT_SSH_COMMAND',
      'GIT_SSH',
      'GIT_ASKPASS',
      'SSH_ASKPASS',
    ];
    const saved: Record<string, string | undefined> = {};
    for (const key of polluted) {
      saved[key] = process.env[key];
      process.env[key] = 'vim';
    }
    try {
      const result = await service.initialize(root);
      expect(result.status.repository).toBe(true);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('sanitizeGitProcessEnv 剥离拦截变量、保留 SSH 配置与常规环境', () => {
    const sanitized = sanitizeGitProcessEnv({
      GIT_EDITOR: 'vim',
      GIT_SEQUENCE_EDITOR: 'vim',
      EDITOR: 'vim',
      GIT_PROXY_COMMAND: 'proxy.sh',
      GIT_EXTERNAL_DIFF: 'difftool.sh',
      GIT_CONFIG_COUNT: '2',
      GIT_SSH_COMMAND: 'ssh -i ~/.ssh/id_ed25519',
      SSH_ASKPASS: '/usr/bin/ssh-askpass',
      PATH: '/usr/bin:/bin',
      HOME: '/Users/dev',
    });
    for (const key of [
      'GIT_EDITOR',
      'GIT_SEQUENCE_EDITOR',
      'EDITOR',
      'GIT_PROXY_COMMAND',
      'GIT_EXTERNAL_DIFF',
      'GIT_CONFIG_COUNT',
    ]) {
      expect(sanitized).not.toHaveProperty(key);
    }
    // SSH/askpass 是 vault 远程同步的真实依赖，必须原样保留（由 unsafe 豁免放行）。
    expect(sanitized.GIT_SSH_COMMAND).toBe('ssh -i ~/.ssh/id_ed25519');
    expect(sanitized.SSH_ASKPASS).toBe('/usr/bin/ssh-askpass');
    expect(sanitized.PATH).toBe('/usr/bin:/bin');
    expect(sanitized.HOME).toBe('/Users/dev');
  });

  it('显式提交身份覆盖 NexNote 提交且不改写仓库 Git 配置', async () => {
    service.setCommitIdentity({
      name: '  Desk Author  ',
      email: '  desk@example.com  ',
    });
    await service.initialize(root);
    const git = simpleGit({ baseDir: root, binary: gitBinary() });

    expect(
      (await git.raw(['config', '--local', '--get', 'user.name']).catch(() => '')).trim(),
    ).toBe('');
    expect(
      (await git.raw(['config', '--local', '--get', 'user.email']).catch(() => '')).trim(),
    ).toBe('');
    expect((await service.timeline())[0]).toMatchObject({
      author: 'Desk Author',
      authorEmail: 'desk@example.com',
    });

    await fsp.writeFile(path.join(root, 'manual.md'), 'manual');
    await registerEdit(path.join(root, 'manual.md'));
    await service.commitManual('manual identity check');
    expect((await service.timeline())[0]).toMatchObject({
      author: 'Desk Author',
      authorEmail: 'desk@example.com',
    });
  });

  it('未配置身份时继承 Git 配置，逐字段覆盖后清除可恢复继承', async () => {
    await service.initialize(root);
    expect((await service.timeline())[0]).toMatchObject({
      author: 'NexNote',
      authorEmail: 'noreply@nexnote.local',
    });

    configureTestIdentity(root);
    const file = path.join(root, 'identity.md');
    await fsp.writeFile(file, 'one');
    await registerEdit(file);
    await service.commitAuto('inherit git identity');
    expect((await service.timeline())[0]).toMatchObject({
      author: 'NexNote Tests',
      authorEmail: 'tests@nexnote.local',
    });

    service.setCommitIdentity({ name: 'Override Name' });
    await fsp.writeFile(file, 'two');
    await registerEdit(file);
    await service.commitAuto('override name only');
    expect((await service.timeline())[0]).toMatchObject({
      author: 'Override Name',
      authorEmail: 'tests@nexnote.local',
    });

    service.setCommitIdentity({});
    await fsp.writeFile(file, 'three');
    await registerEdit(file);
    await service.commitAuto('restore inherited identity');
    expect((await service.timeline())[0]).toMatchObject({
      author: 'NexNote Tests',
      authorEmail: 'tests@nexnote.local',
    });
  });

  it('同步护栏识别 OS 元数据和 .nexnote 运行时产物（DEV-083/ADR-0016 无 allowlist）', () => {
    expect(isVaultSyncGuardedPath('.DS_Store')).toBe(true);
    expect(isVaultSyncGuardedPath('docs/.DS_Store')).toBe(true);
    expect(isVaultSyncGuardedPath('Thumbs.db')).toBe(true);
    expect(isVaultSyncGuardedPath('assets/desktop.ini')).toBe(true);
    expect(isVaultSyncGuardedPath('.nexnote/index/index.db')).toBe(true);
    // DEV-083：config/layout 现在也在 `.nexnote/` ignore 范围内。
    expect(isVaultSyncGuardedPath('.nexnote/config.json')).toBe(true);
    expect(isVaultSyncGuardedPath('.nexnote/layout.json')).toBe(true);
    expect(isVaultSyncGuardedPath('page.md')).toBe(false);
  });

  it('二进制文档关闭 Git 跟踪时从索引移除，保留磁盘文件且幂等', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.mkdir(path.join(root, 'nested'), { recursive: true });
    for (const name of ['a.docx', 'nested/b.xlsx', 'nested/c.xmind', 'note.md']) {
      await fsp.writeFile(path.join(root, name), name);
    }
    await git.add(['.']);
    await git.commit('tracked');

    // DEV-098：*.docx 不再由 untrackBinaryDocuments 管理（只有 xlsx / xmind）。
    expect(await service.untrackBinaryDocuments(root)).toBe(2);
    expect((await git.raw(['ls-files', '-z'])).split('\0').filter(Boolean)).toEqual([
      'a.docx',
      'note.md',
    ]);
    expect(await fsp.readFile(path.join(root, 'a.docx'), 'utf8')).toBe('a.docx');
    expect(await fsp.readFile(path.join(root, 'nested/b.xlsx'), 'utf8')).toBe('nested/b.xlsx');
    expect(await fsp.readFile(path.join(root, 'nested/c.xmind'), 'utf8')).toBe('nested/c.xmind');
    expect(await service.untrackBinaryDocuments(root)).toBe(0);
  });

  it('initialize 升级旧仓库时 untrack 本地产物和 OS 元数据（DEV-083：包含 config/layout）', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.mkdir(path.join(root, '.nexnote', 'index'), { recursive: true });
    await fsp.writeFile(path.join(root, '.nexnote', 'config.json'), '{}');
    await fsp.writeFile(path.join(root, '.nexnote', 'layout.json'), '{}');
    await fsp.writeFile(path.join(root, '.nexnote', 'index', 'legacy.db'), 'local');
    await fsp.writeFile(path.join(root, '.DS_Store'), 'metadata');
    await git.add(['.']);
    await git.commit('legacy vault');

    await service.initialize(root);

    const tracked = (await git.raw(['ls-files'])).split('\n');
    // DEV-083：config/layout 也从索引移除
    expect(tracked).not.toContain('.nexnote/config.json');
    expect(tracked).not.toContain('.nexnote/layout.json');
    expect(tracked).not.toContain('.nexnote/index/legacy.db');
    expect(tracked).not.toContain('.DS_Store');
    // 文件仍在磁盘
    expect(await fsp.readFile(path.join(root, '.nexnote', 'config.json'), 'utf8')).toBe('{}');
    expect(await fsp.readFile(path.join(root, '.nexnote', 'layout.json'), 'utf8')).toBe('{}');
    expect(await fsp.readFile(path.join(root, '.nexnote', 'index', 'legacy.db'), 'utf8')).toBe(
      'local',
    );
    expect(await fsp.readFile(path.join(root, '.DS_Store'), 'utf8')).toBe('metadata');
  });

  it.each(['manual', 'auto'] as const)(
    'ensureSyncGuard 后 %s 提交实际迁移 HEAD，保留磁盘',
    async (mode) => {
      const git = simpleGit({ baseDir: root, binary: gitBinary() });
      await git.init();
      await git.addConfig('user.name', 'NexNote');
      await git.addConfig('user.email', 'noreply@nexnote.local');
      await fsp.mkdir(path.join(root, '.nexnote', 'index'), { recursive: true });
      await fsp.writeFile(path.join(root, '.nexnote', 'index', 'legacy.db'), 'local');
      await fsp.writeFile(path.join(root, '.DS_Store'), 'metadata');
      await fsp.writeFile(path.join(root, 'page.md'), 'v1');
      await git.add(['.']);
      await git.commit('legacy vault');

      const before = await git.revparse('HEAD');
      await service.ensureSyncGuard(root);
      expect(await git.revparse('HEAD')).toBe(before);
      // 用户删除新生成的模板时拒绝使用旧指纹。恢复模板后再确认迁移。
      const template = await fsp.readFile(path.join(root, '.gitignore'));
      await fsp.rm(path.join(root, '.gitignore'));
      await expect(service.commitManual('drift')).rejects.toThrow('WRITE_DRIFT');
      expect(await git.revparse('HEAD')).toBe(before);
      await fsp.writeFile(path.join(root, '.gitignore'), template);
      if (mode === 'manual') await service.commitManual('after migration');
      else {
        await expect(service.commitAuto('after migration')).rejects.toThrow('UNREGISTERED_WRITE');
        expect(await git.revparse('HEAD')).toBe(before);
        await service.commitManual('explicit migration');
      }
      expect(await git.revparse('HEAD')).not.toBe(before);
      expect(await fsp.readFile(path.join(root, '.DS_Store'), 'utf8')).toBe('metadata');

      const headPaths = (await git.raw(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n');
      expect(headPaths).not.toContain('.nexnote/index/legacy.db');
      expect(headPaths).not.toContain('.DS_Store');
      expect(headPaths).toContain('page.md');
    },
  );

  it('目录压缩和 pathspec magic 不会使违规文件进入提交', async () => {
    await service.initialize(root);
    await fsp.rm(path.join(root, '.gitignore'));
    await fsp.mkdir(path.join(root, 'notes'), { recursive: true });
    await fsp.writeFile(path.join(root, 'notes', '.DS_Store'), 'metadata');
    await fsp.writeFile(path.join(root, isWindows ? 'evil.md' : ':evil.md'), 'literal');

    await registerEdit(path.join(root, isWindows ? 'evil.md' : ':evil.md'));
    await service.commitManual('literal paths');

    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    const head = (await git.raw(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n');
    expect(head).toContain(isWindows ? 'evil.md' : ':evil.md');
    expect(head).not.toContain('notes/.DS_Store');
  });

  it('仅有未跟踪违规文件时 HEAD 和 index 不变且磁盘文件保留', async () => {
    await service.initialize(root);
    await fsp.rm(path.join(root, '.gitignore'));
    await fsp.mkdir(path.join(root, 'notes'), { recursive: true });
    const metadata = path.join(root, 'notes', '.DS_Store');
    await fsp.writeFile(metadata, 'metadata');
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    // Establish the missing-template baseline first: its tracked deletion must not
    // masquerade as a guarded-only change in the commit under test.
    await git.raw(['add', '-u', '--', '.gitignore']);
    await git.commit('remove template baseline');
    const before = await git.revparse('HEAD');

    await service.commitManual('only guarded');

    expect(await git.revparse('HEAD')).toBe(before);
    expect(await git.raw(['diff', '--cached', '--name-only', '-z'])).toBe('');
    await expect(git.raw(['ls-files', '--error-unmatch', 'notes/.DS_Store'])).rejects.toThrow();
    expect(await fsp.readFile(metadata, 'utf8')).toBe('metadata');
  });

  it('正常模板存在时跳过日志只记录违规文件数量', async () => {
    await service.initialize(root);
    await fsp.mkdir(path.join(root, 'notes'), { recursive: true });
    await fsp.writeFile(path.join(root, 'notes', '.DS_Store'), 'metadata');
    await fsp.writeFile(path.join(root, 'Thumbs.db'), 'metadata');
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    try {
      await service.commitManual('guard count');
      expect(info).toHaveBeenCalledWith('[git] sync guard skipped:', 2);
      expect(info.mock.calls.flat().join(' ')).not.toContain('.DS_Store');
      expect(info.mock.calls.flat().join(' ')).not.toContain('Thumbs.db');
    } finally {
      info.mockRestore();
    }
  });

  it('HEAD 普通文件替换为同名目录时递归吸入被阻止', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'notes'), 'v1');
    await git.add(['.']);
    await git.commit('file baseline');

    await fsp.rm(path.join(root, 'notes'));
    await fsp.mkdir(path.join(root, 'notes'));
    await fsp.writeFile(path.join(root, 'notes', '.DS_Store'), 'metadata');

    service.registerWrites(root, [{ path: 'notes', sha256: null }]);
    await service.commitManual('file became directory');

    const head = (await git.raw(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n');
    expect(head).not.toContain('notes');
    expect(head).not.toContain('notes/.DS_Store');
    expect(await fsp.readFile(path.join(root, 'notes', '.DS_Store'), 'utf8')).toBe('metadata');
    await expect(git.raw(['ls-files', '--error-unmatch', 'notes/.DS_Store'])).rejects.toThrow();
  });

  it('目录内预暂存违规文件不会被叶子 staging 吸入', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'doc.md'), 'v1');
    await git.add(['.']);
    await git.commit('base');
    await fsp.mkdir(path.join(root, 'bundle'), { recursive: true });
    await fsp.writeFile(path.join(root, 'bundle', 'note.md'), 'content');
    await fsp.writeFile(path.join(root, 'bundle', '.DS_Store'), 'metadata');
    await git.raw(['add', '-f', '--', 'bundle/.DS_Store']);

    await registerEdit(path.join(root, 'bundle/note.md'));
    await service.commitManual('leaf staging');

    const head = (await git.raw(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n');
    expect(head).toContain('bundle/note.md');
    expect(head).not.toContain('bundle/.DS_Store');
    await expect(git.raw(['ls-files', '--error-unmatch', 'bundle/.DS_Store'])).rejects.toThrow();
  });

  it('预暂存允许文件不会泄漏，预暂存违规文件会作为迁移删除提交', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'staged.md'), 'v1');
    await fsp.writeFile(path.join(root, '.DS_Store'), 'v1');
    await git.add(['.']);
    await git.commit('base');
    await service.ensureSyncGuard(root);
    await fsp.writeFile(path.join(root, 'staged.md'), 'v2');
    await fsp.writeFile(path.join(root, '.DS_Store'), 'v2');
    await git.raw(['add', '-f', '--', 'staged.md', '.DS_Store']);

    await service.commitManual('staged isolation');

    const head = (await git.raw(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n');
    expect(head).not.toContain('.DS_Store');
    expect(await git.show(['HEAD:staged.md'])).toBe('v1');
    expect((await git.status()).staged).toContain('staged.md');
  });

  it('真实 cached deletion 不被 NexNote 提交吸收', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'a.md'), 'v1');
    await git.add(['.']);
    await git.commit('base');
    await fsp.rm(path.join(root, 'a.md'));
    await git.raw(['add', '-u', '--', 'a.md']);
    const headBefore = await git.revparse('HEAD');
    const cachedBefore = await git.raw(['diff', '--cached', '--name-status', '-z', '--no-renames']);
    const porcelainBefore = await git.raw(['status', '--porcelain=v1', '-z', '--no-renames']);

    await service.commitManual('must preserve cached deletion');

    expect(await git.revparse('HEAD')).toBe(headBefore);
    expect(await git.show(['HEAD:a.md'])).toBe('v1');
    expect(await git.raw(['diff', '--cached', '--name-status', '-z', '--no-renames'])).toBe(
      cachedBefore,
    );
    expect(await git.raw(['status', '--porcelain=v1', '-z', '--no-renames'])).toBe(porcelainBefore);
  });

  it('预暂存修改后删除文件不被吸收删除，保留用户 staged 状态', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'a.md'), 'v1');
    await git.add(['.']);
    await git.commit('base');
    // Stage v2, then delete from disk. The staged v2 blob and deletion intent belong to
    // the user; NexNote's commit must neither remove a.md from HEAD nor touch the index.
    await fsp.writeFile(path.join(root, 'a.md'), 'v2');
    await git.add(['--', 'a.md']);
    await fsp.rm(path.join(root, 'a.md'));
    const before = await git.revparse('HEAD');
    const indexOidBefore = (await git.raw(['ls-files', '-s', '--', 'a.md'])).trim().split(/\s+/)[1];

    await service.commitManual('must not delete staged-after-delete');

    expect(await git.revparse('HEAD')).toBe(before);
    expect(await git.show(['HEAD:a.md'])).toBe('v1');
    const indexLine = (await git.raw(['ls-files', '-s', '--', 'a.md'])).trim();
    const indexOidAfter = indexLine.split(/\s+/)[1];
    expect(indexOidAfter).toBe(indexOidBefore);
    if (!indexOidAfter) throw new Error('index OID missing after commit');
    const blob = await git.raw(['cat-file', '-p', indexOidAfter]);
    expect(blob).toBe('v2');
  });

  it('预暂存文件被替换为目录时不受 NexNote 提交影响', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'a.md'), 'v1');
    await git.add(['.']);
    await git.commit('base');
    // Stage v2 first, then replace the worktree file with a directory. The staged a.md
    // file owns the `a.md/` namespace, so inner.md must not enter NexNote's commit.
    await fsp.writeFile(path.join(root, 'a.md'), 'v2');
    await git.add(['--', 'a.md']);
    const indexOidBefore = (await git.raw(['ls-files', '-s', '--', 'a.md'])).trim().split(/\s+/)[1];
    await fsp.rm(path.join(root, 'a.md'));
    await fsp.mkdir(path.join(root, 'a.md'));
    await fsp.writeFile(path.join(root, 'a.md', 'inner.md'), 'inner');
    const before = await git.revparse('HEAD');
    const stagedBefore = await git.raw(['status', '--porcelain=v1', '-z', '--no-renames']);

    await service.commitManual('must not touch directory replacement');

    expect(await git.revparse('HEAD')).toBe(before);
    expect(await git.show(['HEAD:a.md'])).toBe('v1');
    expect((await git.raw(['ls-files', '-s', '--', 'a.md'])).trim().split(/\s+/)[1]).toBe(
      indexOidBefore,
    );
    expect(await git.raw(['status', '--porcelain=v1', '-z', '--no-renames'])).toBe(stagedBefore);
    await expect(git.raw(['ls-files', '--error-unmatch', 'a.md/inner.md'])).rejects.toThrow();
  });

  it('预暂存 rename 源和目标都不会被 NexNote 提交吸收', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await git.addConfig('user.name', 'NexNote');
    await git.addConfig('user.email', 'noreply@nexnote.local');
    await fsp.writeFile(path.join(root, 'old.md'), 'content\n');
    await git.add(['.']);
    await git.commit('base');
    await fsp.rename(path.join(root, 'old.md'), path.join(root, 'new.md'));
    await git.add(['--all']);
    const stagedRename = await git.raw(['status', '--porcelain=v1', '-z', '--no-renames']);
    const before = await git.revparse('HEAD');

    await service.commitManual('must not absorb staged rename');

    expect(await git.revparse('HEAD')).toBe(before);
    expect(await git.show(['HEAD:old.md'])).toBe('content\n');
    const after = await git.raw(['status', '--porcelain=v1', '-z', '--no-renames']);
    expect(after).toBe(stagedRename);
  });

  it('删除 .gitignore 后手动提交仍不会暂存同步护栏路径', async () => {
    await service.initialize(root);
    await fsp.rm(path.join(root, '.gitignore'));
    await fsp.writeFile(path.join(root, 'page.md'), '# changed');
    await fsp.writeFile(path.join(root, '.DS_Store'), 'metadata');
    await fsp.mkdir(path.join(root, '.nexnote', 'index'), { recursive: true });
    await fsp.writeFile(path.join(root, '.nexnote', 'index', 'index.db'), 'db');

    await registerEdit(path.join(root, 'page.md'));
    await service.commitManual('guarded commit');

    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    const tracked = (await git.raw(['ls-files'])).split('\n');
    expect(tracked).toContain('page.md');
    expect(tracked).not.toContain('.DS_Store');
    expect(tracked).not.toContain('.nexnote/index/index.db');
    const subject = await git.raw(['log', '-1', '--pretty=%s']);
    expect(subject).toContain('guarded commit');
  });

  it('无用户规则时普通数据库正常提交', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, 'user.db'), 'database-bytes');
    await registerEdit(path.join(root, 'user.db'));
    await service.commitManual('user db');

    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    expect((await git.raw(['ls-tree', '-r', '--name-only', 'HEAD'])).split('\n')).toContain(
      'user.db',
    );
    expect(await git.show(['HEAD:user.db'])).toBe('database-bytes');
    expect(await fsp.readFile(path.join(root, 'user.db'), 'utf8')).toBe('database-bytes');
  });

  it('ensureSyncGuard 保留用户规则字节、幂等且不泛屏蔽用户数据库', async () => {
    const original = '# user rules\n*.db\n!keep.db  \n';
    await fsp.writeFile(path.join(root, '.gitignore'), original);
    await simpleGit({ baseDir: root, binary: gitBinary() }).init();

    await service.ensureSyncGuard(root);
    const once = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    await service.ensureSyncGuard(root);
    const twice = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');

    expect(once.endsWith(original)).toBe(true);
    expect(twice).toBe(once);
    expect(once).not.toMatch(/^\.nexnote\/.*\.db/m);
    expect(once).not.toMatch(/^\*\.sqlite/m);
  });

  it('ensureSyncGuard 迁移 ADR-0016 旧整目录 ignore 块（DEV-100 sidecar 例外生效）', async () => {
    const legacy = [
      '# NexNote: ignore the entire .nexnote/ runtime directory (index, cache, locks,',
      '# database, and per-device UI/session state). See ADR-0016.',
      '.nexnote/',
      '# NexNote: operating-system metadata never belongs in the knowledge base.',
      '.DS_Store',
      'Thumbs.db',
      'desktop.ini',
      '# my rule',
      '*.bak',
    ].join('\n');
    await fsp.writeFile(path.join(root, '.gitignore'), `${legacy}\n`);
    await simpleGit({ baseDir: root, binary: gitBinary() }).init();

    await service.ensureSyncGuard(root);
    const once = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');

    // 旧整目录规则被替换：sidecar 例外生效，且旧 `.nexnote/` 不再作为用户规则后置覆盖。
    expect(once).toMatch(/^\.nexnote\/\*$/m);
    expect(once).toMatch(/^!\.nexnote\/metadata\/$/m);
    expect(once.match(/^\.nexnote\/$/gm)).toBeNull();
    // 用户规则逐字保留在后置位。
    expect(once).toContain('# my rule');
    expect(once).toContain('*.bak');
    // 幂等。
    await service.ensureSyncGuard(root);
    expect(await fsp.readFile(path.join(root, '.gitignore'), 'utf8')).toBe(once);
  });

  it('ensureSyncGuard 迁移 ADR-0003 全忽略残留块（DEV-083 剥 allowlist 后遗留形态）', async () => {
    const legacy = [
      '# NexNote: ignore the entire .nexnote/ runtime directory by default, then re-allow',
      '# versioned, reconstructible configuration files. See ADR 0003.',
      '.nexnote/',
      '# NexNote: operating-system metadata never belongs in the knowledge base.',
      '.DS_Store',
      'Thumbs.db',
      'desktop.ini',
    ].join('\n');
    await fsp.writeFile(path.join(root, '.gitignore'), `${legacy}\n`);
    await simpleGit({ baseDir: root, binary: gitBinary() }).init();

    await service.ensureSyncGuard(root);
    const once = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    expect(once).toMatch(/^!\.nexnote\/metadata\/$/m);
    expect(once).not.toContain('ADR 0003');
    expect(once.match(/^\.nexnote\/$/gm)).toBeNull();
  });

  it('非 UTF-8 用户字节经模板前置后逐字节保留', async () => {
    const original = Buffer.from([0x23, 0x20, 0xff, 0x0a]);
    await fsp.writeFile(path.join(root, '.gitignore'), original);
    await simpleGit({ baseDir: root, binary: gitBinary() }).init();

    await service.ensureSyncGuard(root);

    const result = await fsp.readFile(path.join(root, '.gitignore'));
    expect(result.subarray(result.length - original.length)).toEqual(original);
    expect([...result]).toContain(0xff);
    expect(Buffer.from(result).includes(Buffer.from([0xef, 0xbf, 0xbd]))).toBe(false);
  });

  it.each([
    { eol: '\n', label: 'LF' },
    { eol: '\r\n', label: 'CRLF' },
  ])('$label 模板移动保留相邻用户行边界与反转语义', async ({ eol }) => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    const userBefore = Buffer.from(`!/.DS_Store${eol}`, 'utf8');
    const template = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join(eol)}${eol}`, 'utf8');
    const userAfter = Buffer.from(`# tail${eol}`, 'utf8');
    await fsp.writeFile(
      path.join(root, '.gitignore'),
      Buffer.concat([userBefore, template, userAfter]),
    );
    await fsp.writeFile(path.join(root, '.DS_Store'), 'metadata');

    await service.ensureSyncGuard(root);

    const result = await fsp.readFile(path.join(root, '.gitignore'));
    const canonical = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join('\n')}\n`, 'utf8');
    expect(result.subarray(0, canonical.length)).toEqual(canonical);
    expect(result.subarray(canonical.length)).toEqual(Buffer.concat([userBefore, userAfter]));
    expect(countBufferOccurrences(result, canonical)).toBe(1);
    expect((await git.raw(['check-ignore', '.DS_Store'])).trim()).toBe('');
  });

  it.each([
    { eol: '\n', label: 'LF' },
    { eol: '\r\n', label: 'CRLF' },
  ])('$label 非行首伪模板不遮蔽后续合法模板', async ({ eol }) => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    const template = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join(eol)}${eol}`, 'utf8');
    const inline = Buffer.concat([Buffer.from('# inline ', 'utf8'), template]);
    const between = Buffer.from(`!/.DS_Store${eol}${eol}`, 'utf8');
    await fsp.writeFile(path.join(root, '.gitignore'), Buffer.concat([inline, between, template]));
    await fsp.writeFile(path.join(root, '.DS_Store'), 'metadata');

    await service.ensureSyncGuard(root);

    const result = await fsp.readFile(path.join(root, '.gitignore'));
    const canonical = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join('\n')}\n`, 'utf8');
    expect(result.subarray(0, canonical.length)).toEqual(canonical);
    expect(result.subarray(canonical.length)).toEqual(Buffer.concat([inline, between]));
    expect(
      result.subarray(canonical.length).indexOf(Buffer.concat([Buffer.from('\n'), canonical])),
    ).toBe(-1);
    expect(result.includes(inline)).toBe(true);
    expect((await git.raw(['check-ignore', '.DS_Store'])).trim()).toBe('');
  });

  it('中间 CRLF 模板同样移动一次并保留前后用户字节', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    const prefix = Buffer.from('before.txt\r\n\r\n', 'utf8');
    const crlfTemplate = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join('\r\n')}\r\n`, 'utf8');
    const suffix = Buffer.from('\r\nafter.txt\r\n', 'utf8');
    await fsp.writeFile(
      path.join(root, '.gitignore'),
      Buffer.concat([prefix, crlfTemplate, suffix]),
    );

    await service.ensureSyncGuard(root);

    const result = await fsp.readFile(path.join(root, '.gitignore'));
    const canonical = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join('\n')}\n`, 'utf8');
    expect(result.subarray(0, canonical.length)).toEqual(canonical);
    expect(countBufferOccurrences(result, canonical)).toBe(1);
    expect(result.includes(prefix.subarray(0, 'before.txt'.length))).toBe(true);
    expect(result.includes(Buffer.from('after.txt\r\n'))).toBe(true);
    expect(result.includes(crlfTemplate)).toBe(false);
  });

  it('BOM 用户规则经模板前置后仍保持真实 Git ignore 语义', async () => {
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.init();
    await fsp.writeFile(path.join(root, '.gitignore'), '\uFEFFsecret.txt\n');
    await fsp.writeFile(path.join(root, 'secret.txt'), 'secret');
    expect((await git.raw(['check-ignore', 'secret.txt'])).trim()).toBe('secret.txt');

    await service.ensureSyncGuard(root);

    expect((await git.raw(['check-ignore', 'secret.txt'])).trim()).toBe('secret.txt');
    expect((await fsp.readFile(path.join(root, '.gitignore'), 'utf8')).startsWith('\uFEFF')).toBe(
      true,
    );
  });

  it('拒绝 .. 折叠经过 symlink 的根路径，Git 操作不落到外部目录', async () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'nexnote-dotdot-parent-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'nexnote-dotdot-outside-'));
    const safeVault = path.join(parent, 'vault');
    await fsp.mkdir(safeVault);
    // /parent/link -> outside ；再以 /parent/link/../vault 形式折叠绕过
    await fsp.symlink(outside, path.join(parent, 'link'), isWindows ? 'junction' : 'dir');
    const folded = `${parent}${path.sep}link${path.sep}..${path.sep}vault`;
    const outsideGitignore = path.join(outside, '.gitignore');
    try {
      await expect(service.writeDefaultGitignore(folded)).rejects.toMatchObject({
        code: 'INVALID_PATH',
      });
      await expect(fsp.access(outsideGitignore)).rejects.toThrow();
      // 中间组件同样覆盖：link 本身存在于 folded 路径中间。
      const nested = `${parent}${path.sep}link${path.sep}..${path.sep}deeper`;
      await expect(service.writeDefaultGitignore(nested)).rejects.toMatchObject({
        code: 'INVALID_PATH',
      });
    } finally {
      removeTempTree(parent);
      removeTempTree(outside);
    }
  });

  it('ensureSyncGuard 拒绝 vault 根 symlink，不写入外部目录', async () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'nexnote-vault-link-parent-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'nexnote-vault-link-outside-'));
    const linkedRoot = path.join(parent, 'vault');
    await fsp.symlink(outside, linkedRoot, isWindows ? 'junction' : 'dir');
    try {
      await expect(service.writeDefaultGitignore(linkedRoot)).rejects.toMatchObject({
        code: 'SYMLINK_COMPONENT',
      });
      await expect(fsp.access(path.join(outside, '.gitignore'))).rejects.toThrow();
    } finally {
      removeTempTree(parent);
      removeTempTree(outside);
    }
  });

  it.skipIf(isWindows)('ensureSyncGuard 拒绝 .gitignore symlink，不写入知识库外部', async () => {
    const outside = path.join(tmpdir(), `nexnote-ignore-${Date.now()}`);
    await fsp.writeFile(outside, 'outside');
    await fsp.symlink(outside, path.join(root, '.gitignore'));
    await simpleGit({ baseDir: root, binary: gitBinary() }).init();
    try {
      await expect(service.ensureSyncGuard(root)).rejects.toMatchObject({ code: 'INVALID_PATH' });
      expect(await fsp.readFile(outside, 'utf8')).toBe('outside');
    } finally {
      await fsp.rm(outside, { force: true });
    }
  });

  it('ensureSyncGuard 拒绝 .gitignore 硬链接，不写入共享 inode', async () => {
    const outside = path.join(tmpdir(), `nexnote-ignore-hardlink-${Date.now()}`);
    await fsp.writeFile(outside, 'outside');
    await fsp.link(outside, path.join(root, '.gitignore'));
    await simpleGit({ baseDir: root, binary: gitBinary() }).init();
    try {
      await expect(service.ensureSyncGuard(root)).rejects.toMatchObject({ code: 'INVALID_PATH' });
      expect(await fsp.readFile(outside, 'utf8')).toBe('outside');
    } finally {
      await fsp.rm(outside, { force: true });
    }
  });

  it('空库 initialize 共用护栏并生成可识别的初始提交', async () => {
    await service.initialize(root);
    expect((await service.timeline())[0]).toMatchObject({ kind: 'initial', isHead: true });
    expect(await fsp.readFile(path.join(root, '.gitignore'), 'utf8')).toContain('.nexnote/');
  });

  it('normalizeDebounceMs 收敛到合法区间并回退默认', () => {
    expect(normalizeDebounceMs(undefined)).toBe(DEFAULT_DEBOUNCE_MS);
    expect(normalizeDebounceMs(NaN)).toBe(DEFAULT_DEBOUNCE_MS);
    expect(normalizeDebounceMs('x')).toBe(DEFAULT_DEBOUNCE_MS);
    // under min → min ; over max → max ; fractional → rounded
    expect(normalizeDebounceMs(1)).toBe(DEBOUNCE_RANGE_MS.min);
    expect(normalizeDebounceMs(DEBOUNCE_RANGE_MS.max + 1000)).toBe(DEBOUNCE_RANGE_MS.max);
    expect(normalizeDebounceMs(1500.4)).toBe(1500);
  });

  it('setDebounceMs 持久化到 SyncEngine 并被 scheduleAutoCommit 使用', async () => {
    await service.initialize(root);
    const accepted = service.setDebounceMs(1234);
    expect(accepted).toBe(1234);
    expect(service.getDebounceMs()).toBe(1234);
    // clamp below min
    expect(service.setDebounceMs(10)).toBe(DEBOUNCE_RANGE_MS.min);
    // scheduleAutoCommit with no arg uses the configured debounce
    const file = path.join(root, 'debounce.md');
    await fsp.writeFile(file, 'v1');
    const started = Date.now();
    await registerEdit(file);
    service.scheduleAutoCommit('debounce');
    // 500ms floor must fire; on shared runners the commit lands later, so poll until it does.
    const deadline = Date.now() + 10_000;
    let log = await service.timeline();
    while (
      Date.now() < deadline &&
      !log.some((e) => e.kind === 'auto' && e.message.includes('debounce'))
    ) {
      await new Promise((r) => setTimeout(r, 50));
      log = await service.timeline();
    }
    expect(log.some((e) => e.kind === 'auto' && e.message.includes('debounce'))).toBe(true);
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it('scheduleAutoCommit 对每次调用的 override 同样强制 500ms 下限', async () => {
    await service.initialize(root);
    const file = path.join(root, 'notes', 'page.md');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, 'v1');
    await registerEdit(file);
    service.scheduleAutoCommit('保存 notes/page.md', 50);
    // CI 共享 runner 的 FS 抖动会让 init/auto 提交落地晚于固定 sleep；按截止时间轮询而非猜时序。
    const waitForCommits = async (count: number, deadlineMs: number) => {
      const deadline = Date.now() + deadlineMs;
      let log = await service.timeline();
      while (Date.now() < deadline && log.length < count) {
        await new Promise((r) => setTimeout(r, 50));
        log = await service.timeline();
      }
      return log;
    };
    await waitForCommits(2, 10_000);
    const log = await service.timeline();
    expect(log).toHaveLength(2);
    expect(log[0]!.kind).toBe('auto');
    expect(log[0]!.message).toMatch(/保存 notes\/page\.md/);
  });

  it('restore and preview reject root, lexical directory, and symlink escape targets', async () => {
    await service.initialize(root);
    const commit = (await service.timeline())[0]!.hash;
    await expect(service.restoreFile('.', commit)).rejects.toMatchObject({ code: 'INVALID_PATH' });
    await expect(service.previewRestore('notes/.', commit)).rejects.toMatchObject({
      code: 'INVALID_PATH',
    });

    const outside = mkdtempSync(path.join(tmpdir(), 'nexnote-restore-outside-'));
    try {
      await fsp.writeFile(path.join(outside, 'secret.md'), 'secret');
      await fsp.symlink(outside, path.join(root, 'escape'), isWindows ? 'junction' : 'dir');
      await expect(service.previewRestore('escape/secret.md', commit)).rejects.toMatchObject({
        code: 'INVALID_PATH',
      });
      await expect(service.restoreFile('escape/secret.md', commit)).rejects.toMatchObject({
        code: 'INVALID_PATH',
      });
    } finally {
      removeTempTree(outside);
    }
  });

  it('auto commit refuses conflict marker files even without unmerged index state', async () => {
    await service.initialize(root);
    await fsp.writeFile(
      path.join(root, 'marker.md'),
      '<<<<<<< local\na\n=======\nb\n>>>>>>> remote\n',
    );
    await service.commitAuto('不得提交标记冲突');
    expect(
      (await service.timeline()).every((entry) => !entry.message.includes('不得提交标记冲突')),
    ).toBe(true);
  });

  it('cloneInto 拒绝经过 symlink 祖先的目标且不写入外部目录', async () => {
    const parent = mkdtempSync(path.join(tmpdir(), 'nexnote-clone-link-parent-'));
    const outside = mkdtempSync(path.join(tmpdir(), 'nexnote-clone-link-outside-'));
    const linked = path.join(parent, 'linked');
    await fsp.symlink(outside, linked, isWindows ? 'junction' : 'dir');
    try {
      await expect(service.cloneInto('unused', linked, 'vault')).rejects.toMatchObject({
        code: 'SYMLINK_COMPONENT',
      });
      expect(await fsp.readdir(outside)).toEqual([]);
    } finally {
      removeTempTree(parent);
      removeTempTree(outside);
    }
  });

  it('remote text strips credentials before IPC-facing results', () => {
    const secret = 'https://alice:token-123@example.test/repo.git?access_token=abc&token=def';
    const proxy = 'http://proxy-user:proxy-password@example.test:8080';
    const redacted = sanitizeRemoteText(`${secret} via ${proxy}`);
    expect(redacted).not.toContain('token-123');
    expect(redacted).not.toContain('abc');
    expect(redacted).not.toContain('def');
    expect(redacted).not.toContain('proxy-user');
    expect(redacted).not.toContain('proxy-password');
    expect(redacted).toContain('https://***@');
    expect(redacted).toContain('http://***@');
  });

  it('remote text strips modern credential variants', () => {
    const samples = [
      'Authorization: Bearer sk-live-abcdef123',
      'Authorization: Basic dXNlcjpwYXNz',
      'Authorization: Token ghp_1234567890',
      'fatal: client_secret=supersecret call failed',
      "remote: api_key: 'AKIA1234567890'",
      'https://example.test/repo?client_secret=cs-1&api_key=ak-1',
    ];
    for (const sample of samples) {
      const redacted = sanitizeRemoteText(sample);
      expect(redacted, sample).not.toContain('sk-live-abcdef123');
      expect(redacted, sample).not.toContain('dXNlcjpwYXNz');
      expect(redacted, sample).not.toContain('ghp_1234567890');
      expect(redacted, sample).not.toContain('supersecret');
      expect(redacted, sample).not.toContain('AKIA1234567890');
      expect(redacted, sample).not.toContain('cs-1');
      expect(redacted, sample).not.toContain('ak-1');
    }
  });

  it('commitManual 创建带 manual 前缀的提交，kind=manual', async () => {
    await service.initialize(root);
    const file = path.join(root, 'manual.md');
    await fsp.writeFile(file, 'manual content');
    await registerEdit(file);
    const result = await service.commitManual('首次手写提交');
    expect(result.status.repository).toBe(true);
    const log = await service.timeline();
    expect(log[0]!.kind).toBe('manual');
    expect(log[0]!.message).toMatch(/nexnote:manual:/);
  });

  it('onStatusChanged 在 initialize / commitAuto / commitManual / restoreFile 后触发', async () => {
    const events: Array<Record<string, unknown>> = [];
    service.onStatusChanged((status) => events.push({ ...status }));
    await service.initialize(root);
    expect(events.length).toBe(1);
    expect(events[0]!.repository).toBe(true);

    await fsp.writeFile(path.join(root, 'events.md'), 'v1');
    await registerEdit(path.join(root, 'events.md'));
    await service.commitAuto('自动保存');
    expect(events.length).toBe(2);

    await fsp.writeFile(path.join(root, 'events.md'), 'v2');
    await registerEdit(path.join(root, 'events.md'));
    await service.commitManual('手动保存');
    expect(events.length).toBe(3);

    const log = await service.timeline();
    await service.restoreFile('events.md', log[1]!.hash);
    expect(events.length).toBe(4);
    service.onStatusChanged(null);
  });

  it('setRoot(null) 取消待执行的自动提交（不会在关闭后提交）', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, 'pending.md'), 'uncommitted');
    service.scheduleAutoCommit('不应提交', 30);
    service.setRoot(null);
    await new Promise((r) => setTimeout(r, 200));
    // 重新指回 root 验证：没有任何 auto 提交产生
    service.setRoot(root);
    const log = await service.timeline();
    expect(log.some((entry) => entry.message.includes('不应提交'))).toBe(false);
    // 工作区仍有未提交变更
    const status = await service.status();
    expect(status.changed).toBeGreaterThan(0);
  });

  it('timeline(path) 只返回涉及指定文件的提交（--follow）', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, 'A.md'), 'A1');
    await registerEdit(path.join(root, 'A.md'));
    await service.commitAuto('保存 A.md');
    await fsp.writeFile(path.join(root, 'B.md'), 'B1');
    await registerEdit(path.join(root, 'B.md'));
    await service.commitAuto('保存 B.md');
    const onlyA = await service.timeline('A.md');
    expect(onlyA.length).toBe(1);
    expect(onlyA[0]!.message).toMatch(/A\.md/);
  });

  it('预览 + 恢复：写两个版本，restoreFile 生成新提交且内容回到目标版本', async () => {
    await service.initialize(root);
    const file = path.join(root, 'doc.md');
    await fsp.writeFile(file, 'line1\n');
    await registerEdit(file);
    await service.commitAuto('版本 1');
    await fsp.writeFile(file, 'line1\nline2 new\n');
    await registerEdit(file);
    await service.commitAuto('版本 2');
    // An unrelated staged edit must not be included in the restore commit.
    await fsp.writeFile(path.join(root, 'unrelated.md'), 'keep staged\n');
    const git = simpleGit({ baseDir: root, binary: gitBinary() });
    await git.add(['unrelated.md']);
    const log = await service.timeline();
    const target = log[1]!.hash;
    const preview = await service.previewRestore('doc.md', target);
    expect(preview.target).toBe('line1\n');
    const restore = await service.restoreFile('doc.md', target);
    expect(restore.message).toMatch(/恢复/);
    const after = await fsp.readFile(file, 'utf8');
    expect(after).toBe('line1\n');
    const newLog = await service.timeline();
    expect(newLog[0]!.kind).toBe('restore');
    expect(newLog[0]!.message).toMatch(/nexnote:restore:/);
    const restoreFiles = await git.raw(['show', '--pretty=format:', '--name-only', 'HEAD']);
    expect(restoreFiles.trim()).toBe('doc.md');
    expect((await git.status()).staged).toContain('unrelated.md');
  });

  it('远程：file:// 本地 bare 仓库 push 与 pull 完整往返', async () => {
    const remoteRoot = mkdtempSync(path.join(tmpdir(), 'nexnote-remote-'));
    execFileSync(gitBinary(), ['init', '--bare', '--initial-branch=master', remoteRoot], {
      stdio: 'ignore',
    });
    try {
      await service.initialize(root);
      const events: Array<{ remote: string | null; ahead: number; behind: number }> = [];
      service.onStatusChanged((status) => events.push(status));
      await fsp.writeFile(path.join(root, 'shared.md'), 'hello from local\n');
      await registerEdit(path.join(root, 'shared.md'));
      await service.commitAuto('本地初稿');
      const add = await service.addRemote('origin', remoteRoot);
      expect(add.status.remote).toBe('origin');
      expect(events.at(-1)?.remote).toBe('origin');
      // 推送当前分支
      execFileSync(gitBinary(), ['push', '-u', 'origin', 'HEAD'], { cwd: root, stdio: 'ignore' });
      expect((await service.status()).ahead).toBe(0);

      // 在远端裸仓基础上新建一个克隆，模拟协作方
      const otherRoot = mkdtempSync(path.join(tmpdir(), 'nexnote-clone-'));
      try {
        execFileSync(gitBinary(), ['clone', remoteRoot, otherRoot], { stdio: 'ignore' });
        configureTestIdentity(otherRoot);
        const newRemoteLog = path.join(otherRoot, 'shared.md');
        await fsp.writeFile(newRemoteLog, 'hello from local\nadd a new line\n');
        execFileSync(gitBinary(), ['add', '.'], { cwd: otherRoot, stdio: 'ignore' });
        execFileSync(gitBinary(), ['commit', '-m', 'collaborator edit'], {
          cwd: otherRoot,
          stdio: 'ignore',
        });
        execFileSync(gitBinary(), ['push'], { cwd: otherRoot, stdio: 'ignore' });

        // 主仓库拉取应看到新提交
        const beforePullEvents = events.length;
        const pulled = await service.pull();
        expect(pulled.status.repository).toBe(true);
        expect(events.length).toBeGreaterThan(beforePullEvents);
        const afterPull = await fsp.readFile(path.join(root, 'shared.md'), 'utf8');
        expect(afterPull).toBe('hello from local\nadd a new line\n');
      } finally {
        removeTempTree(otherRoot);
      }

      // 本地再修改推回
      await fsp.writeFile(
        path.join(root, 'shared.md'),
        'hello from local\nadd a new line\nlocal ack\n',
      );
      await registerEdit(path.join(root, 'shared.md'));
      await service.commitManual('本地回写');
      const beforePushEvents = events.length;
      const pushed = await service.push();
      expect(pushed.status.ahead).toBe(0);
      expect(events.length).toBeGreaterThan(beforePushEvents);
    } finally {
      removeTempTree(remoteRoot);
    }
  });

  it('远程预检失败时抛 REMOTE_AUTH_FAILED', async () => {
    await service.initialize(root);
    await expect(
      service.addRemote('origin', 'https://127.0.0.1:1/never.git'),
    ).rejects.toMatchObject({
      code: 'REMOTE_AUTH_FAILED',
    });
  });

  it('pull 遇到分叉先阻塞，显式 merge 才产生冲突', async () => {
    const remoteRoot = mkdtempSync(path.join(tmpdir(), 'nexnote-remote-conflict-'));
    try {
      execFileSync(gitBinary(), ['init', '--bare', '--initial-branch=master', remoteRoot], {
        stdio: 'ignore',
      });
      await service.initialize(root);
      await fsp.writeFile(path.join(root, 'c.md'), 'A\nB\nC\n');
      await registerEdit(path.join(root, 'c.md'));
      await service.commitAuto('base');
      await service.addRemote('origin', remoteRoot);
      execFileSync(gitBinary(), ['push', '-u', 'origin', 'HEAD'], { cwd: root, stdio: 'ignore' });

      // 分叉：本地修改并提交
      await fsp.writeFile(path.join(root, 'c.md'), 'A\nlocal-edited\nC\n');
      await registerEdit(path.join(root, 'c.md'));
      await service.commitAuto('local edit');

      // 在远端裸仓的镜像上添加提交
      const shadow = mkdtempSync(path.join(tmpdir(), 'nexnote-shadow-'));
      try {
        execFileSync(gitBinary(), ['clone', remoteRoot, shadow], { stdio: 'ignore' });
        configureTestIdentity(shadow);
        await fsp.writeFile(path.join(shadow, 'c.md'), 'A\nremote-edited\nC\n');
        execFileSync(gitBinary(), ['add', '.'], { cwd: shadow, stdio: 'ignore' });
        execFileSync(gitBinary(), ['commit', '-m', 'remote edit'], {
          cwd: shadow,
          stdio: 'ignore',
        });
        execFileSync(gitBinary(), ['push'], { cwd: shadow, stdio: 'ignore' });
      } finally {
        removeTempTree(shadow);
      }

      await expect(service.pull()).rejects.toMatchObject({ code: 'DIVERGED' });
      expect((await service.status()).conflict).toBe(false);
      expect(() =>
        execFileSync(gitBinary(), ['merge', '--no-edit', '@{u}'], { cwd: root, stdio: 'ignore' }),
      ).toThrow();
      expect((await service.status()).conflict).toBe(true);
      const beforeAuto = (await service.timeline()).length;
      await service.commitAuto('不得提交未解决冲突');
      const afterAuto = await service.timeline();
      expect(afterAuto).toHaveLength(beforeAuto);
      expect(afterAuto.every((entry) => !entry.message.includes('不得提交未解决冲突'))).toBe(true);
    } finally {
      removeTempTree(remoteRoot);
    }
  });

  it('addRemote 拒绝带 .. 的非法路径', async () => {
    await service.initialize(root);
    await expect(service.addRemote('origin', '../../../etc/passwd')).rejects.toBeInstanceOf(
      GitServiceError,
    );
  });

  it('previewRestore 对不存在文件返回 null current，对目标内容返回', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, 'doc.md'), 'origin\n');
    await registerEdit(path.join(root, 'doc.md'));
    await service.commitAuto('seed');
    await fsp.rm(path.join(root, 'doc.md'));
    await registerEdit(path.join(root, 'doc.md'));
    await service.commitAuto('remove');
    const log = await service.timeline();
    const before = log[1]!.hash;
    const preview = await service.previewRestore('doc.md', before);
    expect(preview.current).toBeNull();
    expect(preview.target).toBe('origin\n');
  });
});

// DEV-076：sync 阶段事件应经 syncProgressListener 全局可监听。
// 包括自动同步触发的那一次——修复前 setInterval 内部传 onProgress: undefined，
// 导致 UI 完全静默收不到阶段/终态文案，spinner 也没法收尾。
describe.runIf(runIfGit())('DEV-076 SyncEngine syncProgressListener 全局可达', () => {
  it('未绑定目标时直接报告 error，不发虚假的 fetching 事件', async () => {
    await service.initialize(root);
    const events: Array<{ phase: string; message?: string }> = [];
    service.onSyncProgress((event) => events.push(event));
    try {
      await service.sync({ strategy: 'rebase' });
    } catch {
      // 没有远程时必然报错；本测试只关心 listener 是否被调用
    } finally {
      service.onSyncProgress(null);
    }
    expect(events.length).toBeGreaterThan(0);
    expect(events[0]!.phase).toBe('error');
    expect(events.some((e) => e.phase === 'done' || e.phase === 'error')).toBe(true);
  });

  it('configureAutoSync 的 sync 调用注入 syncProgressListener 作为 onProgress（等价验证）', async () => {
    // 等价验证"自动同步路径"的全局 listener 可达性：
    // 注册 listener → configureAutoSync → 等一次 setInterval 触发
    // → 验证 sync() 收到 onProgress 与 listener 是同一引用。
    // 若实现回退为 onProgress: undefined（DEV-076 修复前），此测试失败。
    // 注意：intervalSec 会被 Math.round，最小非零值是 1 秒。
    await service.initialize(root);
    const listener = vi.fn();
    service.onSyncProgress(listener);

    let capturedOnProgress: unknown = undefined;
    let callCount = 0;
    const originalSync = service.sync.bind(service);
    Object.defineProperty(service, 'sync', {
      value: (async (options: Parameters<typeof service.sync>[0]) => {
        callCount += 1;
        capturedOnProgress = options.onProgress;
        // 不真正跑 git（避免 1s 窗口内被 IO 拖过），返回占位 status
        return { message: 'skip', status: baseStatusForTest() };
      }) as typeof service.sync,
      writable: true,
      configurable: true,
    });

    service.configureAutoSync(1, 'rebase');
    await new Promise((r) => setTimeout(r, 1600));
    service.stopAutoSync();
    Object.defineProperty(service, 'sync', {
      value: originalSync,
      writable: true,
      configurable: true,
    });
    service.onSyncProgress(null);

    expect(callCount).toBeGreaterThan(0);
    expect(capturedOnProgress).toBe(listener);
  });
});

describe.runIf(runIfGit())('DEV-088 sync() dirty 工作树守卫与 .gitignore 重复块收敛', () => {
  // DEV-088 §期望行为 §1/§3：
  //  - 工作区有用户可见内容（.md / docx / xlsx / xmind）时 sync() 抛 WORKTREE_DIRTY
  //    （与 pull() 行为一致），doctor 引导用户先 commit / stash。
  //  - 工作区仅 .gitignore 含两份 ADR-0016 模板块时 sync() 主动调
  //    writeDefaultGitignore 把重复块收敛掉再继续。
  //  - 工作区仅 .gitignore 但不含重复块（用户其他手动改动）时抛 WORKTREE_DIRTY。

  it('sync() 在 dirty .md 上抛 WORKTREE_DIRTY（对齐 pull() 守卫）', async () => {
    await service.initialize(root);
    // 制造一个用户可见的未提交修改（.md 文件）
    await fsp.writeFile(path.join(root, 'note.md'), '# hello\n');

    await expect(service.sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'WORKTREE_DIRTY',
    });
    // 文件不应被 sync 路径触碰
    expect(await fsp.readFile(path.join(root, 'note.md'), 'utf8')).toBe('# hello\n');
  });

  it('sync() 在 dirty .docx/.xlsx/.xmind 上抛 WORKTREE_DIRTY', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, 'sheet.xlsx'), 'PK\x03\x04fake');

    await expect(service.sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'WORKTREE_DIRTY',
    });
  });

  it('显式护栏处理重复块后 sync 保留模板', async () => {
    await service.initialize(root);
    // 模拟手动解冲突遗留：模板块重复出现两次
    const template = `${SyncEngine.GITIGNORE_LINES.join('\n')}\n`;
    await fsp.writeFile(path.join(root, '.gitignore'), template + '\n' + template);

    await service.ensureSyncGuard(root);
    await expect(service.sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'WORKTREE_DIRTY',
    });

    const result = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    const canonical = `${SyncEngine.GITIGNORE_LINES.join('\n')}\n`;
    // 收敛后只剩一份模板块，且模板块位于文件开头
    expect(result.startsWith(canonical)).toBe(true);
    expect(countBufferOccurrences(Buffer.from(result), Buffer.from(canonical))).toBe(1);
  });

  it('sync() 遇到 dirty .gitignore（无重复块）时抛 WORKTREE_DIRTY', async () => {
    await service.initialize(root);
    // 用户手改了 .gitignore 但不涉及模板块（追加一行自定义规则）
    const canonical = `${SyncEngine.GITIGNORE_LINES.join('\n')}\n`;
    await fsp.writeFile(path.join(root, '.gitignore'), canonical + 'my-custom-rule.txt\n');

    await expect(service.sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'WORKTREE_DIRTY',
    });
    // 用户内容不应被触碰
    const result = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    expect(result).toContain('my-custom-rule.txt');
  });

  it('sync() 遇到 dirty .gitignore（含重复块）+ dirty .md 时抛 WORKTREE_DIRTY（以 .md 为准）', async () => {
    await service.initialize(root);
    const template = `${SyncEngine.GITIGNORE_LINES.join('\n')}\n`;
    await fsp.writeFile(path.join(root, '.gitignore'), template + '\n' + template);
    await fsp.writeFile(path.join(root, 'note.md'), '# dirty\n');

    await expect(service.sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'WORKTREE_DIRTY',
    });
  });
});

function baseStatusForTest(): GitStatus {
  return {
    repository: true,
    branch: 'main',
    changed: 0,
    ahead: 0,
    behind: 0,
    remote: null,
    conflict: false,
    rebaseInProgress: false,
    usingSystemGit: true,
  };
}

describe.runIf(runIfGit())('DEV-082 rebase/merge in-progress 时的自动提交与中止', () => {
  // 现实里一个 paused rebase 是在 `git rebase` 撞到内容冲突时自然形成的，
  // 但生产 git 在没有 TTY 的测试环境里行为不稳（自动 3-way merge / rerere
  // 可能让 rebase 直接成功）。这里直接手工伪造 `.git/rebase-merge/` 的最小
  // 文件集，保证 SyncEngine.isRebaseOrMergeInProgress() 一定返回 true。
  async function setupPausedRebase(): Promise<{ cleanup: () => void }> {
    await service.initialize(root);
    const headSha = execFileSync(gitBinary(), ['rev-parse', 'HEAD'], { cwd: root })
      .toString()
      .trim();
    const rebaseDir = path.join(root, '.git', 'rebase-merge');
    mkdirSync(rebaseDir, { recursive: true });
    writeFileSync(path.join(rebaseDir, 'head-name'), 'refs/heads/master\n');
    writeFileSync(path.join(rebaseDir, 'onto'), `${headSha}\n`);
    writeFileSync(path.join(rebaseDir, 'orig-head'), `${headSha}\n`);
    writeFileSync(path.join(rebaseDir, 'msgnum'), '1\n');
    return {
      cleanup: () => {
        rmSync(rebaseDir, { recursive: true, force: true });
      },
    };
  }

  it('commitAuto 在 rebase 暂停时拒绝创建提交，不修改 HEAD', async () => {
    const { cleanup } = await setupPausedRebase();
    try {
      const before = execFileSync(gitBinary(), ['rev-parse', 'HEAD'], { cwd: root }).toString();
      const beforeCount = (await service.timeline()).length;
      const listener = vi.fn();
      service.onStatusChanged(listener);
      await fsp.writeFile(path.join(root, 'extra.md'), 'extra\n');
      await service.commitAuto('保存页面');
      const after = execFileSync(gitBinary(), ['rev-parse', 'HEAD'], { cwd: root }).toString();
      expect(after).toBe(before);
      expect((await service.timeline()).length).toBe(beforeCount);
      expect(listener).toHaveBeenCalled();
      const last = listener.mock.calls.at(-1)?.[0] as { rebaseInProgress?: boolean } | undefined;
      expect(last?.rebaseInProgress).toBe(true);
    } finally {
      cleanup();
    }
  });

  it('scheduleAutoCommit 在 rebase 暂停时调度窗口不落地为提交', async () => {
    const { cleanup } = await setupPausedRebase();
    try {
      await fsp.writeFile(path.join(root, 'extra.md'), 'extra\n');
      service.scheduleAutoCommit('保存页面', 50);
      await new Promise((resolve) => setTimeout(resolve, 200));
      const timeline = await service.timeline();
      expect(timeline.some((entry) => entry.message.includes('保存页面'))).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('孤立的 REBASE_HEAD 不再被误判为 rebase 进行中（DEV-106）', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, '.git', 'REBASE_HEAD'), '0123456789abcdef\n');

    const status = await service.status();
    expect(status.rebaseInProgress).toBe(false);

    // git 自身对这个状态同样视为“没有操作进行中”。
    const porcelain = execFileSync(gitBinary(), ['status', '--porcelain=v1'], {
      cwd: root,
      stdio: 'pipe',
    })
      .toString()
      .trim();
    expect(porcelain).toBe('');
    expect(await service.operationInProgress()).toBe(false);
  });

  it('preserveLocalAndAbortRebaseOrMerge 清理 rebase-merge/ 并回到干净 HEAD', async () => {
    const { cleanup } = await setupPausedRebase();
    try {
      const before = execFileSync(gitBinary(), ['rev-parse', 'HEAD'], { cwd: root }).toString();
      const result = await service.preserveLocalAndAbortRebaseOrMerge();
      expect(result.message).toMatch(/中止/);
      const gitDirRaw = execFileSync(gitBinary(), ['rev-parse', '--git-dir'], {
        cwd: root,
      }).toString();
      const gitDir = path.join(root, gitDirRaw.trim());
      const rebaseMergeExists = await fsp
        .access(path.join(gitDir, 'rebase-merge'))
        .then(() => true)
        .catch(() => false);
      const rebaseApplyExists = await fsp
        .access(path.join(gitDir, 'rebase-apply'))
        .then(() => true)
        .catch(() => false);
      expect(rebaseMergeExists).toBe(false);
      expect(rebaseApplyExists).toBe(false);
      const after = execFileSync(gitBinary(), ['rev-parse', 'HEAD'], { cwd: root }).toString();
      expect(after).toBe(before);
      const status = await service.status();
      expect(status.rebaseInProgress).toBe(false);
    } finally {
      cleanup();
    }
  });

  it('preserveLocalAndAbortRebaseOrMerge 在没有进行中操作时抛 NO_OPERATION', async () => {
    await service.initialize(root);
    await fsp.writeFile(path.join(root, 'doc.md'), 'hi\n');
    await registerEdit(path.join(root, 'doc.md'));
    await service.commitAuto('seed');
    await expect(service.preserveLocalAndAbortRebaseOrMerge()).rejects.toMatchObject({
      code: 'NO_OPERATION',
    });
  });

  it('preserveLocalAndAbortRebaseOrMerge 读取真实 rebase 的 orig-head 并保留本地提交', async () => {
    await service.initialize(root);
    configureTestIdentity(root);
    const branch = execFileSync(gitBinary(), ['branch', '--show-current'], { cwd: root })
      .toString()
      .trim();
    const git = (...args: string[]) =>
      execFileSync(gitBinary(), args, { cwd: root, stdio: 'pipe' });
    await fsp.writeFile(path.join(root, 'note.md'), 'base\n');
    git('add', 'note.md');
    git('commit', '-m', 'base note');
    git('branch', 'upstream');
    await fsp.writeFile(path.join(root, 'note.md'), 'local\n');
    git('add', 'note.md');
    git('commit', '-m', 'local note');
    const localHead = git('rev-parse', 'HEAD').toString().trim();
    git('checkout', 'upstream');
    await fsp.writeFile(path.join(root, 'note.md'), 'remote\n');
    git('add', 'note.md');
    git('commit', '-m', 'remote note');
    git('checkout', branch);

    expect(() => git('rebase', 'upstream')).toThrow();
    expect(await fsp.readFile(path.join(root, '.git', 'rebase-merge', 'orig-head'), 'utf8')).toBe(
      `${localHead}\n`,
    );
    const result = await service.preserveLocalAndAbortRebaseOrMerge();
    expect(result.aheadCount).toBe(1);
    expect(result.exported).toBe(1);
    expect(result.replayed).toBe(0);
    expect(result.failed).toEqual([]);
    const patches = (await fsp.readdir(path.join(root, result.recoveryDir))).filter((name) =>
      name.endsWith('.patch'),
    );
    expect(patches).toHaveLength(1);
    expect(await fsp.readFile(path.join(root, result.recoveryDir, patches[0]!), 'utf8')).toContain(
      'Subject: [PATCH] local note',
    );
    expect(git('rev-parse', 'HEAD').toString().trim()).toBe(localHead);
    expect(await fsp.readFile(path.join(root, 'note.md'), 'utf8')).toBe('local\n');
    expect((await service.status()).rebaseInProgress).toBe(false);
  });

  // DEV-090：应用自有文件（.gitignore）冲突应被自动收敛并让 rebase 走完，而不是中止。
  it('resolveConflictAndContinue 拒绝推测用户规则的顺序，保留冲突现场', async () => {
    await service.initialize(root);
    configureTestIdentity(root);
    const branch = execFileSync(gitBinary(), ['branch', '--show-current'], { cwd: root })
      .toString()
      .trim();
    const git = (...args: string[]) =>
      execFileSync(gitBinary(), args, { cwd: root, stdio: 'pipe' });
    const legacy = [
      '# NexNote: ignore the entire .nexnote/ runtime directory by default, then re-allow',
      '# versioned, reconstructible configuration files. See ADR 0003.',
      '.nexnote/',
      '!/.nexnote/',
      '.nexnote/*',
      '!/.nexnote/config.json',
      '!/.nexnote/layout.json',
      ...SyncEngine.GITIGNORE_LINES.slice(3),
    ].join('\n');
    await fsp.writeFile(path.join(root, '.gitignore'), `${legacy}\n`);
    git('add', '.gitignore');
    git('commit', '-m', 'legacy gitignore');
    git('branch', 'upstream');

    // 上游把 .gitignore 重写为 ADR-0016 模板 + 自己的用户规则
    git('checkout', 'upstream');
    await fsp.writeFile(
      path.join(root, '.gitignore'),
      `${SyncEngine.GITIGNORE_LINES.join('\n')}` + `\n\n# upstream user rule\nmy-build-output/\n`,
    );
    git('add', '.gitignore');
    git('commit', '-m', 'upstream gitignore');
    git('checkout', branch);

    // 本地：旧模板 + 自己的用户规则，并有一条本地笔记提交
    await fsp.writeFile(
      path.join(root, '.gitignore'),
      `${SyncEngine.GITIGNORE_LINES.join('\n')}` + `\n\n# local user rule\nmy-notes-cache/\n`,
    );
    git('add', '.gitignore');
    git('commit', '-m', 'dev-083 migration');
    await fsp.writeFile(path.join(root, 'note.md'), 'local note\n');
    git('add', 'note.md');
    git('commit', '-m', 'local note');

    expect(() => git('rebase', 'upstream')).toThrow();
    const gitignore = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    expect(gitignore).toContain('<<<<<<<');

    const stages = git('ls-files', '-u');
    await expect(service.resolveConflictAndContinue()).rejects.toMatchObject({
      code: 'CONFLICT_NOT_SELF_RESOLVABLE',
    });
    expect(git('ls-files', '-u')).toEqual(stages);
    expect(await fsp.readFile(path.join(root, '.gitignore'), 'utf8')).toBe(gitignore);
    expect(git('show', 'ORIG_HEAD:note.md').toString()).toBe('local note\n');
  });

  it('resolveConflictAndContinue 遇到用户笔记冲突时拒绝并保留现场', async () => {
    await service.initialize(root);
    configureTestIdentity(root);
    const branch = execFileSync(gitBinary(), ['branch', '--show-current'], { cwd: root })
      .toString()
      .trim();
    const git = (...args: string[]) =>
      execFileSync(gitBinary(), args, { cwd: root, stdio: 'pipe' });
    await fsp.writeFile(path.join(root, 'note.md'), 'base\n');
    git('add', 'note.md');
    git('commit', '-m', 'base');
    git('branch', 'upstream');
    await fsp.writeFile(path.join(root, 'note.md'), 'local\n');
    git('add', 'note.md');
    git('commit', '-m', 'local note');
    git('checkout', 'upstream');
    await fsp.writeFile(path.join(root, 'note.md'), 'remote\n');
    git('add', 'note.md');
    git('commit', '-m', 'remote note');
    git('checkout', branch);

    expect(() => git('rebase', 'upstream')).toThrow();
    await expect(service.resolveConflictAndContinue()).rejects.toMatchObject({
      code: 'CONFLICT_NOT_SELF_RESOLVABLE',
    });
    // 现场保留：rebase 仍在进行，笔记内容未被覆盖
    expect((await service.status()).rebaseInProgress).toBe(true);
    expect(await fsp.readFile(path.join(root, 'note.md'), 'utf8')).toContain('<<<<<<<');
  });

  it('不凭单个 stage 0 的模板推断冲突已解决', async () => {
    await service.initialize(root);
    const bytes = await fsp.readFile(path.join(root, '.gitignore'));
    expect(await service.canRepairTemplate(root)).toBe(false);
    await expect(service.resolveConflictAndContinue()).rejects.toMatchObject({
      code: 'NO_OPERATION',
    });
    expect(await fsp.readFile(path.join(root, '.gitignore'))).toEqual(bytes);
  });

  it('拒绝自动覆盖两侧真实用户规则和 Git 冲突标记', async () => {
    await service.initialize(root);
    configureTestIdentity(root);
    const branch = execFileSync(gitBinary(), ['branch', '--show-current'], { cwd: root })
      .toString()
      .trim();
    const git = (...args: string[]) =>
      execFileSync(gitBinary(), args, { cwd: root, stdio: 'pipe' });
    // shared base so the only delta is on the line that ends up conflicting
    const baseGi = `${SyncEngine.GITIGNORE_LINES.join('\n')}\n`;
    // initialize already wrote the canonical gitignore, so put the canonical one back
    // and add a real diff via a separate note file
    await fsp.writeFile(path.join(root, '.gitignore'), baseGi);
    await fsp.writeFile(path.join(root, 'note.md'), 'note\n');
    git('add', '.gitignore', 'note.md');
    git('commit', '-m', 'base gi');
    git('checkout', '-q', '-b', 'upstream');
    await fsp.writeFile(path.join(root, '.gitignore'), `${baseGi}\n# remote rule\nmy-remote/\n`);
    git('add', '.gitignore');
    git('commit', '-m', 'remote rule');
    git('checkout', '-q', branch);
    await fsp.writeFile(path.join(root, '.gitignore'), `${baseGi}\n# local rule\nmy-local/\n`);
    git('add', '.gitignore');
    git('commit', '-m', 'local rule');
    expect(() => git('rebase', 'upstream')).toThrow();
    expect((await service.status()).rebaseInProgress).toBe(true);
    const before = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    expect(await service.canRepairTemplate(root)).toBe(false);
    await expect(service.resolveConflictAndContinue()).rejects.toMatchObject({
      code: 'CONFLICT_NOT_SELF_RESOLVABLE',
    });
    expect(await fsp.readFile(path.join(root, '.gitignore'), 'utf8')).toBe(before);
    const resolved = await fsp.readFile(path.join(root, '.gitignore'), 'utf8');
    expect(resolved).toContain('my-local/');
    expect(resolved).toContain('my-remote/');
    // 模板只出现一次
    expect(resolved.match(/^\.nexnote\/\*$/gm)?.length).toBe(1);
    expect(resolved.match(/^!\.nexnote\/metadata\/$/gm)?.length).toBe(1);
  });
});

describe.runIf(runIfGit())('同步链路：等待中的自动提交不再被丢弃（P0 回归）', () => {
  // 根因回顾：sync()/pull() 入口只调 cancelAutoCommit()，把 30s 防抖窗口里的
  // 「待提交」直接扔掉；紧接着的 WORKTREE_DIRTY 守卫又把这次同步挡回去，而且
  // 没有任何机制会重新排队——工作区就此长期 dirty，每次同步都失败。
  const withBareRemote = async (): Promise<{ remoteRoot: string; cleanup: () => void }> => {
    const remoteRoot = mkdtempSync(path.join(tmpdir(), 'nexnote-pending-remote-'));
    execFileSync(gitBinary(), ['init', '--bare', '--initial-branch=master', remoteRoot], {
      stdio: 'ignore',
    });
    await service.initialize(root);
    await service.addRemote('origin', remoteRoot);
    execFileSync(gitBinary(), ['push', '-u', 'origin', 'HEAD'], { cwd: root, stdio: 'ignore' });
    return { remoteRoot, cleanup: () => removeTempTree(remoteRoot) };
  };

  it('flushPendingAutoCommit 落地排队中的写入（没有待提交时保持 no-op）', async () => {
    await service.initialize(root);
    expect(service.hasPendingAutoCommit()).toBe(false);
    await service.flushPendingAutoCommit('同步前保存');
    expect((await service.timeline()).length).toBe(1);

    await fsp.writeFile(path.join(root, 'pending.md'), 'v1\n');
    await registerEdit(path.join(root, 'pending.md'));
    service.scheduleAutoCommit('同步前保存', 60_000);
    expect(service.hasPendingAutoCommit()).toBe(true);
    await service.flushPendingAutoCommit('同步前保存');
    expect(service.hasPendingAutoCommit()).toBe(false);
    const timeline = await service.timeline();
    expect(
      timeline.some((entry) => entry.kind === 'auto' && entry.message.includes('同步前保存')),
    ).toBe(true);
  });

  it('sync() 先把待提交写入落地，再推送（不再自伤成 WORKTREE_DIRTY）', async () => {
    const { remoteRoot, cleanup } = await withBareRemote();
    try {
      await fsp.writeFile(path.join(root, 'pending.md'), 'v1\n');
      await registerEdit(path.join(root, 'pending.md'));
      service.scheduleAutoCommit('同步前保存', 60_000);
      const result = await service.sync({ strategy: 'rebase' });
      expect(result.status.ahead).toBe(0);
      const timeline = await service.timeline();
      expect(
        timeline.some((entry) => entry.kind === 'auto' && entry.message.includes('同步前保存')),
      ).toBe(true);
      // 远端确实收到了这次写入
      const remoteFiles = execFileSync(
        gitBinary(),
        ['--git-dir', remoteRoot, 'show', '--name-only', '--pretty=format:', 'HEAD'],
        { stdio: 'pipe' },
      ).toString();
      expect(remoteFiles).toContain('pending.md');
    } finally {
      cleanup();
    }
  });

  it('operationInProgress 反映 rebase 暂停状态（写路径据此拒绝落盘）', async () => {
    expect(await service.operationInProgress()).toBe(false);
    await service.initialize(root);
    const rebaseDir = path.join(root, '.git', 'rebase-merge');
    mkdirSync(rebaseDir, { recursive: true });
    writeFileSync(path.join(rebaseDir, 'head-name'), 'refs/heads/master\n');
    try {
      expect(await service.operationInProgress()).toBe(true);
    } finally {
      rmSync(rebaseDir, { recursive: true, force: true });
    }
    expect(await service.operationInProgress()).toBe(false);
  });

  it('commitAuto 在 rebase 暂停时保留意图，重新验证后补交', async () => {
    await service.initialize(root);
    const rebaseDir = path.join(root, '.git', 'rebase-merge');
    mkdirSync(rebaseDir, { recursive: true });
    writeFileSync(path.join(rebaseDir, 'head-name'), 'refs/heads/master\n');
    writeFileSync(path.join(rebaseDir, 'msgnum'), '1\n');
    try {
      await fsp.writeFile(path.join(root, 'queued.md'), 'queued\n');
      await registerEdit(path.join(root, 'queued.md'));
      await service.commitAuto('保存页面');
      const duringRebase = await service.timeline();
      expect(duringRebase.some((entry) => entry.message.includes('保存页面'))).toBe(false);
      const retry = vi.spyOn(service, 'commitAuto');
      await new Promise((resolve) => setTimeout(resolve, 750));
      expect(retry).not.toHaveBeenCalled();
      retry.mockRestore();
      expect(service.hasPendingAutoCommit()).toBe(true);
    } finally {
      rmSync(rebaseDir, { recursive: true, force: true });
    }
    await service.recheckBlocked();
    const deadline = Date.now() + 10_000;
    let timeline = await service.timeline();
    while (
      Date.now() < deadline &&
      !timeline.some((entry) => entry.kind === 'auto' && entry.message.includes('保存页面'))
    ) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      timeline = await service.timeline();
    }
    expect(
      timeline.some((entry) => entry.kind === 'auto' && entry.message.includes('保存页面')),
    ).toBe(true);
  });

  it('网络重试间隔依次为基础周期的 1、2、4 倍并封顶', async () => {
    await service.initialize(root);
    const originalSync = service.sync.bind(service);
    const calls: number[] = [];
    Object.defineProperty(service, 'sync', {
      value: (async () => {
        calls.push(Date.now());
        throw new Error('network down');
      }) as typeof service.sync,
      writable: true,
      configurable: true,
    });
    vi.useFakeTimers();
    try {
      service.configureAutoSync(1, 'rebase');
      await vi.advanceTimersByTimeAsync(1_000);
      expect(calls).toHaveLength(1);
      for (const interval of [1000, 2000, 4000, 4000]) {
        const count = calls.length;
        await vi.advanceTimersByTimeAsync(interval - 1);
        expect(calls).toHaveLength(count);
        await vi.advanceTimersByTimeAsync(1);
        expect(calls).toHaveLength(count + 1);
      }
    } finally {
      service.stopAutoSync();
      vi.useRealTimers();
      Object.defineProperty(service, 'sync', {
        value: originalSync,
        writable: true,
        configurable: true,
      });
    }
  });
});
