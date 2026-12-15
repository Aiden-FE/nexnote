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
