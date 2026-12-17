import { it, expect } from 'vitest';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { scenario } from './git-lab';
import { dirname, join } from 'node:path';

it('deduplicates incidents and preserves active evidence across rotation and restart', async () => {
  await scenario('incident-restart', async ({ a }) => {
    let now = 200;
    const dir = join(dirname(a), 'profile');
    const diag = new SyncDiagnostics(dir, () => now);
    const one = diag.detect(a, 'external-edit', 'private.md', 'WRITE_DRIFT', 'a');
    expect(diag.detect(a, 'external-edit', 'private.md', 'WRITE_DRIFT', 'a')).toBe(one);
    const two = diag.detect(a, 'binary-editor', 'secret.xlsx', 'BINARY_CONFLICT', 'b');
    const three = diag.detect(a, 'git-integration', 'HEAD', 'UNMERGED_INDEX', 'c');
    expect(diag.open(a)).toHaveLength(3);
    diag.dismiss(a, one);
    expect(diag.open(a)).toHaveLength(3);
    diag.resolve(a, two, 'verified');
    diag.record(a, {
      stage: 'start',
      branch: 'secret',
      url: 'https://password@github.com',
      content: 'private',
    });
    expect(diag.preview(a)).not.toMatch(/secret|password|private|https|xlsx/);
    now += 91 * 86400000;
    diag.rotate(a);
    const reopened = new SyncDiagnostics(dir, () => now);
    expect(
      reopened
        .open(a)
        .map((i) => i.incidentId)
        .sort(),
    ).toEqual([one, three].sort());
    expect(reopened.preview(a)).not.toContain(two);
    expect(reopened.preview(a)).toContain(one);
    expect(reopened.preview(a)).not.toContain('"start"');
  });
});

it('E12: resolving one file cannot unlock a second incident, verified choices resume pending sync', async () => {
  await scenario('incident-unlock', async ({ a, git }) => {
    const { SyncEngine } = await import('../../src/git/sync-engine');
    const { VaultCoordinator } = await import('../../src/sync/coordinator');
    const { readFileSync, writeFileSync } = await import('node:fs');
    const { digest } = await import('./git-lab');
    const coordinator = new VaultCoordinator();
    const diag = new SyncDiagnostics(join(dirname(a), 'profile'));
    const engine = new SyncEngine({ coordinator, diagnostics: diag, useSystemGit: true });
    engine.setRoot(a);
    const disk = readFileSync(join(a, 'doc.md'));
    writeFileSync(join(a, 'file.xlsx'), Buffer.from([0xff, 0, 1]));
    await engine.editorIncident('doc.md', 'external-edit');
    await engine.editorIncident('file.xlsx', 'binary-editor');
    await expect(engine.sync({ strategy: 'rebase' })).rejects.toThrow('EDITOR_CONFLICT');
    await engine.editorIncident('doc.md', 'external-edit', digest(disk));
    expect(diag.open(a)).toHaveLength(1);
    await expect(engine.sync({ strategy: 'rebase' })).rejects.toThrow('EDITOR_CONFLICT');
    await expect(
      engine.editorIncident('file.xlsx', 'binary-editor', digest('stale')),
    ).rejects.toThrow('WRITE_DRIFT');
    await engine.editorIncident(
      'file.xlsx',
      'binary-editor',
      digest(readFileSync(join(a, 'file.xlsx'))),
    );
    await engine.sync({ strategy: 'rebase' });
    expect(git(a, 'ls-tree', '--name-only', '@{u}')).toContain('file.xlsx');
    expect(diag.open(a)).toHaveLength(0);
  });
}, 30000);

it('suppresses repeated failed repairs across restarts until evidence changes', async () => {
  await scenario('failed-repair', async ({ a }) => {
    const dir = join(dirname(a), 'profile');
    const diag = new SyncDiagnostics(dir);
    const id = diag.detect(a, 'git-integration', 'HEAD', 'UNMERGED_INDEX', 'snapshot');
    diag.repair(a, 'preserve-local-and-abort', 'first', 'started', 'one');
    diag.repair(a, 'preserve-local-and-abort', 'first', 'failed', 'one');
    const reopened = new SyncDiagnostics(dir);
    expect(() => reopened.repair(a, 'preserve-local-and-abort', 'first', 'started', 'two')).toThrow(
      'REPAIR_ALREADY_FAILED',
    );
    reopened.repair(a, 'preserve-local-and-abort', 'second', 'started', 'three');
    expect(reopened.open(a).find((i) => i.incidentId === id)?.phase).toBe('resolving');
    reopened.resolve(a, id, 'verified');
    expect(reopened.preview(a)).toContain('blocked');
    expect(reopened.preview(a)).not.toContain('first');
  });
});

