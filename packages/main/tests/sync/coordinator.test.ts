import { expect, it } from 'vitest';
import { scenario } from './git-lab';
import { acquireLease } from '../../src/sync/vault-lease';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { sep } from 'node:path';

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((r) => {
    release = r;
  });
  return { wait, release };
}

it('E2: serializes snapshots, work and outcome under one lease, merging queued automatic requests', async () => {
  await scenario('fifo', async ({ a, git, record }) => {
    const entered = barrier(),
      go = barrier();
    const order: string[] = [];
    const queue = new VaultCoordinator({
      observe({ root: _root, ...event }) {
        record(event.stage, event);
        if (['start', 'finish'].includes(event.stage))
          expect(() => acquireLease(a)).toThrow('LOCK_BLOCKED');
      },
    });
    const first = queue.run(a, 'commit', async () => {
      entered.release();
      await go.wait;
      order.push('commit');
    });
    await entered.wait;
    const queued = ['pull', 'auto-sync', 'push', 'auto-sync', 'doctor'].map((kind) =>
      queue.run(a, kind, async () => {
        order.push(kind);
        expect(() => acquireLease(a)).toThrow('LOCK_BLOCKED');
        git(a, 'fetch');
      }),
    );
    try {
      expect(queue.queueStats(a + sep + '.')).toMatchObject({ queueDepth: 4, writerActive: true });
      expect(queue.queueStats(a)).toMatchObject({ queueDepth: 4, writerActive: true });
      await new Promise((done) => setTimeout(done, 15));
      expect(queue.queueStats(a).oldestWaitMs).toBeGreaterThan(0);
    } finally {
      go.release();
      await Promise.all([first, ...queued]);
    }
    expect(queue.queueStats(a)).toEqual({ queueDepth: 0, oldestWaitMs: 0, writerActive: false });
    expect(order).toEqual(['commit', 'pull', 'auto-sync', 'push', 'doctor']);
    acquireLease(a).release();
  });
});

it('E7: cancels queued automatic work, drains saves and never forcibly unlocks on timeout', async () => {
  await scenario('switch', async ({ a, record }) => {
    const entered = barrier(),
      go = barrier();
    const queue = new VaultCoordinator({
      observe({ root: _root, ...event }) {
        record(event.stage, event);
      },
    });
    const active = queue.run(a, 'push', async () => {
      entered.release();
      await go.wait;
    });
    await entered.wait;
    const auto = expect(queue.run(a, 'auto-sync', async () => {})).rejects.toThrow(
      'VAULT_SWITCHING',
    );
    const order: string[] = [];
    const save = queue.run(a, 'save', async () => {
      order.push('save');
    });
    await expect(
      queue.drain(
        a,
        async () => {
          order.push('wrong');
        },
        10,
      ),
    ).rejects.toThrow('DRAIN_TIMEOUT');
    expect(() => acquireLease(a)).toThrow('LOCK_BLOCKED');
    const switched = queue.drain(a, async () => {
      order.push('switch');
    });
    go.release();
    await Promise.all([active, save, switched, auto]);
    expect(order).toEqual(['save', 'switch']);
  });
});

it('keeps a timed-out writer locked until it returns and stops dispatch until recovery', async () => {
  await scenario('timeout', async ({ a, record }) => {
    const blocked = barrier(),
      go = barrier();
    const queue = new VaultCoordinator({
      timeoutMs: 40,
      observe({ root: _root, ...event }) {
        record(event.stage, event);
        if (event.code === 'OPERATION_TIMEOUT') blocked.release();
      },
    });
    const active = queue.run(a, 'push', async () => {
      await go.wait;
    });
    const next = expect(
      queue.run(a, 'pull', async () => {
        throw Error('should not run');
      }),
    ).rejects.toThrow('INTERRUPTED_OPERATION');
    await blocked.wait;
    expect(() => acquireLease(a)).toThrow('LOCK_BLOCKED');
    go.release();
    await expect(active).rejects.toThrow('OPERATION_TIMEOUT');
    await next;
    await queue.run(a, 'recovery', async (tx) => tx.assertHeld());
    await queue.run(a, 'commit', async (tx) => tx.assertHeld());
  });
});
