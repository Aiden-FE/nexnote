import { spawnSync, fork } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { expect, it } from 'vitest';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { acquireLease } from '../../src/sync/vault-lease';
import { VaultFsService } from '../../src/fs/fs-service';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario, digest } from './git-lab';
const rounds = Number(process.env.NEXNOTE_CONFLICT_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100) throw Error('invalid rounds');
it.each(['fetch', 'ff-after', 'push', 'write', 'lease'])(
  'E8: exit and reclaim during %s',
  async (point) => {
    await scenario('terminate-' + point, async ({ a, b, git, snapshot, record }) => {
      for (let i = 0; i < rounds; i++) {
        const data = 'round ' + i + '\n';
        if (point === 'fetch' || point === 'ff-after') {
          writeFileSync(join(b, 'doc.md'), data);
          git(b, 'commit', '-am', 'peer');
          git(b, 'push');
        } else if (point === 'push') {
          writeFileSync(join(a, 'doc.md'), data);
          git(a, 'commit', '-am', 'publish');
        } else if (point === 'write') {
          writeFileSync(join(a, 'doc.md'), data);
          if (i) git(a, 'rm', 'file.xlsx');
          git(a, 'commit', '-am', 'reset fixture');
        }
        const before = snapshot('before');
        if (point === 'lease') {
          const holder = fork(join(import.meta.dirname, 'lease-holder.mjs'), [a], {
            execArgv: ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'],
          });
          const exited = once(holder, 'exit');
          try {
            await Promise.race([
              once(holder, 'message'),
              exited.then(() => {
                throw Error('missing lease');
              }),
            ]);
            expect(() => acquireLease(a)).toThrow('LOCK_BLOCKED');
          } finally {
            holder.kill('SIGKILL');
            await exited;
          }
          expect(() => acquireLease(a)).toThrow('INTERRUPTED_OPERATION');
          const lease = acquireLease(a, { recovery: true });
          try {
            expect(lease.previous?.pid).toBe(holder.pid);
          } finally {
            lease.release(true);
          }
          expect(snapshot('after')).toEqual(before);
          record('verified', { i, point, pid: holder.pid, head: before.head });
          continue;
        }
        const child = spawnSync(
          process.execPath,
          [join(import.meta.dirname, 'write-crash.mjs'), a, ...(point === 'write' ? [] : [point])],
          { windowsHide: true, timeout: 30000, encoding: 'utf8' },
        );
        expect(child.status, child.stderr).toBe(
          point === 'write' ? 73 : point === 'push' ? 76 : point === 'fetch' ? 78 : 79,
        );
        record('terminated', { i, pid: child.pid, point, code: child.status });
        const coordinator = new VaultCoordinator({ stateDir: join(dirname(a), 'profile') });
        const app = new SyncEngine({ useSystemGit: true, coordinator });
        await app.resumeCommit(a);
        await app.resumeMigration(a);
        await app.resumeTransfer(a);
        await new VaultFsService(() => a, undefined, app, coordinator).writes.resume(a);
        await app.resumePush(a);
        app.setRoot(a);
        await app.sync({ strategy: 'merge' });
        const after = snapshot('recovered');
        expect(after.doc).toBe(digest(point === 'write' ? 'recovered' : data));
        expect(after.head).toBe(after.remote);
        expect(after.status).toBe('');
        expect(after.markers).toEqual([]);
        if (point === 'write') {
          expect(readFileSync(join(a, 'file.xlsx'))).toEqual(Buffer.from([255, 1, 0]));
          expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('1');
        }
        if (point === 'push') expect(after.head).toBe(before.head);
        expect(app.hasPendingAutoCommit()).toBe(false);
        record('verified', { i, point, head: after.head, doc: after.doc });
      }
    });
  },
  rounds * 60000,
);
