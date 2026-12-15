import { expect, it } from 'vitest';
import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultSession } from '../../src/vault/vault-session';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { scenario, digest } from './git-lab';

it.each(['index.lock', 'legacy', 'late-lock'])(
  'refuses %s before modifying config, ignore, or index',
  async (mode) => {
    await scenario('takeover-' + mode, async ({ a }) => {
      const index = readFileSync(join(a, '.git/index'));
      const ignore = readFileSync(join(a, '.gitignore'));
      const lock = join(a, '.git/index.lock');
      if (mode === 'index.lock') writeFileSync(lock, 'held');
      let probes = 0;
      const coordinator = new VaultCoordinator();
      const engine = new SyncEngine({ useSystemGit: true, coordinator });
      const vault = new VaultSession({
        coordinator,
        appStore: {} as never,
        windows: {} as never,
        preflight: async (root) => {
          probes++;
          if (mode === 'late-lock' && probes === 2) writeFileSync(lock, 'late');
          return engine.preflight(root, mode !== 'legacy');
        },
      });
      await expect(vault.open(a)).rejects.toThrow(
        mode === 'legacy' ? 'LEGACY_PROCESS' : 'GIT_LOCKED',
      );
      expect(probes).toBe(mode === 'late-lock' ? 2 : 1);
      expect(readFileSync(join(a, '.gitignore'))).toEqual(ignore);
      expect(readFileSync(join(a, '.git/index'))).toEqual(index);
      expect(existsSync(join(a, '.nexnote/config.json'))).toBe(false);
      if (mode !== 'late-lock') expect(existsSync(join(a, '.nexnote/sync-runtime'))).toBe(false);
      if (mode !== 'legacy')
        expect(readFileSync(lock, 'utf8')).toBe(mode === 'index.lock' ? 'held' : 'late');
    });
  },
);
it('opening a shared vault cannot manufacture an ignore-only commit', async () => {
  await scenario('takeover-repeat', async ({ a, snapshot }) => {
    const engine = new SyncEngine({ useSystemGit: true });
    await engine.ensureSyncGuard(a);
    engine.setRoot(a);
    expect(engine.hasPendingAutoCommit()).toBe(false);
    const before = snapshot('opened');
    await engine.sync({ strategy: 'merge' });
    const synced = snapshot('after');
    expect(synced.status).toBe('');
    expect(synced.head).toBe(before.head);
    await engine.ensureSyncGuard(a);
    await engine.sync({ strategy: 'merge' });
    expect(snapshot('reopened')).toEqual(synced);
  });
}, 30000);
it('does not discard a unique staged spreadsheet when untracking', async () => {
  await scenario('untrack-staged', async ({ a, git }) => {
    const file = join(a, 'expense.xlsx');
    writeFileSync(file, 'index only');
    git(a, 'add', 'expense.xlsx');
    writeFileSync(file, 'other');
    const engine = new SyncEngine({ useSystemGit: true });
    await expect(engine.untrackBinaryDocuments(a)).rejects.toThrow('MIGRATION_STAGED');
    expect(git(a, 'show', ':expense.xlsx')).toBe('index only');
    expect(readFileSync(file, 'utf8')).toBe('other');
  });
});

it('confirms only reviewed worktree files, preserving an unrelated unique staged blob', async () => {
  await scenario('review-changes', async ({ a, git }) => {
    const { GitSyncDoctor } = await import('../../src/git/git-sync-doctor');
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    const doctor = new GitSyncDoctor({ git: engine, getRoot: () => a });
    writeFileSync(join(a, 'doc.md'), 'staged');
    git(a, 'add', 'doc.md');
    writeFileSync(join(a, 'doc.md'), 'worktree');
    writeFileSync(join(a, '新笔记.md'), 'reviewed');
    const first = await doctor.prepare('commit');
    writeFileSync(join(a, '新笔记.md'), 'drift');
    await expect(doctor.execute(first.ticket)).rejects.toMatchObject({ code: 'STATE_DRIFT' });
    const second = await doctor.prepare('commit');
    await doctor.execute(second.ticket);
    expect(git(a, 'show', 'HEAD:新笔记.md')).toBe('drift');
    expect(git(a, 'show', ':doc.md')).toBe('staged');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('worktree');
    await expect(doctor.execute(second.ticket)).rejects.toMatchObject({ code: 'INVALID_TICKET' });
  });
}, 30000);

it('keeps legacy patches intact and blocks residual sequencer work across reopen', async () => {
  await scenario('legacy-patch', async ({ a, git, snapshot }) => {
    const { mkdirSync, rmSync } = await import('node:fs');
    const { SyncDiagnostics } = await import('../../src/sync/diagnostics');
    const { dirname } = await import('node:path');
    const dir = join(a, '.nexnote/.rebase-recovery/old');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '1.patch'), 'secret patch');
    const marker = join(a, '.git/CHERRY_PICK_HEAD');
    writeFileSync(marker, git(a, 'rev-parse', 'HEAD') + '\n');
    const diag = new SyncDiagnostics(join(dirname(a), 'profile'));
    const engine = new SyncEngine({ diagnostics: diag, useSystemGit: true });
    engine.setRoot(a);
    const before = snapshot('before');
    expect((await engine.preflight(a, true)).preserve).toBe(true);
    const { GitSyncDoctor } = await import('../../src/git/git-sync-doctor');
    const doctor = new GitSyncDoctor({ git: engine, getRoot: () => a });
    expect((await doctor.diagnose()).plan.action).toBeNull();
    await engine.recheckBlocked();
    expect(diag.open(a).map((i) => i.code)).toContain('RESIDUAL_OPERATION_STATE');
    await expect(engine.sync({ strategy: 'merge' })).rejects.toThrow('OPERATION_IN_PROGRESS');
    expect(snapshot('blocked')).toEqual(before);
    rmSync(marker);
    await engine.preflight(a, true);
    await engine.sync({ strategy: 'merge' });
    expect(readFileSync(join(dir, '1.patch'), 'utf8')).toBe('secret patch');
    expect(diag.preview(a)).toContain('legacy-recovery');
    expect(diag.preview(a)).not.toContain('secret patch');
    expect(diag.open(a)).toHaveLength(0);
  });
}, 30000);

