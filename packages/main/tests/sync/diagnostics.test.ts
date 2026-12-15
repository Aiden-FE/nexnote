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
