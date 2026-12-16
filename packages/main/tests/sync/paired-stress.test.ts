import { it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { writeFileSync, readFileSync, rmSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { scenario, digest, commitBarrier } from './git-lab';

const rounds = Number(process.env.NEXNOTE_STRESS_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 1000) throw Error('invalid rounds');
it(
  'E1/E10: commit barriers and previously fetched desk updates converge without changing the upstream',
  async () => {
    await scenario('paired-edits', async ({ a, b, record, snapshot, git }) => {
      git(a, 'branch', '-m', 'desk');
      const events: string[] = [];
      const queue = new VaultCoordinator({
        observe({ ownerToken: _owner, root: _root, ...e }) {
          record(e.stage, e);
          events.push(e.kind + '-' + e.stage);
        },
      });
      const app = new SyncEngine({
        useSystemGit: true,
        coordinator: queue,
        minCommitIntervalMs: 0,
      });
      const peer = new SyncEngine({ useSystemGit: true });
      app.setRoot(a);
      peer.setRoot(b);
      for (let i = 0; i < rounds; i++) {
        const before = snapshot('before');
        const strategy = i % 4 < 2 ? 'merge' : 'rebase';
        const trigger = i % 2 ? 'auto-sync' : 'sync';
        const binary = i % 3 === 1;
        const file = binary ? 'folder.xlsx' : 'doc.md';
        const bytes = binary
          ? Buffer.from([0, 255, i % 256, Math.floor(i / 256)])
          : Buffer.from('Title ' + i + '\n=======\nText\n');
        writeFileSync(join(a, file), bytes);
        app.registerWrites(a, [{ path: file, sha256: digest(bytes) }]);
        for (const marker of ['entered', 'released'])
          rmSync(join(a, '.git/hooks', marker), { force: true });
        const gate = commitBarrier(a);
        events.length = 0;
        let immediate: Promise<unknown> | undefined;
        const phases = ['online', 'resume', 'external', 'write'] as const;
        const order = [...phases];
        let n = i;
        for (let j = order.length - 1; j > 0; j--) {
          const k = n % (j + 1);
          n = Math.floor(n / (j + 1));
          [order[j], order[k]] = [order[k]!, order[j]!];
        }
        app.configureAutoSync(300, strategy);
        try {
          app.scheduleAutoCommit('edit', 500);
          try {
            const hookPid = await gate.entered;
            record('paused', { i, trigger, order, hookPid, strategy, sha256: digest(bytes) });
            expect(app.hasPendingAutoCommit()).toBe(true);
            if (trigger === 'sync') {
              immediate = app.sync({ strategy });
              void immediate.catch(() => undefined);
            } else app.scheduler.trigger('timer');
            for (const source of order) app.scheduler.trigger(source);
            await vi.waitFor(() => expect(events).toContain(trigger + '-queued'));
            expect(events).not.toContain(trigger + '-start');
            const during = snapshot('paused');
            expect(during.head).toBe(before.head);
            expect(during.remote).toBe(before.remote);
            expect(during.markers).toEqual([]);
          } finally {
            gate.release();
          }
          await immediate;
          await vi.waitFor(() => expect(app.scheduler.state.phase).toBe('scheduled'), {
            timeout: 25000,
          });
          const after = snapshot('pushed');
          expect(events.indexOf('auto-commit-finish')).toBeGreaterThan(-1);
          expect(events.indexOf('auto-commit-finish')).toBeLessThan(
            events.indexOf(trigger + '-start'),
          );
          expect(events.filter((e) => e === 'auto-sync-start')).toHaveLength(1);
          expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('1');
          expect(after.refs).toBe('refs/heads/main ' + after.head);
          expect(after.tracking).toBe('refs/remotes/origin/main');
          expect(after.status).toBe('');
          git(b, 'fetch');
          const fetched = snapshot('fetched', b);
          expect(fetched.counts).toBe('0\t1');
          await peer.sync({ strategy });
          const final = snapshot('integrated', b);
          expect(final.upstream).toBe(fetched.upstream);
          expect(final.head).toBe(after.head);
          expect(readFileSync(join(b, file))).toEqual(bytes);
          expect(final.status).toBe('');
          record('verified', { i, trigger, order, binary, strategy, sha256: digest(bytes) });
        } finally {
          app.stopAutoSync();
          app.cancelAutoCommit();
        }
      }
    });
  },
  rounds * 60000,
);