it('records network repair failures as transient so the same snapshot can retry', async () => {
  await scenario('transient-repair', async ({ a }) => {
    const dir = join(dirname(a), 'profile');
    const { SyncEngine, GitServiceError } = await import('../../src/git/sync-engine');
    const { VaultCoordinator } = await import('../../src/sync/coordinator');
    const coordinator = new VaultCoordinator({ stateDir: dir });
    const diag = new SyncDiagnostics(dir);
    const engine = new SyncEngine({ coordinator, diagnostics: diag, useSystemGit: true });
    engine.setRoot(a);
    await coordinator.run(a, 'doctor', async (tx) => {
      await expect(
        engine.attemptRepair(tx, 'push', 'same-snapshot', async () => {
          throw new GitServiceError(
            'fatal: unable to access https://github.com/example/repo.git/: Recv failure: Connection was reset',
            'REMOTE_OPERATION_FAILED',
          );
        }),
      ).rejects.toMatchObject({ code: 'REMOTE_OPERATION_FAILED' });
      await expect(
        engine.attemptRepair(tx, 'push', 'same-snapshot', async () => 'recovered'),
      ).resolves.toBe('recovered');
    });
    const events = (JSON.parse(diag.preview(a)) as { events: Array<{ stage?: string }> }).events;
    expect(events.some((event) => event.stage === 'transient')).toBe(true);
  });
});

it.each([0, 300])(
  'resolves verified manual repairs on restart and respects interval %i',
  async (interval) => {
    await scenario('manual-recovery-' + interval, async ({ a, b, git }) => {
      const { SyncEngine } = await import('../../src/git/sync-engine');
      const { VaultCoordinator } = await import('../../src/sync/coordinator');
      const { writeFileSync } = await import('node:fs');
      const dir = join(dirname(a), 'profile');
      const coordinator = new VaultCoordinator({ stateDir: dir });
      const diag = new SyncDiagnostics(dir);
      for (const root of [a, b]) {
        writeFileSync(join(root, 'doc.md'), root === a ? 'mine' : 'peer');
        git(root, 'commit', '-am', 'edit');
      }
      git(b, 'push');
      const engine = new SyncEngine({ coordinator, useSystemGit: true, diagnostics: diag });
      engine.setRoot(a);
      await expect(engine.sync({ strategy: 'merge' })).rejects.toThrow('DIVERGED');
      coordinator.schedules.update(a, (state) => {
        state.schedule = {
          phase: 'blocked',
          code: 'DIVERGED',
          sources: ['timer'],
          retries: 1,
          rerunRequested: false,
        };
      });
      git(a, 'merge', '--no-commit', '-X', 'ours', '@{u}');
      writeFileSync(join(a, 'doc.md'), 'mine and peer');
      git(a, 'commit', '-am', 'resolve');
      const queue = new VaultCoordinator({ stateDir: dir });
      const restarted = new SyncEngine({
        coordinator: queue,
        useSystemGit: true,
        diagnostics: diag,
      });
      restarted.setRoot(a);
      restarted.configureAutoSync(interval, 'merge', true);
      await restarted.recheckBlocked();
      await queue.run(a, 'barrier', async () => {});
      expect(diag.open(a)).toHaveLength(0);
      expect(restarted.scheduler.state.phase).toBe(interval ? 'scheduled' : 'paused');
      expect(git(a, 'rev-parse', 'HEAD') === git(a, 'rev-parse', '@{u}')).toBe(!!interval);
      restarted.stopAutoSync();
    });
  },
  30000,
);

it('paginates a redacted timeline without duplicating events added between pages', async () => {
  await scenario('timeline', async ({ a }) => {
    const diag = new SyncDiagnostics(join(dirname(a), 'profile'));
    for (let n = 0; n < 60; n++)
      diag.record(a, { stage: 'fetch', at: n, operationId: 'safe-' + n, secret: 'body' });
    const page = diag.timeline(a);
    expect(page.events).toHaveLength(50);
    diag.record(a, { stage: 'new' });
    const next = diag.timeline(a, page.before);
    expect(next.events).toHaveLength(10);
    expect(next.before).toBeUndefined();
    expect(JSON.stringify([page, next])).not.toContain('body');
    expect(new Set([...page.events, ...next.events].map((e) => e.operationId)).size).toBe(60);
  });
});

