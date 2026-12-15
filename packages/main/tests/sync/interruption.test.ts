import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { scenario } from './git-lab';

it.each(['fetch', 'ff-before', 'ff-after', 'migrate-after', 'drift'])(
  'E8: restarts safely after %s process exit',
  async (phase) => {
    const legacy = phase === 'migrate-after';
    await scenario(
      'exit-' + phase,
      async ({ a, b, git, snapshot }) => {
        if (legacy) {
          const app = new SyncEngine({ useSystemGit: true });
          app.setRoot(b);
          await app.sync({ strategy: 'merge' });
          writeFileSync(join(a, '.nexnote/config.json'), 'local');
        } else {
          writeFileSync(join(b, 'doc.md'), 'peer\n');
          git(b, 'commit', '-am', 'peer');
          git(b, 'push');
        }
        const before = snapshot('before');
        const child = spawnSync(
          process.execPath,
          [join(import.meta.dirname, 'write-crash.mjs'), a, phase === 'drift' ? 'fetch' : phase],
          { windowsHide: true, timeout: 20000, encoding: 'utf8' },
        );
        expect(child.status, child.stderr).toBe(
          phase === 'ff-before' ? 77 : ['fetch', 'drift'].includes(phase) ? 78 : 79,
        );
        const after = snapshot('terminated');
        const coordinator = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
        const engine = new SyncEngine({ useSystemGit: true, coordinator });
        await engine.resumeMigration(a);
        if (phase === 'drift') {
          writeFileSync(join(a, 'doc.md'), 'outside');
          await expect(engine.resumeTransfer(a)).rejects.toThrow('TRANSFER_DRIFT');
          expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('outside');
          expect(git(a, 'rev-parse', 'HEAD')).toBe(after.head);
          return;
        }
        await engine.resumeTransfer(a);
        engine.setRoot(a);
        await engine.sync({ strategy: 'rebase' });
        const resumed = snapshot('resumed');
        expect(resumed.head).toBe(before.remote);
        expect(resumed.status).toBe('');
        expect(resumed.config).toBe(before.config);
        expect(resumed.counts).toBe('0\t0');
        expect(git(a, 'rev-list', '--count', 'HEAD')).toBe('2');
      },
      legacy,
    );
  },
  45000,
);

it.each(['merge', 'rebase'])(
  'preserves paused %s across an interrupted explicit integration and allows doctor recovery',
  async (mode) => {
    await scenario('exit-' + mode, async ({ a, b, git, snapshot }) => {
      for (const root of [a, b]) {
        writeFileSync(join(root, 'doc.md'), root === a ? 'mine' : 'peer');
        git(root, 'commit', '-am', 'edit');
      }
      git(b, 'push');
      git(a, 'fetch');
      const before = snapshot('before');
      const child = spawnSync(
        process.execPath,
        [join(import.meta.dirname, 'write-crash.mjs'), a, mode],
        { windowsHide: true, timeout: 20000, encoding: 'utf8' },
      );
      expect(child.status, child.stderr).toBe(81);
      const paused = snapshot('paused');
      expect(paused.unmerged).toContain('doc.md');
      const coordinator = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
      const engine = new SyncEngine({ useSystemGit: true, coordinator });
      await engine.resumeTransfer(a);
      engine.setRoot(a);
      expect(snapshot('retained')).toEqual(paused);
      const { GitSyncDoctor } = await import('../../src/git/git-sync-doctor');
      const doctor = new GitSyncDoctor({ git: engine, getRoot: () => a });
      const abort = await doctor.prepare('preserve-local-and-abort');
      await doctor.execute(abort.ticket);
      expect(snapshot('recovered').head).toBe(before.head);
    });
  },
  30000,
);
