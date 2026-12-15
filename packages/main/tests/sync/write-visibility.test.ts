import { it, expect, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { VaultFsService } from '../../src/fs/fs-service';
import { scenario } from './git-lab';

it('does not expose the temporary name gap to a text reader or stat', async () => {
  await scenario('visibility', async ({ a }) => {
    const files = new VaultFsService(() => a);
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
      if (from === join(a, 'doc.md') && String(to).endsWith('.old')) {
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
