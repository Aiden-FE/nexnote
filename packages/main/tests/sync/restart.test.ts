import { expect, it } from 'vitest';
import { join, dirname } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { scenario, digest } from './git-lab';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { VaultFsService } from '../../src/fs/fs-service';
import { WriteGate } from '../../src/sync/write-gate';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultSession } from '../../src/vault/vault-session';

function desktop(root: string) {
  const coordinator = new VaultCoordinator({ stateDir: join(dirname(root), 'profile') });
  const git = new SyncEngine({ coordinator, useSystemGit: true, minCommitIntervalMs: 0 });
  const fs = new VaultFsService(() => root, undefined, git, coordinator);
  const session = new VaultSession({
    coordinator,
    appStore: { setLastVault() {}, touchRecent() {} } as never,
    windows: { sendToMainWindow() {} } as never,
    resumeWrites: (vault) => fs.writes.resume(vault),
    onChanged: (v) => git.setRoot(v?.root ?? null),
  });
  return { coordinator, git, fs, session };
}

it('E8: restarts after save before commit and syncs only the durable batch', async () => {
  await scenario('pending-restart', async ({ a, git, snapshot }) => {
    const first = desktop(a);
    await first.session.open(a);
    await first.fs.writeTextFile('doc.md', 'saved');
    const second = desktop(a);
    await second.session.open(a);
    await second.git.sync({ strategy: 'rebase' });
    expect(git(a, 'show', '@{u}:doc.md')).toBe('saved');
    const after = snapshot('synced');
    const third = desktop(a);
    await third.session.open(a);
    expect(third.git.hasPendingAutoCommit()).toBe(false);
    await third.git.sync({ strategy: 'rebase' });
    expect(snapshot('again')).toEqual(after);
  });
});

it('E8: rejects a substituted journal even when its payload is authentic', async () => {
  await scenario('journal-tamper', async ({ a }) => {
    const { coordinator } = desktop(a);
    const gate = new WriteGate(coordinator, {
      onPhase(j) {
        if (j.phase === 'prepared') throw Error('crash');
      },
    });
    await expect(
      gate.write(a, [{ path: 'a.md', base: null, bytes: Buffer.from('new') }]),
    ).rejects.toThrow('crash');
    const file = join(a, '.nexnote/sync-runtime/write.json');
    const journal = JSON.parse(readFileSync(file, 'utf8'));
    journal.entries[0].path = 'doc.md';
    journal.entries[0].base = digest(readFileSync(join(a, 'doc.md')));
    writeFileSync(file, JSON.stringify(journal));
    await expect(desktop(a).session.open(a)).rejects.toThrow('UNTRUSTED_JOURNAL');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toContain('seed');
  });
});

it('E8: reopens after real owner exit between two installations and commits exactly once', async () => {
  await scenario('mid-write-exit', async ({ a, git, record }) => {
    const { spawnSync } = await import('node:child_process');
    const before = git(a, 'rev-parse', 'HEAD');
    const child = spawnSync(process.execPath, [join(import.meta.dirname, 'write-crash.mjs'), a], {
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
    });
    expect(child.status, child.stderr).toBe(73);
    const file = join(a, '.nexnote/sync-runtime/write.json');
    const journal = JSON.parse(readFileSync(file, 'utf8'));
    expect(journal.completed).toBe(1);
    record('owner-exit', { pid: child.pid, phase: journal.phase, completed: journal.completed });
    const next = desktop(a);
    await next.session.open(a);
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('recovered');
    expect(readFileSync(join(a, 'file.xlsx'))).toEqual(Buffer.from([255, 1, 0]));
    await next.git.sync({ strategy: 'rebase' });
    expect(git(a, 'rev-list', '--count', before + '..@{u}')).toBe('1');
    expect(git(a, 'status', '--porcelain')).toBe('');
  });
}, 30000);

it('E8: resumes the profile plan when the process exits just before journal publication', async () => {
  await scenario('pre-journal', async ({ a }) => {
    const { spawnSync } = await import('node:child_process');
    const child = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'write-crash.mjs'), a, 'prepare'],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
    );
    expect(child.status, child.stderr).toBe(74);
    const next = desktop(a);
    await next.session.open(a);
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('recovered');
  });
}, 30000);
it('E8: restarts after journal cleanup but before releasing OS ownership', async () => {
  await scenario('post-journal', async ({ a }) => {
    const { spawnSync } = await import('node:child_process');
    const child = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'write-crash.mjs'), a, 'finish'],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
    );
    expect(child.status, child.stderr).toBe(75);
    const next = desktop(a);
    await next.session.open(a);
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('recovered');
  });
}, 30000);
it('a successful OS recycle never leaves a phantom pending path', async () => {
  await scenario('trash', async ({ a, git }) => {
    const { unlink } = await import('node:fs/promises');
    const app = desktop(a);
    await app.session.open(a);
    await app.fs.delete('doc.md', unlink);
    await app.git.sync({ strategy: 'rebase' });
    expect(git(a, 'ls-tree', '--name-only', 'HEAD')).not.toContain('doc.md');
  });
});

it('E12: restore refuses to overwrite a local edit made after preview', async () => {
  await scenario('restore-drift', async ({ a, git }) => {
    const app = desktop(a);
    await app.session.open(a);
    const target = git(a, 'rev-parse', 'HEAD');
    await app.fs.writeTextFile('doc.md', 'second');
    await app.git.commitAuto();
    await app.git.previewRestore('doc.md', target);
    writeFileSync(join(a, 'doc.md'), 'external');
    await expect(app.git.restoreFile('doc.md', target)).rejects.toThrow('WRITE_DRIFT');
    expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('external');
  });
});

it('does not replay a live write when exit overlaps journal installation', async () => {
  await scenario('live-save-exit', async ({ a, record }) => {
    const { coordinator, session } = desktop(a);
    await session.open(a);
    let exiting: Promise<void> | undefined;
    let installs = 0;
    const gate = new WriteGate(coordinator, {
      onPhase(j) {
        if (j.phase === 'prepared') {
          record('prepared');
          exiting = session.prepareExit();
          void exiting.catch(() => undefined);
        }
      },
      onInstalled() {
        installs++;
      },
    });
    await gate.write(a, [{ path: 'save.md', base: null, bytes: Buffer.from('safe') }]);
    expect(exiting).toBeDefined();
    await exiting;
    expect(installs).toBe(1);
    expect(coordinator.ledger.read(a).plan).toBeUndefined();
    expect(readFileSync(join(a, 'save.md'), 'utf8')).toBe('safe');
  });
});

it('can reopen after owner death before a save intent, with a matching profile only', async () => {
  await scenario('save-gap', async ({ a, snapshot }) => {
    await desktop(a).session.open(a);
    const { spawnSync } = await import('node:child_process');
    const before = snapshot('before');
    const child = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'write-crash.mjs'), a, 'save-gap'],
      { encoding: 'utf8', timeout: 15000, windowsHide: true },
    );
    expect(child.status, child.stderr).toBe(85);
    const other = new VaultCoordinator({ stateDir: join(dirname(a), 'unrelated') });
    await expect(other.run(a, 'initialize', async () => {})).rejects.toThrow(
      'INTERRUPTED_OPERATION',
    );
    const { session } = desktop(a);
    await session.open(a);
    expect(snapshot('after')).toEqual(before);
  });
}, 20000);
