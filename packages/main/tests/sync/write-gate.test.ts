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
