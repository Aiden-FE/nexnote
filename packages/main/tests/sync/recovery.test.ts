import { it, expect } from 'vitest';
import { join } from 'node:path';
import { writeFileSync, readFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario, digest } from './git-lab';

it.each(['merge', 'rebase'])(
  'E6: preserves exact original head, index and user conflict bytes before %s abort',
  async (mode) => {
    await scenario('preserve-' + mode, async ({ a, b, git, record }) => {
      for (const root of [a, b]) {
        writeFileSync(join(root, 'doc.md'), root === a ? 'local' : 'remote');
        git(root, 'commit', '-am', 'edit');
      }
      const local = git(a, 'rev-parse', 'HEAD');
      git(b, 'push');
      git(a, 'fetch');
      expect(() => git(a, mode, '@{u}')).toThrow();
      const bytes = Buffer.from([1, 255, 0, 2]);
      writeFileSync(join(a, 'doc.md'), bytes);
      const index = readFileSync(join(a, '.git/index'));
      const engine = new SyncEngine({ useSystemGit: true });
      engine.setRoot(a);
      const result = await engine.preserveLocalAndAbortRebaseOrMerge();
      expect(result).toMatchObject({
        preservedHead: local,
        replayed: 0,
        replayStatus: 'not-needed',
      });
      expect(git(a, 'rev-parse', result.recoveryRef)).toBe(local);
      expect(git(a, 'rev-parse', 'HEAD')).toBe(local);
      const dir = join(a, result.recoveryDir);
      const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
      expect(manifest.extraBlobs).toContain(git(a, 'rev-parse', '@{u}:doc.md'));
      expect(manifest.extraBlobs).not.toContain(git(a, 'rev-parse', 'HEAD:.gitignore'));
      for (const hash of manifest.extraBlobs)
        expect(git(a, 'hash-object', join(dir, 'blob-' + hash))).toBe(hash);
      expect(manifest.indexHash).toBe(digest(index));
      expect(readFileSync(join(dir, 'index'))).toEqual(index);
      const file = manifest.worktree.find((e: { path: string }) => e.path === 'doc.md');
      expect(readFileSync(join(dir, file.copy))).toEqual(bytes);
      expect(readFileSync(join(a, 'doc.md'), 'utf8')).toBe('local');
      expect(git(a, 'ls-files', '-u')).toBe('');
      git(a, 'bundle', 'verify', join(dir, 'history.bundle'));
      record('verified', {
        head: local,
        ref: result.recoveryRef,
        replayed: result.replayed,
        hash: file.sha256,
      });
    });
  },
  30000,
);

it('E4: refuses new application writes while a merge has unmerged stages', async () => {
  await scenario('conflict-freeze', async ({ a, b, git }) => {
    const { VaultCoordinator } = await import('../../src/sync/coordinator');
    const { VaultFsService } = await import('../../src/fs/fs-service');
    const queue = new VaultCoordinator();
    const engine = new SyncEngine({ coordinator: queue, useSystemGit: true });
    engine.setRoot(a);
    const fs = new VaultFsService(() => a, undefined, engine, queue);
    for (const root of [a, b]) {
      writeFileSync(join(root, 'doc.md'), root === a ? 'local' : 'remote');
      git(root, 'commit', '-am', 'edit');
    }
    git(b, 'push');
    git(a, 'fetch');
    expect(() => git(a, 'merge', '@{u}')).toThrow();
    const before = readFileSync(join(a, 'doc.md'));
    const stages = git(a, 'ls-files', '-u');
    await expect(fs.writeTextFile('doc.md', 'stale')).rejects.toThrow('OPERATION_IN_PROGRESS');
    expect(readFileSync(join(a, 'doc.md'))).toEqual(before);
    expect(git(a, 'ls-files', '-u')).toBe(stages);
  });
});

