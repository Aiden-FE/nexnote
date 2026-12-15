import { fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { scenario } from './git-lab';
import { acquireLease } from '../../src/sync/vault-lease';

it('E8: a stale heartbeat cannot evict a live writer, owner death releases the OS lock', async () => {
  await scenario('lease-crash', async ({ a, record, snapshot }) => {
    const file = join(a, '.nexnote/sync-runtime/lease.json');
    const before = snapshot('before');
    const child = fork(join(import.meta.dirname, 'lease-holder.mjs'), [a], {
      execArgv: ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'],
    });
    const exited = once(child, 'exit');
    try {
      const [token] = await Promise.race([
        once(child, 'message'),
        exited.then(() => {
          throw Error('writer failed');
        }),
      ]);
      const old = JSON.parse(readFileSync(file, 'utf8'));
      expect(old).toMatchObject({ ownerToken: token, pid: child.pid, state: 'held' });
      record('held', old);
      writeFileSync(file, JSON.stringify({ ...old, heartbeat: 0 }));
      expect(() => acquireLease(a)).toThrow('LOCK_BLOCKED');
      record('lock-blocked');
      expect(JSON.parse(readFileSync(file, 'utf8')).ownerToken).toBe(token);
    } finally {
      child.kill('SIGKILL');
      await exited;
    }
    expect(() => acquireLease(a)).toThrow('INTERRUPTED_OPERATION');
    const lease = acquireLease(a, { recovery: true });
    try {
      const owner = JSON.parse(readFileSync(file, 'utf8'));
      record('recovered', owner);
      expect(owner.pid).toBe(process.pid);
      expect(lease.previous?.ownerToken).not.toBe(owner.ownerToken);
      expect(lease.previous?.pid).toBe(child.pid);
    } finally {
      lease.release();
    }
    expect(snapshot('after')).toEqual(before);
  });
});
