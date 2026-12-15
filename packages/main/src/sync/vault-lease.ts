import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { join } from 'node:path';

const processStartedAt = Math.round(Date.now() - process.uptime() * 1000);

interface Owner {
  ownerToken: string;
  pid: number;
  processStartedAt: number;
  heartbeat: number;
  state: 'held' | 'released';
}

export class LeaseError extends Error {
  readonly code: string;
  readonly owner?: Owner;
  constructor(code: string, owner?: Owner) {
    super(code);
    this.code = code;
    this.owner = owner;
  }
}

function inspect(path: string) {
  try {
    return lstatSync(path, { bigint: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
}

export function runtimeDirectory(root: string) {
  let dir = root;
  for (const part of ['.nexnote', 'sync-runtime']) {
    dir = join(dir, part);
    try {
      mkdirSync(dir, { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    if (!inspect(dir)?.isDirectory()) throw new LeaseError('UNSAFE_RUNTIME_PATH');
  }
  return dir;
}

function ownerAt(file: string): Owner | undefined {
  if (!inspect(file)) return;
  const owner = JSON.parse(readFileSync(file, 'utf8')) as Owner;
  if (
    !owner?.ownerToken ||
    !Number.isInteger(owner.pid) ||
    !Number.isFinite(owner.processStartedAt) ||
    !Number.isFinite(owner.heartbeat) ||
    !['held', 'released'].includes(owner.state)
  )
    throw new LeaseError('INVALID_LEASE');
  return owner;
}

// SQLite's rollback-journal VFS acquires native byte-range locks (LockFileEx
// on Windows, fcntl on Unix). Keep the connection open throughout the operation.
// Do not unlink or replace the lock file, even if a former PID looks stale.
export function acquireLease(
  root: string,
  options: {
    beforeSave?: (identity: Pick<Owner, 'ownerToken' | 'pid' | 'processStartedAt'>) => void;
    abandonedSave?: (previous: Readonly<Owner>) => boolean;
    expectedOwner?: string;
    recovery?: boolean;
    heartbeatMs?: number;
  } = {},
) {
  const dir = runtimeDirectory(root);
  const file = join(dir, 'lease.json');
  const lock = join(dir, 'lease.sqlite');
  for (const path of [lock, file, lock + '-journal', lock + '-wal', lock + '-shm']) {
    const entry = inspect(path);
    if (entry && (!entry.isFile() || entry.nlink !== 1n))
      throw new LeaseError('UNSAFE_RUNTIME_PATH');
  }
  const db = new Database(lock, { timeout: 0 });
  try {
    db.exec('BEGIN EXCLUSIVE');
    // Older repositories may not yet ignore .nexnote. Keep the lease
    // invisible even before migration, without editing the user's rules.
    const ignore = join(dir, '.gitignore');
    if (!inspect(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' });
    else if (!inspect(ignore)?.isFile() || readFileSync(ignore, 'utf8').trim() !== '*')
      throw new LeaseError('UNSAFE_RUNTIME_PATH');
    const identity = statSync(lock, { bigint: true });
    const previous = ownerAt(file);
    if (
      options.expectedOwner &&
      previous?.state === 'held' &&
      previous.ownerToken !== options.expectedOwner
    )
      throw new LeaseError('INTERRUPTED_OPERATION', previous);
    if (previous?.state === 'held' && !options.recovery) {
      // The OS lock is already held. Only reclaim a matching, unjournaled
      // save after positive evidence of process death. A reused PID, EPERM
      // or a missing profile is never evidence that it is safe to continue.
      let gone = false;
      if (previous.pid > 0 && options.abandonedSave?.(previous)) {
        try {
          process.kill(previous.pid, 0);
        } catch (error) {
          gone = (error as NodeJS.ErrnoException).code === 'ESRCH';
        }
      }
      if (!gone) throw new LeaseError('INTERRUPTED_OPERATION', previous);
    }
    const ownerToken = randomUUID();
    function publish(state: Owner['state']) {
      const tmp = file + '.' + randomUUID();
      writeFileSync(
        tmp,
        JSON.stringify({
          ownerToken,
          pid: process.pid,
          processStartedAt,
          heartbeat: Date.now(),
          state,
        }),
        { flag: 'wx', mode: 0o600, flush: true },
      );
      renameSync(tmp, file);
    }
    options.beforeSave?.({ ownerToken, pid: process.pid, processStartedAt });
    publish('held');
    let failed = false;
    function assertHeld() {
      const current = inspect(lock);
      if (
        failed ||
        !db.inTransaction ||
        !current ||
        current.dev !== identity.dev ||
        current.ino !== identity.ino ||
        ownerAt(file)?.ownerToken !== ownerToken
      )
        throw new LeaseError('LEASE_LOST');
    }
    const timer = setInterval(() => {
      try {
        assertHeld();
        publish('held');
      } catch {
        failed = true;
        clearInterval(timer);
      }
    }, options.heartbeatMs ?? 5000);
    timer.unref();
    return {
      ownerToken,
      previous,
      assertHeld,
      release(verified = true, afterRelease?: () => void) {
        clearInterval(timer);
        try {
          assertHeld();
          if (verified) {
            publish('released');
            afterRelease?.();
          }
        } finally {
          db.close();
        }
      },
    };
  } catch (error) {
    db.close();
    if ((error as { code?: string }).code === 'SQLITE_BUSY')
      throw new LeaseError('LOCK_BLOCKED', ownerAt(file));
    throw error;
  }
}
