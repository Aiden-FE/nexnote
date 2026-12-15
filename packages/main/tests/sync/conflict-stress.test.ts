import { it, expect, vi } from 'vitest';
import { join, dirname } from 'node:path';
import { writeFileSync, readFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { GitSyncDoctor } from '../../src/git/git-sync-doctor';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { VaultFsService } from '../../src/fs/fs-service';
import { scenario, digest } from './git-lab';
const rounds = Number(process.env.NEXNOTE_CONFLICT_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100) throw Error('invalid rounds');
it.each(['merge', 'rebase'] as const)(
  'E4/E6/E11: %s conflict, independent edits and verifiable recovery',
  async (mode) => {
    await scenario('conflict-rounds-' + mode, async ({ a, b, record, snapshot, git }) => {
      const dir = join(dirname(a), 'profile');
      const diagnostics = new SyncDiagnostics(dir);
      const coordinator = new VaultCoordinator({ stateDir: dir });
      const app = new SyncEngine({ useSystemGit: true, diagnostics, coordinator });
      const fs = new VaultFsService(() => a, undefined, app, coordinator);
      const doctor = new GitSyncDoctor({ git: app, getRoot: () => a });
      app.setRoot(a);
      try {
        for (let i = 0; i < rounds; i++) {
          const local = 'local ' + i + '\n',
            peer = 'peer ' + i + '\n';
          for (const root of [a, b]) {
            writeFileSync(join(root, 'doc.md'), root === a ? local : peer);
            git(root, 'commit', '-am', 'change');
          }
          git(b, 'push');
          const before = snapshot('before');
          app.configureAutoSync(300, mode);
          app.scheduler.trigger('timer');
          await vi.waitFor(() => expect(app.scheduler.state.phase).toBe('blocked'), {
            timeout: 20000,
          });
          expect(app.scheduler.state.code).toBe('DIVERGED');
          const diverged = snapshot('diverged');
          expect(diverged.unmerged).toBe('');
          expect(diverged.head).toBe(before.head);
          const choice = await doctor.prepare(
            mode === 'merge' ? 'integrate-merge' : 'integrate-rebase',
          );
          await expect(doctor.execute(choice.ticket)).rejects.toMatchObject({
            code: 'REMOTE_MERGE_CONFLICT',
          });
          const conflict = snapshot('conflict');
          expect(conflict.unmerged).toContain('doc.md');
          const order = ['save', 'sync', 'doctor', 'watcher'];
          let n = i;
          for (let j = 3; j > 0; j--) {
            const k = n % (j + 1);
            n = Math.floor(n / (j + 1));
            [order[k], order[j]] = [order[j]!, order[k]!];
          }
          for (const input of order) {
            if (input === 'save')
              await expect(fs.writeTextFile('doc.md', 'stale')).rejects.toThrow(
                'OPERATION_IN_PROGRESS',
              );
            if (input === 'sync')
              await expect(app.sync({ strategy: mode })).rejects.toThrow('OPERATION_IN_PROGRESS');
            if (input === 'doctor') await doctor.prepare('preserve-local-and-abort');
            if (input === 'watcher') app.scheduler.trigger('external');
          }
          expect(snapshot('frozen')).toEqual(conflict);
          const edits = Buffer.from('independent edit ' + i);
          writeFileSync(join(a, 'doc.md'), edits);
          const approved = await doctor.prepare('preserve-local-and-abort');
          const result = await doctor.execute(approved.ticket);
          const recovery = result.preserve!;
          expect(recovery.replayed).toBe(0);
          const restored = snapshot('aborted');
          expect(restored.head).toBe(before.head);
          expect(restored.doc).toBe(digest(local));
          expect(restored.unmerged).toBe('');
          expect(git(a, 'rev-parse', recovery.recoveryRef)).toBe(before.head);
          const path = join(a, recovery.recoveryDir);
          git(a, 'bundle', 'verify', join(path, 'history.bundle'));
          const manifest = JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8'));
          const file = manifest.worktree.find((v: { path: string }) => v.path === 'doc.md');
          expect(readFileSync(join(path, file.copy))).toEqual(edits);
          expect(diagnostics.open(a).map((e) => e.code)).toEqual(['DIVERGED']);
          git(a, 'merge', '--no-commit', '-X', 'ours', '@{u}');
          writeFileSync(join(a, 'doc.md'), local + peer);
          git(a, 'commit', '-am', 'resolve');
          await app.sync({ strategy: mode });
          git(b, 'pull', '--ff-only');
          const final = snapshot('synced');
          expect(final.doc).toBe(digest(local + peer));
          expect(final.counts).toBe('0\t0');
          expect(diagnostics.open(a)).toEqual([]);
          record('verified', {
            i,
            mode,
            order,
            ref: recovery.recoveryRef,
            head: before.head,
            edit: file.sha256,
            replayed: recovery.replayed,
          });
        }
      } finally {
        app.stopAutoSync();
      }
    });
  },
  rounds * 90000,
);
