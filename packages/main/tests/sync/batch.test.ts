import { VaultFsService } from '../../src/fs/fs-service';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario, digest, commitBarrier } from './git-lab';

it('isolates a registered batch from staged-only bytes and unregistered edits', async () => {
  await scenario('batch', async ({ a, git, snapshot, record }) => {
    const app = new SyncEngine({ useSystemGit: true, minCommitIntervalMs: 0 });
    app.setRoot(a);
    const name = '-[草稿] !.xlsx';
    const bytes = Buffer.from([0, 13, 10, 255, 10]);
    writeFileSync(join(a, name), bytes);
    writeFileSync(join(a, 'staged.md'), 'only in index');
    git(a, 'add', 'staged.md');
    writeFileSync(join(a, 'staged.md'), 'newer');
    writeFileSync(join(a, 'doc.md'), 'external');
    const before = snapshot('before');
    app.registerWrites(a, [{ path: name, sha256: digest(bytes) }]);
    await app.commitAuto('binary');
    const paths = git(a, 'diff', '--name-only', '-z', before.head, 'HEAD');
    const blob = git(a, 'rev-parse', 'HEAD:' + name);
    record('committed', { paths, blob, expected: digest(bytes) });
    expect(paths).toBe(name + '\0');
    expect(blob).toBe(git(a, 'hash-object', '--no-filters', '--', name));
    expect(git(a, 'show', ':staged.md')).toBe('only in index');
    const after = snapshot('after');
    expect(after.doc).toBe(before.doc);
    await app.commitAuto('empty');
    expect(git(a, 'rev-parse', 'HEAD')).toBe(after.head);
    app.registerWrites(a, [{ path: 'doc.md', sha256: digest('old') }]);
    await expect(app.commitAuto('drift')).rejects.toMatchObject({ code: 'WRITE_DRIFT' });
    expect(snapshot('blocked')).toEqual(after);
  });
});

it('never overwrites a competing git add during the commit hook', async () => {
  await scenario('index-drift', async ({ a, git, snapshot }) => {
    const app = new SyncEngine({ useSystemGit: true });
    app.setRoot(a);
    const path = join(a, 'doc.md');
    writeFileSync(path, 'mine');
    app.registerWrites(a, [{ path: 'doc.md', sha256: digest('mine') }]);
    const gate = commitBarrier(a);
    const commit = app.commitAuto('save');
    try {
      await gate.entered;
      writeFileSync(path, 'index only');
      git(a, 'add', 'doc.md');
      writeFileSync(path, 'worktree');
    } finally {
      gate.release();
    }
    await expect(commit).rejects.toMatchObject({ code: 'INDEX_DRIFT' });
    expect(git(a, 'show', ':doc.md')).toBe('index only');
    expect(snapshot('blocked').doc).toBe(digest('worktree'));
  });
});

it('only commits the application write, including on manual commit', async () => {
  await scenario('fs-register', async ({ a, git, snapshot }) => {
    const app = new SyncEngine({ useSystemGit: true });
    app.setRoot(a);
    const fs = new VaultFsService(() => a, undefined, app);
    await fs.writeTextFile('doc.md', 'saved');
    writeFileSync(join(a, 'other.md'), 'outside');
    const before = snapshot('written');
    await app.commitManual('save');
    const after = snapshot('committed');
    expect(git(a, 'diff', '--name-only', '-z', before.head, after.head)).toBe('doc.md\0');
    expect(git(a, 'show', 'HEAD:doc.md')).toBe('saved');
    expect(after.status).toContain('other.md');
  });
});
