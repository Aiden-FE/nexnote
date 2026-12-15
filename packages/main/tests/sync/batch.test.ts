import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { GitService } from '../../src/git/git-service';
import { scenario, digest } from './git-lab';

it('isolates a registered batch from staged-only bytes and unregistered edits', async () => {
  await scenario('batch', async ({ a, git, snapshot, record }) => {
    const app = new GitService({ useSystemGit: true, minCommitIntervalMs: 0 });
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