it('isolates two vaults under capacity pressure, rolls back ENOSPC and never rotates live evidence', async () => {
  await scenario('capacity', async ({ a, b, git, snapshot }) => {
    const { mkdirSync, writeFileSync, readFileSync } = await import('node:fs');
    const dir = join(dirname(a), 'profile');
    let full = false;
    const diag = new SyncDiagnostics(
      dir,
      () => 1234,
      { ordinary: 90, resolved: 1 },
      () => {
        if (full) throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
      },
    );
    const before = snapshot('before');
    const id = diag.detect(a, 'git-integration', 'HEAD', 'UNMERGED_INDEX', 'snapshot');
    const closed = diag.detect(a, 'external-edit', 'other', 'WRITE_DRIFT', 'v');
    diag.resolve(a, closed, 'v2');
    for (let n = 0; n < 5; n++) {
      diag.record(a, { stage: 'first-' + n });
      diag.record(b, { stage: 'second-' + n });
    }
    const path = join(a, '.nexnote/sync-runtime/recovery/old');
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, '1.patch'), 'private');
    const ref = 'refs/nexnote/recovery/old';
    git(a, 'update-ref', ref, before.head);
    const untouched = diag.preview(b);
    const initial = diag.preview(a);
    full = true;
    expect(() => diag.rotate(a)).toThrow('disk full');
    expect(diag.preview(a)).toBe(initial);
    full = false;
    diag.rotate(a);
    expect(diag.preview(a)).not.toContain('first-0');
    expect(diag.preview(a)).toContain('first-4');
    expect(diag.preview(a)).toContain(id);
    expect(diag.preview(a)).not.toContain(closed);
    expect(diag.preview(b)).toBe(untouched);
    expect(readFileSync(join(path, '1.patch'), 'utf8')).toBe('private');
    expect(git(a, 'rev-parse', ref)).toBe(before.head);
    expect(snapshot('after')).toEqual(before);
  });
});

it.each([true, false])(
  'requires a new local anomaly during fetch for self-conflict when stable=%s',
  async (stable) => {
    await scenario('fetch-anomaly-' + stable, async ({ a, b, git, snapshot, record }) => {
      const { vi } = await import('vitest');
      const { SyncEngine } = await import('../../src/git/sync-engine');
      const { GitAdapter } = await import('../../src/git/git-adapter');
      const { writeFileSync } = await import('node:fs');
      const diag = new SyncDiagnostics(join(dirname(a), 'profile'));
      expect(() => diag.detect(a, 'git-integration', 'HEAD', 'SELF_CONFLICT', 'unproven')).toThrow(
        'MISSING_EVIDENCE',
      );
      if (!stable) {
        writeFileSync(join(b, 'doc.md'), 'peer');
        git(b, 'commit', '-am', 'peer');
        git(b, 'push');
      }
      const before = snapshot('before');
      const engine = new SyncEngine({ useSystemGit: true, diagnostics: diag });
      engine.setRoot(a);
      const fetch = GitAdapter.prototype.fetch;
      const spy = vi.spyOn(GitAdapter.prototype, 'fetch').mockImplementationOnce(async function (
        this: InstanceType<typeof GitAdapter>,
        target,
      ) {
        const result = await fetch.call(this, target);
        writeFileSync(join(a, '.git/MERGE_HEAD'), before.head + '\n');
        return result;
      });
      try {
        await expect(engine.sync({ strategy: 'merge' })).rejects.toMatchObject({
          code: stable ? 'SELF_CONFLICT' : 'OPERATION_IN_PROGRESS',
        });
      } finally {
        spy.mockRestore();
      }
      const incident = diag.open(a)[0]!;
      expect(incident.code).toBe(stable ? 'SELF_CONFLICT' : 'OPERATION_IN_PROGRESS');
      diag.dismiss(a, incident.incidentId);
      const restarted = new SyncDiagnostics(join(dirname(a), 'profile'));
      expect(restarted.open(a)[0]?.dismissed).toBeTruthy();
      const fetched = restarted.timeline(a).events.find((e) => e.stage === 'fetched')!;
      expect(fetched.trackingBefore).toMatch(/^[a-f0-9]{64}$/);
      expect(fetched.trackingBefore === fetched.trackingAfter).toBe(stable);
      expect(restarted.preview(a)).not.toContain(before.head);
      record('classified', { code: incident.code, ...fetched });
      expect(snapshot('after').head).toBe(before.head);
    });
  },
  30000,
);
