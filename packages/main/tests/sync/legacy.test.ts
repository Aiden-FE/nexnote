// Historical probes for P0 only. Replace the driver with the SyncEngine at cutover.
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { GitService } from '../../src/git/git-service';
import { scenario } from './git-lab';

function service(root: string) {
  const git = new GitService({ useSystemGit: true, minCommitIntervalMs: 0 });
  git.setRoot(root);
  return git;
}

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
