// Historical probes for P0 only. Replace the driver with the SyncEngine at cutover.
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { GitService } from '../../src/git/git-service';
import { scenario, commitBarrier } from './git-lab';

function service(root: string) {
  const git = new GitService({ useSystemGit: true, minCommitIntervalMs: 0 });
  git.setRoot(root);
  return git;
}

it.each(['manual', 'timer'])('observes %s sync with an active auto commit', async (trigger) => {
  await scenario(trigger, async ({ a, record, snapshot }) => {
    const app = service(a);
    const before = snapshot('before');
    writeFileSync(join(a, 'doc.md'), 'edited\n');
    const gate = commitBarrier(a);
    const commit = vi.spyOn(app, 'commitAuto');
    const sync = vi.spyOn(app, 'sync');
    try {
      record('schedule');
      app.scheduleAutoCommit('edit', 500);
      const hookPid = await gate.entered;
      record('pre-commit', { hookPid, pending: app.hasPendingAutoCommit() });
      expect(app.hasPendingAutoCommit()).toBe(false);
      if (trigger === 'timer') {
        app.configureAutoSync(1, 'rebase');
        await vi.waitFor(() => expect(sync.mock.results.length).toBeGreaterThan(0), {
          timeout: 5000,
        });
      } else {
        void app.sync({ strategy: 'rebase' }).catch(() => undefined);
      }
      const result = sync.mock.results[0]!;
      if (result.type !== 'return') throw new Error('sync did not start');
      const code = await result.value.then(
        () => 'ok',
        (error: { code: string }) => error.code,
      );
      app.stopAutoSync();
      record('sync', { trigger, code });
      const blocked = snapshot('during');
      expect(blocked).toMatchObject({
        head: before.head,
        remote: before.remote,
        upstream: before.upstream,
        unmerged: '',
        markers: [],
      });
      expect(blocked.status).toContain('doc.md');
      expect(code).toBe('WORKTREE_DIRTY');
    } finally {
      app.stopAutoSync();
      sync.mockRestore();
      record('release');
      gate.release();
      const started = commit.mock.results[0];
      commit.mockRestore();
      if (started?.type === 'return') await started.value;
    }
    await app.sync({ strategy: 'rebase' });
    const after = snapshot('retry');
    expect(after.head).not.toBe(before.head);
    expect(after.remote).toBe(after.head);
    expect(after.status).toBe('');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('edited\n');
  });
});

it('documents the historical rebind when desk tracks origin/main', async () => {
  await scenario('desk', async ({ a, git, snapshot }) => {
    git(a, 'branch', '-m', 'desk');
    const before = snapshot('desk-bound');
    expect(before.tracking).toBe('refs/remotes/origin/main');
    const app = service(a);
    writeFileSync(join(a, 'doc.md'), 'desk\n');
    app.scheduleAutoCommit('edit');
    await app.sync({ strategy: 'rebase' });
    const after = snapshot('desk-pushed');
    expect(after.remote).toBe(before.remote);
    expect(after.head).not.toBe(before.head);
    expect(after.tracking).toBe('refs/remotes/origin/desk');
    expect(after.refs).toContain('refs/heads/desk ' + after.head);
  });
});

it('integrates a previously fetched commit even with unchanged tracking OID', async () => {
  await scenario('behind', async ({ a, b, git, snapshot }) => {
    writeFileSync(join(b, 'doc.md'), 'peer\n');
    git(b, 'commit', '-am', 'peer');
    git(b, 'push');
    git(a, 'fetch');
    const before = snapshot('fetched');
    expect(before.counts).toBe('0\t1');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).not.toBe('peer\n');
    await service(a).sync({ strategy: 'rebase' });
    const after = snapshot('integrated');
    expect(after).toMatchObject({
      counts: '0\t0',
      head: before.upstream,
      upstream: before.upstream,
      remote: before.remote,
    });
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('peer\n');
  });
});
