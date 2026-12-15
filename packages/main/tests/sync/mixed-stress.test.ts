import { it, expect, vi } from 'vitest';
import { join } from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { GitAdapter } from '../../src/git/git-adapter';
import { VaultFsService } from '../../src/fs/fs-service';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { scenario, digest } from './git-lab';

const bursts = Number(process.env.NEXNOTE_MIXED_BURSTS ?? 1);
if (!Number.isSafeInteger(bursts) || bursts < 1 || bursts > 1000) throw Error('invalid count');
it(
  'isolated seeded bursts converge after edits, interrupted network and drain during queued work',
  async () => {
    await scenario('mixed-events', async ({ a, b, record, snapshot }) => {
      let seed = Number(process.env.NEXNOTE_SYNC_SEED ?? 20261215);
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed;
      };
      let current = a,
        active: string | undefined;
      const failures: string[] = [];
      const coordinator = new VaultCoordinator({
        observe({ root, ownerToken: _owner, ...op }) {
          if (op.stage === 'start') {
            if (active || root !== realpathSync.native(current)) failures.push(op.operationId);
            active = op.operationId;
          }
          if (op.stage === 'finish') {
            if (active !== op.operationId) failures.push(op.operationId);
            active = undefined;
          }
          record(op.stage, { ...op, device: root === realpathSync.native(a) ? 'A' : 'B' });
        },
      });
      const engine = new SyncEngine({ coordinator, useSystemGit: true, minCommitIntervalMs: 0 });
      const fs = new VaultFsService(() => current, undefined, engine, coordinator);
      engine.setRoot(a);
      engine.configureAutoSync(300);
      let offline = false,
        detected = 0;
      const fetch = GitAdapter.prototype.fetch;
      const spy = vi.spyOn(GitAdapter.prototype, 'fetch').mockImplementation(async function (
        this: GitAdapter,
        target,
      ) {
        if (offline) {
          detected++;
          throw Object.assign(Error('network disconnected'), { code: 'NETWORK' });
        }
        return fetch.call(this, target);
      });
      const scheduled = () =>
        vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('scheduled'), {
          timeout: 25000,
        });
      try {
        for (let i = 0; i < bursts; i++) {
          const writer = current;
          const data = 'round ' + i + ' ' + random() + '\n';
          const expected = digest(data);
          const inputs = [
            'timer',
            'watcher',
            'online',
            'resume',
            'ipc',
            'confidence',
            'network',
            'switch',
          ] as const;
          const order = [...inputs, ...Array.from({ length: 17 }, () => inputs[random() % 4]!)];
          for (let j = order.length - 1; j > 0; j--) {
            const k = random() % (j + 1);
            [order[k], order[j]] = [order[j]!, order[k]!];
          }
          record('burst', { i, order, seed, expected });
          await fs.writeTextFile('doc.md', data);
          engine.cancelAutoCommit();
          offline = true;
          engine.scheduler.trigger('timer');
          await vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('backoff'), {
            timeout: 25000,
          });
          expect(engine.scheduler.state.code).toBe('NETWORK');
          expect(readFileSync(join(current, 'doc.md'), 'utf8')).toBe(data);
          offline = false;
          const requests: Promise<unknown>[] = [];
          for (const input of order) {
            if (input === 'switch') {
              await Promise.all(requests.splice(0));
              await coordinator.drain(current, async (tx) => {
                tx.assertHeld();
                engine.setRoot(null);
              });
              current = current === a ? b : a;
              engine.setRoot(current);
              engine.configureAutoSync(300);
            } else if (input === 'confidence') requests.push(engine.refreshDerived(current));
            else if (input === 'ipc') requests.push(engine.sync({ strategy: 'merge' }));
            else
              engine.scheduler.trigger(
                input === 'watcher' ? 'external' : input === 'network' ? 'online' : input,
              );
          }
          await Promise.all(requests);
          engine.scheduler.trigger('online');
          await scheduled();
          // An inactive vault cannot fetch a future push. Give the writer its
          // pending retry first and the reader a timer after publication.
          for (const target of [writer, writer === a ? b : a]) {
            if (current === target) continue;
            await coordinator.drain(current, async () => {
              engine.setRoot(null);
            });
            current = target;
            engine.setRoot(current);
            engine.configureAutoSync(300);
            engine.scheduler.trigger('timer');
            await scheduled();
          }
          const left = snapshot('left'),
            right = snapshot('right', b);
          for (const state of [left, right]) {
            expect(state.doc).toBe(expected);
            expect(state.status).toBe('');
            expect(state.markers).toEqual([]);
            expect(state.head).toBe(state.remote);
            expect(state.unmerged).toBe('');
          }
          expect(active).toBeUndefined();
          expect(failures).toEqual([]);
          expect(detected).toBe(i + 1);
          record('verified', { i, order, expected, detected });
        }
      } finally {
        spy.mockRestore();
        engine.stopAutoSync();
        engine.cancelAutoCommit();
      }
    });
  },
  bursts * 120000,
);
