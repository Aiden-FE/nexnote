import { VaultFsService } from '../../src/fs/fs-service';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { WriteGate } from '../../src/sync/write-gate';
import { scenario, digest } from './git-lab';

it('E8: resumes a partially applied multi-file transaction without rewriting finished files', async () => {
  await scenario('resume-batch', async ({ a, record }) => {
    const queue = new VaultCoordinator();
    const first = new WriteGate(queue, {
      onPhase(event) {
        record(event.phase, event);
        if (event.completed === 1 && event.phase === 'applying') throw Error('interrupted');
      },
    });
    const original = readFileSync(join(a, 'doc.md'));
    const bytes = Buffer.from([0, 255, 13, 10]);
    await expect(
      first.write(a, [
        { path: 'doc.md', base: digest(original), bytes: Buffer.from('text') },
        { path: 'sheet.xlsx', base: null, bytes },
      ]),
    ).rejects.toThrow('interrupted');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('text');
    const second = new WriteGate(queue, { onPhase: (e) => record(e.phase, e) });
    await second.resume(a);
    expect(readFileSync(join(a, 'sheet.xlsx'))).toEqual(bytes);
    await second.resume(a);
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('text');
  });
});

it('E12: another writer changing the destination after preparation preserves both versions', async () => {
  await scenario('external-drift', async ({ a, record }) => {
    const file = join(a, 'doc.md');
    const gate = new WriteGate(new VaultCoordinator(), {
      onPhase(e) {
        record(e.phase, e);
        if (e.phase === 'prepared') writeFileSync(file, 'external');
      },
    });
    await expect(
      gate.write(a, [
        { path: 'doc.md', base: digest(readFileSync(file)), bytes: Buffer.from('mine') },
      ]),
    ).rejects.toThrow('WRITE_DRIFT');
    expect(readFileSync(file, 'utf8')).toBe('external');
    await expect(gate.resume(a)).rejects.toThrow('WRITE_DRIFT');
    expect((await gate.pending(a))[0]?.expected).toBe(digest('mine'));
  });
});

it('E12: immediate same-path external edits are not watcher echoes', async () => {
  await scenario('echo', async ({ a }) => {
    const fs = new VaultFsService(() => a);
    const file = join(a, 'doc.md');
    await fs.writeTextFile('doc.md', 'app');
    expect(fs.isRecentAppWrite(file)).toBe(true);
    writeFileSync(file, 'external');
    expect(fs.isRecentAppWrite(file)).toBe(false);
  });
});

it('rejects an old save when the same vault has reopened while queued', async () => {
  await scenario('stale-session', async ({ a }) => {
    let generation = 1;
    const coordinator = new VaultCoordinator();
    const fs = new VaultFsService(
      () => a,
      undefined,
      undefined,
      coordinator,
      () => generation,
    );
    const before = readFileSync(join(a, 'doc.md'));
    let release!: () => void;
    const active = coordinator.run(
      a,
      'sync',
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const pending = fs.writeTextFile('doc.md', 'stale');
    generation += 2;
    release();
    await active;
    await expect(pending).rejects.toThrow('STALE_VAULT');
    expect(readFileSync(join(a, 'doc.md'))).toEqual(before);
  });
});
it('rejects stale editor bytes without blocking unrelated saves', async () => {
  await scenario('stale-editor', async ({ a }) => {
    const fs = new VaultFsService(() => a);
    const file = join(a, 'doc.md');
    const base = digest(readFileSync(file));
    writeFileSync(file, 'external');
    await expect(fs.writeTextFile('doc.md', 'mine', true, base)).rejects.toThrow('WRITE_DRIFT');
    expect(readFileSync(file, 'utf8')).toBe('external');
    await fs.writeTextFile('other.md', 'ok');
  });
});
it('preserves both files when a volume cannot create hardlinks', async () => {
  await scenario('no-links', async ({ a }) => {
    const { promises } = await import('node:fs');
    const { vi } = await import('vitest');
    const spy = vi
      .spyOn(promises, 'link')
      .mockRejectedValue(Object.assign(new Error('unsupported'), { code: 'ENOTSUP' }));
    try {
      const fs = new VaultFsService(() => a);
      await fs.writeTextFile('doc.md', 'replacement');
      expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('replacement');
    } finally {
      spy.mockRestore();
    }
  });
});

it('groups directory relocation, sidecars and link updates in one batch and records deleted paths', async () => {
  await scenario('rename-plan', async ({ a }) => {
    const { renameWithLinks, createNote } = await import('../../src/fs/page-ops');
    const { MetadataStore } = await import('../../src/document/metadata-store');
    const batches: string[][] = [];
    const fs = new VaultFsService(() => a, undefined, {
      registerWrites: (_, writes) => {
        batches.push(writes.map((e) => e.path));
      },
    });
    const metadata = new MetadataStore(a, fs.writes);
    await createNote(fs, 'folder', 'One', 'hello', metadata);
    await fs.writeTextFile('other.md', '[[folder/One]]');
    await fs.mkdir('folder/empty', true);
    batches.length = 0;
    await renameWithLinks(fs, 'folder', 'renamed');
    expect(batches).toHaveLength(1);
    expect(batches[0]).toEqual(
      expect.arrayContaining(['folder/One.md', 'renamed/One.md', 'other.md']),
    );
    expect(await metadata.read('renamed/One.md')).toBeTruthy();
    expect(await metadata.read('folder/One.md')).toBeNull();
    expect(await fs.exists('renamed/empty')).toBe(true);
    await fs.delete('renamed');
    expect(batches.at(-1)).toContain('renamed/One.md');
    expect(await metadata.read('renamed/One.md')).toBeNull();
  });
});

it('E12: late modification through a prior file handle survives retry', async () => {
  await scenario('backup-drift', async ({ a }) => {
    const queue = new VaultCoordinator();
    let backup = '';
    const gate = new WriteGate(queue, {
      onPhase(j) {
        if (j.phase === 'applying' && j.completed === 1) {
          backup = join(a, '.nexnote/sync-runtime', j.operationId + '-0.old');
          writeFileSync(backup, 'external');
        }
      },
    });
    await expect(
      gate.write(a, [
        {
          path: 'doc.md',
          base: digest(readFileSync(join(a, 'doc.md'))),
          bytes: Buffer.from('mine'),
        },
      ]),
    ).rejects.toThrow('BACKUP_DRIFT');
    await expect(gate.resume(a)).rejects.toThrow('BACKUP_DRIFT');
    expect(readFileSync(backup, 'utf8')).toBe('external');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('mine');
  });
});
