import { vi, it, expect } from 'vitest';
import { join, dirname } from 'node:path';
import { writeFileSync } from 'node:fs';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { acquireLease } from '../../src/sync/vault-lease';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultFsService } from '../../src/fs/fs-service';
import { scenario } from './git-lab';

it('E0 E9: simultaneous timers on two clean clones leave history and index unchanged', async () => {
  await scenario('dual-empty', async ({ a, b, snapshot, record }) => {
    const before = snapshot('before');
    const engines = [a, b].map((root, i) => {
      const engine = new SyncEngine({
        useSystemGit: true,
        onSchedule: (_, state) => record(state.phase, { ...state, device: i }),
      });
      engine.setRoot(root);
      engine.configureAutoSync(1);
      return engine;
    });
    try {
      const finished = new Set<number>();
      engines.forEach((e, i) =>
        e.onSyncProgress((event) => {
          if (event.phase === 'done') finished.add(i);
        }),
      );
      await vi.waitFor(() => expect(finished.size).toBe(2), { timeout: 15000 });
      expect(snapshot('after')).toEqual(before);
      expect(snapshot('second', b).head).toBe(before.head);
    } finally {
      for (const e of engines) e.stopAutoSync();
    }
  });
}, 30000);

it('E2: saves queued behind a live fetch precede a single follow-up sync', async () => {
  await scenario('save-rerun', async ({ a, git, record }) => {
    const queue = new VaultCoordinator();
    const engine = new SyncEngine({
      coordinator: queue,
      useSystemGit: true,
      onSchedule: (_, state) => record(state.phase, state),
    });
    engine.setRoot(a);
    const fs = new VaultFsService(() => a, undefined, engine, queue);
    let fetches = 0;
    let writing: Promise<unknown> | undefined;
    engine.onSyncProgress(({ phase }) => {
      if (phase === 'fetching' && ++fetches === 1) {
        writing = fs.writeTextFile('doc.md', 'queued');
        for (let i = 0; i < 100; i++) engine.scheduler.trigger('online');
      }
    });
    engine.configureAutoSync();
    try {
      engine.scheduler.trigger('resume');
      await vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('scheduled'), {
        timeout: 15000,
      });
      await writing;
      expect(fetches).toBe(2);
      expect(git(a, 'show', '@{u}:doc.md')).toBe('queued');
    } finally {
      engine.stopAutoSync();
    }
  });
}, 30000);

it('E7 E8: a live lease blocks a request, restart resumes it after release', async () => {
  await scenario('lock-restart', async ({ a, record }) => {
    const create = () => {
      const coordinator = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
      const engine = new SyncEngine({
        coordinator,
        useSystemGit: true,
        onSchedule: (_, state) => record(state.phase, state),
      });
      engine.setRoot(a);
      engine.configureAutoSync(300, 'rebase', true);
      return engine;
    };
    const first = create();
    const lock = acquireLease(a);
    try {
      first.scheduler.trigger('resume');
      await vi.waitFor(() => expect(first.scheduler.state.code).toBe('LOCK_BLOCKED'));
    } finally {
      first.stopAutoSync();
      lock.release();
    }
    const second = create();
    try {
      expect(second.scheduler.state.phase).toBe('backoff');
      await vi.waitFor(() => expect(second.scheduler.state.phase).toBe('scheduled'), {
        timeout: 15000,
      });
    } finally {
      second.stopAutoSync();
    }
  });
}, 30000);

it('E11: actual divergent edits block automatic integration without losing either side', async () => {
  await scenario('auto-diverged', async ({ a, b, git, record }) => {
    for (const root of [a, b]) {
      writeFileSync(join(root, 'doc.md'), root === a ? 'local' : 'remote');
      git(root, 'commit', '-am', 'edit');
    }
    git(b, 'push');
    const engine = new SyncEngine({
      useSystemGit: true,
      onSchedule: (_, state) => record(state.phase, state),
    });
    engine.setRoot(a);
    engine.configureAutoSync();
    try {
      engine.scheduler.trigger('resume');
      await vi.waitFor(() => expect(engine.scheduler.state.code).toBe('DIVERGED'), {
        timeout: 15000,
      });
      expect(git(a, 'show', 'HEAD:doc.md')).toBe('local');
      expect(git(a, 'show', '@{u}:doc.md')).toBe('remote');
      expect(git(a, 'status', '--porcelain')).toBe('');
    } finally {
      engine.stopAutoSync();
    }
  });
}, 30000);

it('E8 E10: verifies a lost push response by fetching before attempting another push', async () => {
  await scenario('push-ack', async ({ a, git, record }) => {
    const { GitAdapter } = await import('../../src/git/git-adapter');
    const actual = GitAdapter.prototype.push;
    const spy = vi.spyOn(GitAdapter.prototype, 'push').mockImplementationOnce(async function (
      this: InstanceType<typeof GitAdapter>,
      ...args
    ) {
      await actual.apply(this, args);
      throw Error('network response lost');
    });
    const create = () => {
      const queue = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
      const engine = new SyncEngine({ useSystemGit: true, coordinator: queue });
      engine.setRoot(a);
      return { engine, queue };
    };
    try {
      const { engine, queue } = create();
      const fs = new VaultFsService(() => a, undefined, engine, queue);
      await fs.writeTextFile('doc.md', 'delivered');
      await expect(engine.sync({ strategy: 'rebase' })).rejects.toThrow();
      const pending = queue.ledger.read(a).push;
      expect(pending?.head).toBe(git(a, 'rev-parse', 'HEAD'));
      record('push-unknown', pending);
      const restarted = create();
      await restarted.engine.sync({ strategy: 'rebase' });
      expect(spy).toHaveBeenCalledOnce();
      expect(restarted.queue.ledger.read(a).push).toBeUndefined();
      expect(git(a, 'show', '@{u}:doc.md')).toBe('delivered');
    } finally {
      spy.mockRestore();
    }
  });
}, 30000);

it('E8: real process exit after push keeps a verifiable outstanding intent', async () => {
  await scenario('push-exit', async ({ a, git, record }) => {
    const { spawnSync } = await import('node:child_process');
    writeFileSync(join(a, 'doc.md'), 'pushed');
    git(a, 'commit', '-am', 'local');
    const child = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'write-crash.mjs'), a, 'push'],
      { encoding: 'utf8', timeout: 20000, windowsHide: true },
    );
    expect(child.status, child.stderr).toBe(76);
    const coordinator = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
    const engine = new SyncEngine({ useSystemGit: true, coordinator });
    expect(() => acquireLease(a)).toThrow('INTERRUPTED_OPERATION');
    record('interrupted-push', { head: coordinator.ledger.read(a).push?.head });
    await engine.resumePush(a);
    await coordinator.run(a, 'initialize', async () => {
      engine.setRoot(a);
    });
    await engine.sync({ strategy: 'rebase' });
    expect(coordinator.ledger.read(a).push).toBeUndefined();
    expect(git(a, 'rev-parse', 'HEAD')).toBe(git(a, 'rev-parse', '@{u}'));
  });
}, 30000);
