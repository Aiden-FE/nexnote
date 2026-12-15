import { beginInstall } from '../../src/sync/file-visibility';
import { BinaryService } from '../../src/binary/binary-service';
import { MetadataStore } from '../../src/document/metadata-store';
import { metadataPathFor } from '../../src/document/document-domain';
import { it, expect, vi } from 'vitest';
import { promises as fs, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { VaultFsService } from '../../src/fs/fs-service';
import { scenario } from './git-lab';

it('does not expose the temporary name gap to a text reader or stat', async () => {
  await scenario('visibility', async ({ a }) => {
    const files = new VaultFsService(() => a);
    const target = join(realpathSync.native(a), 'doc.md');
    const rename = fs.rename;
    let resume!: () => void;
    const release = new Promise<void>((r) => {
      resume = r;
    });
    let entered!: () => void;
    const halfway = new Promise<void>((r) => {
      entered = r;
    });
    const hook = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      await rename(from, to);
      if (from === target && String(to).endsWith('.old')) {
        entered();
        await release;
      }
    });
    const writing = files.writeTextFile('doc.md', 'next');
    try {
      await Promise.race([
        halfway,
        writing.then(() => {
          throw Error('missing install barrier');
        }),
      ]);
      const seen = Promise.allSettled([files.readTextFile('doc.md'), files.exists('doc.md')]);
      await new Promise((resolve) => setTimeout(resolve, 80));
      resume();
      await writing;
      expect(await seen).toEqual([
        { status: 'fulfilled', value: 'next' },
        { status: 'fulfilled', value: true },
      ]);
      expect(await files.exists('missing.md')).toBe(false);
    } finally {
      resume();
      hook.mockRestore();
    }
  });
});

it('binary and sidecar reads wait for the replacement instead of reporting deletion', async () => {
  await scenario('sidecar-visible', async ({ a }) => {
    const file = join(a, 'test.xlsx');
    const meta = metadataPathFor(a, 'doc.md');
    await fs.mkdir(join(a, '.nexnote', 'metadata'), { recursive: true });
    const binary = new BinaryService(new VaultFsService(() => a), () => a);
    const store = new MetadataStore(a);
    const done = [beginInstall(meta), beginInstall(file)];
    const seen = Promise.allSettled([
      store.read('doc.md'),
      binary['readBytes']('test.xlsx', 'xlsx', true),
    ]);
    try {
      await new Promise((r) => setTimeout(r, 80));
      await fs.writeFile(meta, JSON.stringify({ format: 'markdown' }));
      await fs.writeFile(file, 'abc');
    } finally {
      done.forEach((finish) => finish());
    }
    expect(await seen).toEqual([
      { status: 'fulfilled', value: { format: 'markdown' } },
      { status: 'fulfilled', value: Buffer.from('abc') },
    ]);
  });
});
