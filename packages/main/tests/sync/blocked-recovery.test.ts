import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { GitStatus } from '@nexnote/shared';
import { GitAdapter } from '../../src/git/git-adapter';
import { GitSyncDoctor } from '../../src/git/git-sync-doctor';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { digest, scenario } from './git-lab';

it('recovers runtime after a TLS failure enters backoff and a verified doctor push succeeds', async () => {
  await scenario('blocked-repair', async ({ a, git }) => {
    const dir = join(dirname(a), 'profile');
    const coordinator = new VaultCoordinator({ stateDir: dir });
    const diagnostics = new SyncDiagnostics(dir);
    const engine = new SyncEngine({
      coordinator,
      diagnostics,
      useSystemGit: true,
    });
    engine.setRoot(a);
    const statuses: GitStatus[] = [];
    engine.onStatusChanged((status) => statuses.push(status));
    const reset = Object.assign(
      new Error(
        'fatal: unable to access https://github.com/example/repo.git/: Recv failure: Connection was reset',
      ),
      { code: 'REMOTE_OPERATION_FAILED' },
    );
    const spy = vi.spyOn(GitAdapter.prototype, 'fetch').mockImplementation(async function () {
      throw reset;
    });
    try {
      const failure = await engine.sync({ strategy: 'rebase' }).catch((error) => error);
      expect(failure).toMatchObject({ code: 'NETWORK_ERROR' });
      expect(String(failure.message)).toMatch(/系统代理|system proxy/i);
      engine.configureAutoSync(300, 'rebase');
      engine.scheduler.trigger('resume');
      await vi.waitFor(
        () => expect(engine.scheduler.state).toMatchObject({ phase: 'backoff', code: 'NETWORK' }),
        { timeout: 15000 },
      );
    } finally {
      spy.mockRestore();
    }

    writeFileSync(join(a, 'doc.md'), 'local repair\n');
    git(a, 'commit', '-am', 'local repair');
    const doctor = new GitSyncDoctor({ git: engine, getRoot: () => a });
    const diagnosis = await doctor.diagnose();
    expect(diagnosis.issue.code).toBe('AHEAD_REMOTE');
    expect(diagnosis.plan.action).toBe('push');
    const prepared = await doctor.prepare('push');
    await doctor.execute(prepared.ticket);

    const status = await engine.status();
    expect(status.runtime).toMatchObject({ phase: 'scheduled', retries: 0 });
    expect(status.runtime?.code).toBeUndefined();
    expect(status.runtime?.lastSuccessAt).toBeTypeOf('number');
    expect(status.ahead).toBe(0);
    expect(status.behind).toBe(0);
    expect(
      statuses.some(
        (entry) =>
          entry.runtime?.phase === 'scheduled' &&
          entry.runtime.code === undefined &&
          entry.runtime.retries === 0 &&
          entry.ahead === 0 &&
          entry.behind === 0,
      ),
    ).toBe(true);
    expect(git(a, 'show', '@{u}:doc.md')).toBe('local repair');
    engine.stopAutoSync();
  });
}, 30000);

it('rechecks a persisted remote block on restart and resumes automatic commit and sync', async () => {
  await scenario('blocked-restart', async ({ a, git }) => {
    const dir = join(dirname(a), 'profile');
    const coordinator = new VaultCoordinator({ stateDir: dir });
    coordinator.schedules.update(a, (state) => {
      state.schedule = {
        phase: 'blocked',
        code: 'REMOTE_OPERATION_FAILED',
        sources: ['timer'],
        retries: 1,
        rerunRequested: false,
      };
    });
    const diagnostics = new SyncDiagnostics(dir);
    const engine = new SyncEngine({ coordinator, diagnostics, useSystemGit: true });
    engine.setRoot(a);
    engine.configureAutoSync(300, 'rebase', true);
    expect(engine.scheduler.state).toMatchObject({
      phase: 'blocked',
      code: 'REMOTE_OPERATION_FAILED',
      retries: 1,
    });
    expect((await engine.status()).runtime).toMatchObject({
      phase: 'blocked',
      code: 'REMOTE_OPERATION_FAILED',
      retries: 1,
    });
    const statuses: GitStatus[] = [];
    engine.onStatusChanged((status) => statuses.push(status));

    await engine.recheckBlocked();
    await vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('scheduled'), {
      timeout: 15000,
    });
    const recovered = await engine.status();
    expect(recovered.runtime).toMatchObject({ phase: 'scheduled', retries: 0 });
    expect(recovered.runtime?.code).toBeUndefined();
    expect(statuses.some((status) => status.runtime?.phase === 'scheduled')).toBe(true);

    const edit = 'after recovery\n';
    writeFileSync(join(a, 'doc.md'), edit);
    engine.registerWrites(a, [{ path: 'doc.md', sha256: digest(edit) }]);
    await engine.commitAuto('after recovery', { skipThrottle: true });
    engine.scheduler.trigger('resume');
    await vi.waitFor(
      () => {
        expect(git(a, 'show', '@{u}:doc.md')).toBe('after recovery');
        expect(engine.scheduler.state.phase).toBe('scheduled');
      },
      { timeout: 15000 },
    );
    engine.stopAutoSync();
  });
}, 30000);

it('does not mark lastSuccessAt until a pending local commit reaches the remote', async () => {
  await scenario('doctor-commit-last-success', async ({ a, git }) => {
    const dir = join(dirname(a), 'profile');
    const coordinator = new VaultCoordinator({ stateDir: dir });
    coordinator.schedules.update(a, (state) => {
      state.schedule = {
        phase: 'blocked',
        code: 'REMOTE_OPERATION_FAILED',
        sources: ['timer'],
        retries: 1,
        rerunRequested: false,
      };
    });
    const engine = new SyncEngine({
      coordinator,
      diagnostics: new SyncDiagnostics(dir),
      useSystemGit: true,
    });
    engine.setRoot(a);
    engine.configureAutoSync(300, 'rebase', true);
    writeFileSync(join(a, 'doc.md'), 'local doctor commit\n');
    const doctor = new GitSyncDoctor({ git: engine, getRoot: () => a });
    expect((await doctor.diagnose()).plan.action).toBe('commit');
    const prepared = await doctor.prepare('commit');
    const spy = vi
      .spyOn(GitAdapter.prototype, 'fetch')
      .mockRejectedValue(Object.assign(new Error('Connection was reset'), { code: 'ECONNRESET' }));
    try {
      await doctor.execute(prepared.ticket);
      await vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('backoff'), {
        timeout: 15000,
      });
      const status = await engine.status();
      expect(status.ahead).toBe(1);
      expect(status.runtime?.lastSuccessAt).toBeUndefined();
      expect(git(a, 'show', 'HEAD:doc.md')).toBe('local doctor commit');
    } finally {
      spy.mockRestore();
      engine.stopAutoSync();
    }
  });
}, 30000);
