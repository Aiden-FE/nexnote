import { it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario } from './git-lab';

it.each(['clean', 'modified', 'corrupt'])(
  'P5: both devices preserve independent local config (%s) when upstream stops tracking it',
  async (mode) => {
    await scenario(
      'config-upgrade-' + mode,
      async ({ a, b, git, snapshot }) => {
        const file = '.nexnote/config.json';
        const left = Buffer.from('{"features":{"local":true}}\r\n');
        const right =
          mode === 'clean'
            ? readFileSync(join(b, file))
            : mode === 'modified'
              ? Buffer.from('{"personal":true}')
              : Buffer.from([0xff, 0x00, 0x0d, 0x0a]);
        writeFileSync(join(a, file), left);
        writeFileSync(join(b, file), right);
        for (const root of [a, b]) {
          const engine = new SyncEngine({ useSystemGit: true });
          engine.setRoot(root);
          await engine.ensureSyncGuard(root);
          const { GitAdapter } = await import('../../src/git/git-adapter');
          const fetch = vi.spyOn(GitAdapter.prototype, 'fetch');
          try {
            await engine.sync({ strategy: 'rebase' });
            expect(fetch).toHaveBeenCalledTimes(1);
          } finally {
            fetch.mockRestore();
          }
          expect(readFileSync(join(root, file))).toEqual(root === a ? left : right);
          expect(git(root, 'ls-files', '--', file)).toBe('');
          expect(git(root, 'status', '--porcelain')).toBe('');
          snapshot(root === a ? 'left' : 'right', root);
        }
        expect(git(a, 'rev-parse', 'HEAD')).toBe(git(b, 'rev-parse', 'HEAD'));
        expect(git(a, 'rev-list', '--count', 'HEAD')).toBe('2');
      },
      true,
    );
  },
  30000,
);

it('P5: staged-only config is preserved separately and blocks migration before any mutation', async () => {
  await scenario(
    'config-staged',
    async ({ a, git }) => {
      const file = '.nexnote/config.json';
      writeFileSync(join(a, file), 'only staged');
      git(a, 'add', file);
      writeFileSync(join(a, file), 'only working tree');
      const index = git(a, 'ls-files', '-s');
      const ignore = readFileSync(join(a, '.gitignore'));
      const engine = new SyncEngine({ useSystemGit: true });
      engine.setRoot(a);
      await expect(engine.ensureSyncGuard(a)).rejects.toThrow('MIGRATION_STAGED');
      expect(git(a, 'ls-files', '-s')).toBe(index);
      expect(readFileSync(join(a, '.gitignore'))).toEqual(ignore);
      expect(git(a, 'show', ':' + file)).toBe('only staged');
      expect(readFileSync(join(a, file), 'utf8')).toBe('only working tree');
    },
    true,
  );
});

it('P5: recovers local configuration when interrupted immediately before fast-forward', async () => {
  await scenario(
    'migration-exit',
    async ({ a, b, git }) => {
      const file = '.nexnote/config.json';
      const { spawnSync } = await import('node:child_process');
      const { dirname } = await import('node:path');
      const { VaultCoordinator } = await import('../../src/sync/coordinator');
      const engine = new SyncEngine({ useSystemGit: true });
      engine.setRoot(a);
      await engine.sync({ strategy: 'rebase' });
      writeFileSync(join(b, file), 'my private settings');
      const child = spawnSync(
        process.execPath,
        [join(import.meta.dirname, 'write-crash.mjs'), b, 'migrate'],
        { encoding: 'utf8', timeout: 20000, windowsHide: true },
      );
      expect(child.status, child.stderr).toBe(77);
      const coordinator = new VaultCoordinator({ stateDir: join(dirname(b), 'profile') });
      const restarted = new SyncEngine({ useSystemGit: true, coordinator });
      await restarted.resumeMigration(b);
      expect(readFileSync(join(b, file), 'utf8')).toBe('my private settings');
      restarted.setRoot(b);
      await restarted.sync({ strategy: 'rebase' });
      expect(readFileSync(join(b, file), 'utf8')).toBe('my private settings');
      expect(git(b, 'status', '--porcelain')).toBe('');
    },
    true,
  );
}, 30000);

it.each(['backup', 'after-rules', 'before-index', 'after-index'])(
  'resumes the same local upgrade once after exiting at %s',
  async (phase) => {
    await scenario(
      'upgrade-' + phase,
      async ({ a, git, snapshot }) => {
        const { spawnSync } = await import('node:child_process');
        const { dirname } = await import('node:path');
        const { VaultCoordinator } = await import('../../src/sync/coordinator');
        const { WriteGate } = await import('../../src/sync/write-gate');
        const config = join(a, '.nexnote/config.json');
        writeFileSync(config, 'device config');
        const before = snapshot('before');
        const child = spawnSync(
          process.execPath,
          [join(import.meta.dirname, 'write-crash.mjs'), a, phase],
          { encoding: 'utf8', windowsHide: true, timeout: 20000 },
        );
        expect(child.status, child.stderr).toBe(
          82 + ['backup', 'after-rules', 'before-index', 'after-index'].indexOf(phase),
        );
        snapshot('stopped');
        const coordinator = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
        const engine = new SyncEngine({ useSystemGit: true, coordinator });
        await engine.resumeMigration(a);
        await new WriteGate(coordinator).resume(a);
        engine.setRoot(a);
        await engine.sync({ strategy: 'merge' });
        const after = snapshot('resumed');
        expect(after.config).toBe(before.config);
        expect(after.counts).toBe('0\t0');
        expect(after.status).toBe('');
        expect(git(a, 'rev-list', '--count', 'HEAD')).toBe('2');
        await engine.sync({ strategy: 'merge' });
        expect(snapshot('again')).toEqual(after);
      },
      true,
    );
  },
  30000,
);
