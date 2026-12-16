import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { it, expect } from 'vitest';
import { VaultSession } from '../../src/vault/vault-session';
import { AppStore } from '../../src/vault/app-store';
import { VaultWatchService } from '../../src/fs/watch-service';
import { scenario } from './git-lab';

it('E7: an old watcher cannot emit a late metadata result even after returning to A', async () => {
  await scenario('watcher', async ({ a, b, record }) => {
    let root = a;
    let reading!: () => void, release!: () => void;
    const entered = new Promise<void>((r) => {
      reading = r;
    });
    const held = new Promise<void>((r) => {
      release = r;
    });
    const events: string[] = [];
    const watch = new VaultWatchService({
      getRoot: () => root,
      emit: (e) => events.push(e.path),
      getFormat: async () => {
        reading();
        await held;
        return 'markdown';
      },
    });
    try {
      await watch.sync();
      await writeFile(join(a, 'new.md'), 'new');
      await entered;
      root = b;
      await watch.sync();
      root = a;
      await watch.sync();
      release();
      await new Promise((resolve) => setImmediate(resolve));
      record('returned', { events });
      expect(events).toEqual([]);
    } finally {
      release();
      await watch.stop();
    }
  });
});

it('E7: a failed editor save blocks both switching and exit, leaving the original session active', async () => {
  await scenario('save-before-switch', async ({ a, b, record }) => {
    let safe = false;
    const session = new VaultSession({
      windows: { sendToMainWindow() {} } as never,
      appStore: new AppStore(join(a, '..', 'store.json')),
      flushEditors: async () => {
        if (!safe) throw Error('unsaved');
      },
    });
    await session.open(a);
    await expect(session.open(b)).rejects.toThrow('unsaved');
    await expect(session.prepareExit()).rejects.toThrow('unsaved');
    expect(session.getCurrent()?.root).toBe(realpathSync.native(a));
    record('blocked', { generation: session.generation, device: 'a' });
    safe = true;
    await session.open(b);
    expect(session.getCurrent()?.root).toBe(realpathSync.native(b));
    record('switched', { generation: session.generation, device: 'b' });
    expect(session.generation).toBe(2);
  });
});
