import { expect, it, vi } from 'vitest';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { join, dirname } from 'node:path';
import {
  promises as fs,
  realpathSync,
  readFileSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario, digest } from './git-lab';

it('parallel status reads leave the index unchanged even when its stat cache is stale', async () => {
  await scenario('status-index', async ({ a, record }) => {
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    const index = join(a, '.git/index');
    utimesSync(join(a, 'doc.md'), 1, 1);
    const before = digest(readFileSync(index));
    const statuses = await Promise.all([engine.status(), engine.statusFor(a)]);
    const after = digest(readFileSync(index));
    record('observed', { before, after });
    expect(statuses.map((s) => s.changed)).toEqual([0, 0]);
    expect(after).toBe(before);
  });
});

it('an external index lock defers automatic sync without creating an integration incident', async () => {
  await scenario('external-index-lock', async ({ a, snapshot, record, git }) => {
    const diagnostics = new SyncDiagnostics(join(dirname(a), 'profile'));
    const engine = new SyncEngine({ useSystemGit: true, diagnostics });
    engine.setRoot(a);
    engine.setDerivation(async () => []);
    const before = snapshot('before');
    writeFileSync(join(a, 'doc.md'), 'local change\n');
    git(a, 'commit', '-am', 'ahead');
    const ahead = snapshot('ahead');
    const lock = join(realpathSync.native(a), '.git/index.lock');
    writeFileSync(lock, 'external');
    try {
      await expect(engine.refreshDerived(a)).rejects.toMatchObject({ code: 'LOCK_BLOCKED' });
      expect(diagnostics.open(a)).toEqual([]);
      engine.configureAutoSync(300);
      engine.scheduler.trigger('timer');
      await vi.waitFor(
        () => expect(['blocked', 'backoff']).toContain(engine.scheduler.state.phase),
        { timeout: 10000 },
      );
      record('wait', { phase: engine.scheduler.state.phase, code: engine.scheduler.state.code });
      expect(engine.scheduler.state).toMatchObject({ phase: 'backoff', code: 'LOCK_BLOCKED' });
      expect(readFileSync(lock, 'utf8')).toBe('external');
      unlinkSync(lock);
      await vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('scheduled'), {
        timeout: 10000,
      });
      expect(diagnostics.open(a)).toEqual([]);
      expect(snapshot('after').doc).toEqual(ahead.doc);
      expect(git(a, 'rev-parse', 'origin/main')).toBe(ahead.head);
      expect(before.head).not.toBe(ahead.head);
    } finally {
      engine.stopAutoSync();
    }
  });
}, 30000);

it('a debounced save cannot advance HEAD under another process index lock', async () => {
  await scenario('debounce-lock', async ({ a, git, snapshot }) => {
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    const before = snapshot('baseline');
    const bytes = Buffer.from('pending edit');
    writeFileSync(join(a, 'doc.md'), bytes);
    engine.registerWrites(a, [{ path: 'doc.md', sha256: digest(bytes) }]);
    const lock = join(realpathSync.native(a), '.git/index.lock');
    writeFileSync(lock, 'held');
    const error = await engine.commitAuto().catch((e) => e);
    expect(git(a, 'rev-parse', 'HEAD')).toBe(before.head);
    expect(error).toMatchObject({ code: 'LOCK_BLOCKED' });
    expect(readFileSync(lock, 'utf8')).toBe('held');
    unlinkSync(lock);
    await engine.commitAuto();
    expect(git(a, 'show', 'HEAD:doc.md')).toBe('pending edit');
  });
});

it('verifies and aligns the journal after a late index lock, never publishing twice', async () => {
  await scenario('late-index-lock', async ({ a, git }) => {
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    const bytes = Buffer.from('late lock');
    writeFileSync(join(a, 'doc.md'), bytes);
    engine.registerWrites(a, [{ path: 'doc.md', sha256: digest(bytes) }]);
    const lock = join(realpathSync.native(a), '.git/index.lock');
    const open = fs.open;
    const override = vi.spyOn(fs, 'open').mockImplementation(async (file, ...args) => {
      if (file === lock) writeFileSync(lock, 'held', { flag: 'wx' });
      return open(file, ...args);
    });
    try {
      await expect(engine.commitAuto()).rejects.toMatchObject({ code: 'LOCK_BLOCKED' });
    } finally {
      override.mockRestore();
    }
    const head = git(a, 'rev-parse', 'HEAD');
    expect(git(a, 'show', 'HEAD:doc.md')).toBe('late lock');
    expect(readFileSync(lock, 'utf8')).toBe('held');
    unlinkSync(lock);
    await engine.sync({ strategy: 'rebase' });
    expect(git(a, 'rev-parse', 'HEAD')).toBe(head);
    expect(git(a, 'rev-parse', 'origin/main')).toBe(head);
    expect(git(a, 'status', '--porcelain')).toBe('');
  });
}, 30000);

it('an auto-sync queued before a late index lock retries the journal without a second request', async () => {
  await scenario('queued-late-lock', async ({ a, git, snapshot, record }) => {
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    engine.configureAutoSync(300);
    const before = snapshot('baseline');
    const bytes = Buffer.from('queued edit');
    writeFileSync(join(a, 'doc.md'), bytes);
    engine.registerWrites(a, [{ path: 'doc.md', sha256: digest(bytes) }]);
    const lock = join(realpathSync.native(a), '.git/index.lock');
    const open = fs.open;
    let injected = false;
    const override = vi.spyOn(fs, 'open').mockImplementation(async (file, ...args) => {
      if (file === lock && !injected) {
        injected = true;
        engine.scheduler.trigger('timer');
        writeFileSync(lock, 'external', { flag: 'wx' });
      }
      return open(file, ...args);
    });
    try {
      await expect(engine.commitAuto()).rejects.toMatchObject({ code: 'LOCK_BLOCKED' });
      await vi.waitFor(
        () => expect(['blocked', 'backoff']).toContain(engine.scheduler.state.phase),
        { timeout: 10000 },
      );
      record('wait', { phase: engine.scheduler.state.phase, code: engine.scheduler.state.code });
      expect(engine.scheduler.state).toMatchObject({ phase: 'backoff', code: 'LOCK_BLOCKED' });
      expect(readFileSync(lock, 'utf8')).toBe('external');
      expect(git(a, 'rev-parse', 'origin/main')).toBe(before.head);
      unlinkSync(lock);
      await vi.waitFor(() => expect(engine.scheduler.state.phase).toBe('scheduled'), {
        timeout: 15000,
      });
      const after = snapshot('published');
      expect(after.remote).toBe(after.head);
      expect(after.status).toBe('');
      expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('1');
      expect(git(a, 'show', 'origin/main:doc.md')).toBe('queued edit');
    } finally {
      override.mockRestore();
      engine.stopAutoSync();
    }
  });
}, 35000);
