import { fork } from 'node:child_process';
import { once } from 'node:events';
import { it, expect, vi } from 'vitest';
import { join, dirname } from 'node:path';
import { writeFileSync, readFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { scenario, digest } from './git-lab';

const rounds = Number(process.env.NEXNOTE_STRESS_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 1000) throw Error('invalid rounds');
function permute(n: number) {
  const options = ['online', 'resume', 'external', 'write'] as const;
  const pool = [...options],
    order: typeof pool = [];
  while (pool.length) {
    const i = n % pool.length;
    n = Math.floor(n / pool.length);
    order.push(pool.splice(i, 1)[0]!);
  }
  return order;
}

it(
  'E0/E9: repeated single and paired desktop sync on a fixed remote',
  async () => {
    await scenario('desktop-empty', async ({ a, b, snapshot, record }) => {
      const before = [snapshot('baseline-a'), snapshot('baseline-b', b)];
      const starts = [0, 0],
        finishes = [0, 0];
      const peer = fork(join(import.meta.dirname, 'empty-peer.mjs'), [b], { execArgv: [] });
      const exited = once(peer, 'exit');
      const receive = async () => {
        const [message] = await once(peer, 'message', { signal: AbortSignal.timeout(25000) });
        expect(message.pid).toBe(peer.pid);
        return message;
      };
      const ready = receive();
      let startAt = 0,
        finishAt = 0;
      const engines = [a].map((root, device) => {
        const coordinator = new VaultCoordinator({
          observe({ root: _root, ownerToken: _token, ...event }) {
            if (event.kind !== 'auto-sync') return;
            if (event.stage === 'start') {
              starts[device]!++;
              startAt = Date.now();
            }
            if (event.stage === 'finish') finishAt = Date.now();
            if (event.stage === 'finish' && event.code === 'OK') finishes[device]!++;
            record(event.stage, { ...event, device });
          },
        });
        const engine = new SyncEngine({ useSystemGit: true, coordinator });
        engine.setRoot(root);
        engine.configureAutoSync(300);
        return { engine, coordinator, root, pid: process.pid };
      });
      try {
        expect((await ready).phase).toBe('ready');
        for (const id of ['E0', 'E9']) {
          for (let i = 0; i < rounds; i++) {
            const order = permute(i);
            const devices = id === 'E0' ? [0] : i % 2 ? [1, 0] : [0, 1];
            const pids = devices.map((d) => (d === 0 ? process.pid : peer.pid));
            expect(new Set(pids).size).toBe(devices.length);
            record('round', { id, i, devices, order, pids });
            const previous = starts.slice();
            const response = id === 'E9' ? receive() : null;
            for (const d of devices) {
              if (d === 1) {
                peer.send({ order, i });
                continue;
              }
              const { engine, coordinator, root } = engines[d]!;
              // Hold the lane for this turn so all queued events join the same request.
              void coordinator.run(root, 'barrier', async () => {});
              engine.scheduler.trigger('timer');
              for (const source of order) engine.scheduler.trigger(source);
            }
            let peerStart = 0,
              peerEnd = 0;
            if (response) {
              const result = await response;
              expect(result).toMatchObject({ phase: 'scheduled', i });
              for (const event of result.events) {
                if (event.stage === 'start') {
                  starts[1]!++;
                  peerStart = event.observedAt;
                }
                if (event.stage === 'finish') peerEnd = event.observedAt;
                if (event.stage === 'finish' && event.code === 'OK') finishes[1]!++;
                record(event.stage, { ...event, device: 1, pid: peer.pid });
              }
            }
            await vi.waitFor(
              () => {
                expect(engines[0]!.engine.scheduler.state.phase).toBe('scheduled');
              },
              { timeout: 20000, interval: 25 },
            );
            for (const d of devices) {
              expect(starts[d]! - previous[d]!).toBe(1);
              expect(finishes[d]).toBe(starts[d]);
              expect(snapshot(id + '-' + i, [a, b][d]!)).toEqual(before[d]);
            }
            if (response) {
              expect(peerStart).toBeGreaterThan(0);
              expect(Math.min(finishAt, peerEnd)).toBeGreaterThan(Math.max(startAt, peerStart));
            }
            record('verified', {
              id,
              i,
              order,
              devices,
              pids,
              startAt,
              finishAt,
              peerStart,
              peerEnd,
              finishes: finishes.slice(),
            });
          }
        }
      } finally {
        for (const e of engines) e.engine.stopAutoSync();
        if (peer.connected) peer.disconnect();
        await exited;
      }
    });
  },
  Math.max(30000, rounds * 50000),
);

it('isolates an affected desktop while a healthy desktop publishes, then verifies recovery', async () => {
  await scenario('isolation-drill', async ({ a, b, record, git, snapshot }) => {
    const dir = join(dirname(a), 'profile');
    const diagnostics = new SyncDiagnostics(dir);
    const engines = [a, b].map((root) => {
      const coordinator = new VaultCoordinator({ stateDir: dir });
      const engine = new SyncEngine({ useSystemGit: true, coordinator, diagnostics });
      engine.setRoot(root);
      engine.configureAutoSync(300);
      return engine;
    });
    const [affected, healthy] = engines as [SyncEngine, SyncEngine];
    try {
      const bytes = readFileSync(join(a, 'doc.md'));
      await affected.editorIncident('doc.md', 'external-edit');
      affected.scheduler.trigger('timer');
      await vi.waitFor(() => expect(affected.scheduler.state.phase).toBe('blocked'), {
        timeout: 10000,
      });
      const before = snapshot('isolated');
      writeFileSync(join(b, 'peer.md'), 'healthy');
      healthy.registerWrites(b, [{ path: 'peer.md', sha256: digest('healthy') }]);
      healthy.scheduler.trigger('timer');
      await vi.waitFor(() => expect(healthy.scheduler.state.phase).toBe('scheduled'), {
        timeout: 20000,
      });
      expect(git(b, 'show', '@{u}:peer.md')).toBe('healthy');
      expect(affected.scheduler.state.phase).toBe('blocked');
      expect(snapshot('still-isolated').head).toBe(before.head);
      await affected.editorIncident('doc.md', 'external-edit', digest(bytes));
      await vi.waitFor(() => expect(affected.scheduler.state.phase).toBe('scheduled'), {
        timeout: 20000,
      });
      expect(readFileSync(join(a, 'doc.md'))).toEqual(bytes);
      expect(readFileSync(join(a, 'peer.md'), 'utf8')).toBe('healthy');
      expect(snapshot('recovered').head).toBe(snapshot('healthy', b).head);
      record('verified', { incidents: diagnostics.open(a).length });
    } finally {
      for (const e of engines) e.stopAutoSync();
    }
  });
}, 60000);