it('syncs ordinary Markdown setext headings without a local conflict', async () => {
  await scenario('setext', async ({ a, git, snapshot }) => {
    const { digest } = await import('./git-lab');
    const text = 'Title\n=======\nBody\n';
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    writeFileSync(join(a, 'doc.md'), text);
    engine.registerWrites(a, [{ path: 'doc.md', sha256: digest(text) }]);
    expect((await engine.status()).conflict).toBe(false);
    await engine.sync({ strategy: 'merge' });
    expect(git(a, 'show', '@{u}:doc.md')).toBe(text.trim());
    expect(snapshot('synced').status).toBe('');
  });
}, 30000);

it.each(['partial', 'missing'])(
  'E10: opening both clones with %s shared ignore rules allows fast-forward without divergence',
  async (mode) => {
    await scenario('open-pair-' + mode, async ({ a, b, git, snapshot }) => {
      if (mode === 'missing') {
        git(a, 'rm', '.gitignore');
        git(a, 'commit', '-m', 'no rules');
        git(a, 'push');
        git(b, 'pull', '--ff-only');
      }
      const first = snapshot('baseline');
      for (const root of [a, b]) {
        const coordinator = new VaultCoordinator();
        const engine = new SyncEngine({ useSystemGit: true, coordinator });
        engine.setRoot(root);
        const session = new VaultSession({
          coordinator,
          appStore: { setLastVault() {}, touchRecent() {} } as never,
          windows: { sendToMainWindow() {} } as never,
        });
        await session.open(root, (_info, tx) => engine.ensureSyncGuard(root, tx));
        if (root === a) {
          // Use a distinct author for the second device even when Git time is fixed.
          git(b, 'config', 'user.name', 'device B');
          const data = Buffer.from('edited on first device');
          writeFileSync(join(a, 'doc.md'), data);
          engine.registerWrites(a, [{ path: 'doc.md', sha256: digest(data) }]);
        }
        await engine.sync({ strategy: 'merge' });
        expect(snapshot('stable', root).status).toBe('');
      }
      const final = snapshot('peer', b);
      expect(final.head).toBe(final.remote);
      expect(final.doc).toBe(digest('edited on first device'));
      expect(git(a, 'rev-list', '--count', first.head + '..HEAD')).toBe('1');
      expect(git(a, 'diff', '--name-only', first.head, 'HEAD')).toBe('doc.md');
      mkdirSync(join(a, '.nexnote/metadata'), { recursive: true });
      writeFileSync(join(a, '.nexnote/metadata/doc.json'), '{}');
      writeFileSync(join(a, '.nexnote/metadata/doc.json.tmp-4'), '{}');
      expect(git(a, 'ls-files', '--others', '--exclude-standard', '.nexnote')).toBe(
        '.nexnote/metadata/doc.json',
      );
    });
  },
  30000,
);

it('syncs registered sidecars under an old directory ignore without including runtime or OS files', async () => {
  await scenario('old-sidecar', async ({ a, b, git }) => {
    writeFileSync(join(a, '.gitignore'), '.nexnote/\n');
    git(a, 'commit', '-am', 'legacy');
    git(a, 'push');
    git(b, 'pull', '--ff-only');
    const sidecar = '.nexnote/metadata/ZG9jLm1k.json';
    const bytes = Buffer.from('{"format":"markdown"}');
    for (const root of [a, b]) {
      const engine = new SyncEngine({ useSystemGit: true });
      engine.setRoot(root);
      await engine.ensureSyncGuard(root);
      if (root === a) {
        mkdirSync(join(a, '.nexnote/metadata'), { recursive: true });
        writeFileSync(join(a, sidecar), bytes);
        writeFileSync(join(a, '.nexnote/metadata/private.json'), 'unregistered');
        engine.registerWrites(a, [{ path: sidecar, sha256: digest(bytes) }]);
        await engine.commitAuto('sidecar');
        expect(git(a, 'ls-tree', '-r', '--name-only', 'HEAD', '.nexnote')).toBe(sidecar);
        expect(engine.hasPendingAutoCommit()).toBe(false);
      }
      writeFileSync(join(root, '.DS_Store'), 'OS');
      await engine.sync({ strategy: 'merge' });
    }
    expect(readFileSync(join(b, sidecar))).toEqual(bytes);
  });
}, 30000);
it('does not report WORKTREE_DIRTY for OS detritus when a shared template is missing', async () => {
  await scenario('private-os-ignore', async ({ a, git }) => {
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    await engine.ensureSyncGuard(a);
    writeFileSync(join(a, 'Thumbs.db'), 'os');
    await engine.sync({ strategy: 'merge' });
    expect(git(a, 'status', '--porcelain')).toBe('');
  });
}, 30000);