it.each(['untouched', 'edited', 'missing-proof', 'extra-stage'])(
  'E5: verifies the exact Git-generated conflict and backs up template stages: %s',
  async (mode) => {
    await scenario('templates-' + mode, async ({ a, b, git, record }) => {
      git(a, 'rm', '.gitignore');
      git(a, 'commit', '-m', 'remove');
      git(a, 'push');
      git(b, 'pull', '--ff-only');
      const template = SyncEngine.GITIGNORE_LINES.join('\n') + '\n';
      for (const root of [a, b]) {
        writeFileSync(
          join(root, '.gitignore'),
          root === a ? template : SyncEngine.LEGACY_ADR0016_FULL_IGNORE_LINES.join('\n') + '\n',
        );
        git(root, 'add', '.gitignore');
        git(root, 'commit', '-m', 'template');
      }
      git(b, 'push');
      git(a, 'fetch');
      expect(() => git(a, 'rebase', '@{u}')).toThrow();
      if (mode === 'extra-stage') {
        writeFileSync(join(a, 'secret.md'), 'not part of rebase');
        git(a, 'add', 'secret.md');
      }
      if (mode === 'edited') writeFileSync(join(a, '.gitignore'), 'user edits\n');
      if (mode === 'missing-proof') git(a, 'update-ref', '-d', 'AUTO_MERGE');
      const original = readFileSync(join(a, '.gitignore'));
      const stages = git(a, 'ls-files', '-u');
      const service = new SyncEngine({ useSystemGit: true });
      service.setRoot(a);
      if (mode !== 'untouched') {
        await expect(service.resolveConflictAndContinue()).rejects.toMatchObject({
          code: 'CONFLICT_NOT_SELF_RESOLVABLE',
        });
        expect(readFileSync(join(a, '.gitignore'))).toEqual(original);
        expect(git(a, 'ls-files', '-u')).toEqual(stages);
      } else {
        await service.resolveConflictAndContinue();
        expect(git(a, 'ls-files', '-u')).toBe('');
        expect(readFileSync(join(a, '.gitignore'), 'utf8')).toBe(template);
        const recovery = join(a, '.nexnote/sync-runtime/recovery');
        const { readdirSync } = await import('node:fs');
        const dir = join(recovery, readdirSync(recovery)[0]!);
        expect(readFileSync(join(dir, 'conflict'))).toEqual(original);
        expect(readFileSync(join(dir, 'stage-3'), 'utf8')).toBe(template);
      }
      record('checked', { hash: digest(original) });
    });
  },
  30000,
);
it('rejects doctor approval after a stage-only edit or reopening the same path', async () => {
  await scenario('doctor-index', async ({ a, b, git }) => {
    const service = new SyncEngine({ useSystemGit: true });
    service.setRoot(a);
    const stage = (value: string) => {
      writeFileSync(join(a, 'doc.md'), value);
      git(a, 'add', 'doc.md');
      writeFileSync(join(a, 'doc.md'), 'same worktree');
    };
    stage('one');
    const prior = await service.doctorFingerprint(a);
    stage('two');
    const next = await service.doctorFingerprint(a);
    expect(next.porcelain).toBe(prior.porcelain);
    expect(next.targetDigest).not.toBe(prior.targetDigest);
    service.setRoot(b);
    service.setRoot(a);
    expect((await service.doctorFingerprint(a)).targetDigest).not.toBe(next.targetDigest);
  });
});

it('E4: no derived plan or write during a stopped interactive rebase with clean index', async () => {
  await scenario('paused-edit', async ({ a, snapshot }) => {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(join(a, '.git/rebase-merge'));
    writeFileSync(join(a, '.git/rebase-merge/head-name'), 'refs/heads/main');
    const before = snapshot('paused');
    const engine = new SyncEngine({ useSystemGit: true });
    engine.setRoot(a);
    let calls = 0;
    engine.setDerivation(async () => {
      calls++;
      return [];
    });
    await expect(engine.refreshDerived(a)).rejects.toThrow('DERIVED_WRITE_BLOCKED');
    expect(calls).toBe(0);
    expect(snapshot('still-paused')).toEqual(before);
  });
});
