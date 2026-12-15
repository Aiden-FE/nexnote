import { expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { writeFileSync, realpathSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { GitAdapter } from '../../src/git/git-adapter';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { GitSyncDoctor } from '../../src/git/git-sync-doctor';
import { scenario, digest } from './git-lab';
const rounds = Number(process.env.NEXNOTE_STRESS_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100) throw Error('invalid rounds');
it(
  'E2/E7: active fetch, push or explicit rebase drains FIFO before switching roots',
  async () => {
    await scenario('switch-load', async ({ a, b, git, snapshot, record }) => {
      let root = a,
        active: string | undefined;
      const failures: string[] = [];
      const steps: string[] = [];
      const queue = new VaultCoordinator({
        observe({ root: target, ownerToken: _owner, ...op }) {
          record(op.stage, { ...op, device: target === realpathSync.native(a) ? 'A' : 'B' });
          if (op.stage === 'start') {
            if (active || target !== realpathSync.native(root)) failures.push(op.operationId);
            active = op.operationId;
            steps.push(op.kind);
          }
          if (op.stage === 'finish') {
            if (active !== op.operationId) failures.push(op.operationId);
            active = undefined;
          }
        },
      });
      const app = new SyncEngine({ useSystemGit: true, coordinator: queue });
      const doctor = new GitSyncDoctor({ git: app, getRoot: () => root });
      app.setRoot(root);
      const points = ['fetch', 'push', 'integrate'] as const;
      for (let i = 0; i < rounds; i++) {
        const point = points[i % 3]!;
        const data = 'local ' + i + '\n';
        writeFileSync(join(a, 'doc.md'), data);
        git(a, 'commit', '-am', 'local');
        let ticket: string | undefined;
        if (point === 'integrate') {
          git(b, 'pull', '--ff-only');
          writeFileSync(join(b, 'other.md'), 'second ' + i);
          git(b, 'add', 'other.md');
          git(b, 'commit', '-m', 'second');
          git(b, 'push');
          await expect(app.sync({ strategy: 'rebase' })).rejects.toMatchObject({
            code: 'DIVERGED',
          });
          ticket = (await doctor.prepare('integrate-rebase')).ticket;
        }
        const before = snapshot('peer-before', b);
        const hook = GitAdapter.prototype[point];
        let arrived!: () => void, release!: () => void;
        const entered = new Promise<void>((r) => {
          arrived = r;
        });
        const resume = new Promise<void>((r) => {
          release = r;
        });
        const spy = vi.spyOn(GitAdapter.prototype, point);
        spy.mockImplementationOnce(async function (
          this: GitAdapter,
          ...args: Parameters<typeof hook>
        ) {
          arrived();
          await resume;
          return Reflect.apply(hook, this, args);
        });
        steps.length = 0;
        const order = ['push', 'pull', 'timer', 'online'];
        let n = i;
        for (let j = 3; j > 0; j--) {
          const k = n % (j + 1);
          n = Math.floor(n / (j + 1));
          [order[k], order[j]] = [order[j]!, order[k]!];
        }
        app.configureAutoSync(300);
        try {
          const activeJob = ticket
            ? doctor.execute(ticket)
            : app.sync({ strategy: 'merge', automatic: true });
          await Promise.race([
            entered,
            activeJob.then(() => {
              throw Error('missing injection');
            }),
          ]);
          const pending = [activeJob as Promise<unknown>];
          for (const kind of order) {
            if (kind === 'push') pending.push(app.push());
            else if (kind === 'pull') pending.push(app.pull());
            else app.scheduler.trigger(kind === 'timer' ? 'timer' : 'online');
          }
          pending.push(
            queue.drain(a, async (tx) => {
              tx.assertHeld();
              root = b;
              app.setRoot(b);
            }),
          );
          expect(root).toBe(a);
          expect(steps.length).toBe(1);
          release();
          await Promise.all(pending);
          expect(root).toBe(b);
          expect(steps.slice(1)).toEqual([
            ...order.filter((x) => x === 'push' || x === 'pull'),
            'drain',
          ]);
          expect(failures).toEqual([]);
          const after = snapshot('peer-after', b);
          expect(after.index).toBe(before.index);
          expect(after.head).toBe(before.head);
          expect(after.doc).toBe(before.doc);
          await queue.drain(b, async () => {
            root = a;
            app.setRoot(a);
          });
          const final = snapshot('after');
          expect(final.head).toBe(final.remote);
          expect(final.doc).toBe(digest(data));
          expect(final.status).toBe('');
          expect(final.markers).toEqual([]);
          record('verified', { i, point, order, head: final.head, doc: final.doc });
        } finally {
          release();
          spy.mockRestore();
          app.stopAutoSync();
        }
      }
    });
  },
  rounds * 60000,
);
