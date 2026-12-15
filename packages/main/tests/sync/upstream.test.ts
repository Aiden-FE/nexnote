import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario, digest } from './git-lab';

function service(root: string) {
  const git = new SyncEngine({ useSystemGit: true, minCommitIntervalMs: 0 });
  git.setRoot(root);
  return git;
}

it('E10: desk pushes only to the bound origin/main', async () => {
  await scenario('desk', async ({ a, git, snapshot }) => {
    git(a, 'branch', '-m', 'desk');
    const before = snapshot('desk-bound');
    expect(before.tracking).toBe('refs/remotes/origin/main');
    const app = service(a);
    writeFileSync(join(a, 'doc.md'), 'desk\n');
    app.registerWrites(a, [{ path: 'doc.md', sha256: digest('desk\n') }]);
    app.scheduleAutoCommit('edit');
    await app.sync({ strategy: 'rebase' });
    const after = snapshot('desk-pushed');
    expect(after.remote).toBe(after.head);
    expect(after.head).not.toBe(before.head);
    expect(after.tracking).toBe(before.tracking);
    expect(after.refs).toBe('refs/heads/main ' + after.head);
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

it('E0: a clean sync adds no commits and leaves index and content untouched', async () => {
  await scenario('clean', async ({ a, snapshot }) => {
    const before = snapshot('before');
    await service(a).sync({ strategy: 'rebase' });
    expect(snapshot('after')).toEqual(before);
  });
});

it('E11: incompatible edits stop before either side is integrated', async () => {
  await scenario('diverged', async ({ a, b, git, snapshot }) => {
    for (const device of [a, b]) {
      writeFileSync(join(device, 'doc.md'), device === a ? 'mine\n' : 'theirs\n');
      git(device, 'commit', '-am', 'edit');
    }
    git(b, 'push');
    const before = snapshot('before');
    await expect(service(a).sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'DIVERGED',
    });
    const after = snapshot('after');
    expect(after).toMatchObject({
      head: before.head,
      remote: before.remote,
      counts: '1\t1',
      markers: [],
      unmerged: '',
      doc: before.doc,
      index: before.index,
    });
    expect(git(a, 'show', '@{u}:doc.md')).toBe('theirs');
  });
});

it.each(['detached', 'unset', 'drift', 'deleted'])(
  'blocks %s target without creating a branch',
  async (fault) => {
    await scenario(fault, async ({ a, git, remote, snapshot }) => {
      const before = snapshot('before');
      if (fault === 'detached') git(a, 'checkout', '--detach');
      if (fault === 'unset') git(a, 'branch', '--unset-upstream');
      if (fault === 'deleted') git(remote, 'update-ref', '-d', 'refs/heads/main');
      const refs = git(remote, 'for-each-ref', '--format=%(objectname)', 'refs/heads');
      await expect(
        service(a).sync({
          strategy: 'rebase',
          onProgress: (event) => {
            if (fault === 'drift' && event.phase === 'fetching')
              git(a, 'config', 'branch.main.merge', 'refs/heads/moved');
          },
        }),
      ).rejects.toThrow();
      expect(git(a, 'rev-parse', 'HEAD')).toBe(before.head);
      expect(git(remote, 'for-each-ref', '--format=%(objectname)', 'refs/heads')).toBe(refs);
    });
  },
);

it('protects ignored device bytes when a peer starts tracking config again', async () => {
  await scenario('config-reintroduced', async ({ a, b, git, snapshot }) => {
    for (const root of [a, b]) {
      mkdirSync(join(root, '.nexnote'), { recursive: true });
      writeFileSync(join(root, '.nexnote/config.json'), root === a ? 'mine' : 'peer');
    }
    git(b, 'add', '-f', '.nexnote/config.json');
    git(b, 'commit', '-m', 'legacy client');
    git(b, 'push');
    const before = snapshot('before');
    await expect(service(a).sync({ strategy: 'rebase' })).rejects.toThrow(
      /MIGRATION_REMOTE_CONFIG/,
    );
    const after = snapshot('blocked');
    expect(after.config).toBe(before.config);
    expect(after.head).toBe(before.head);
    expect(git(a, 'ls-files', '--', '.nexnote/config.json')).toBe('');
  });
});
