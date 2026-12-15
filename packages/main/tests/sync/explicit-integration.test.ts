import { it, expect } from 'vitest';
import { writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { scenario } from './git-lab';
import { SyncEngine } from '../../src/git/sync-engine';
import { GitSyncDoctor } from '../../src/git/git-sync-doctor';
import { SyncDiagnostics } from '../../src/sync/diagnostics';

it.each(['merge', 'rebase'] as const)(
  'E11: %s needs a fresh explicit decision, preserves both edits, and resolves only after verification',
  async (mode) => {
    await scenario('explicit-' + mode, async ({ a, b, git, snapshot }) => {
      const diagnostics = new SyncDiagnostics(join(dirname(a), 'profile'));
      const engine = new SyncEngine({ useSystemGit: true, diagnostics });
      engine.setRoot(a);
      engine.configureAutoSync(0);
      const doctor = new GitSyncDoctor({ git: engine, getRoot: () => a });
      for (const device of [a, b]) {
        writeFileSync(join(device, 'doc.md'), device === a ? 'mine\n' : 'peer\n');
        git(device, 'commit', '-am', 'edit');
      }
      git(b, 'push');
      const before = snapshot('before');
      await expect(engine.sync({ strategy: mode })).rejects.toMatchObject({ code: 'DIVERGED' });
      const blocked = snapshot('diverged');
      expect(blocked.head).toEqual(before.head);
      expect(blocked.unmerged).toBe('');
      expect(blocked.upstream).not.toEqual(before.upstream);
      expect(diagnostics.open(a).map((i) => i.code)).toEqual(['DIVERGED']);
      const action = mode === 'merge' ? 'integrate-merge' : 'integrate-rebase';
      const prepared = await doctor.prepare(action);
      expect(snapshot('prepared')).toEqual(blocked);
      await expect(doctor.execute(prepared.ticket)).rejects.toMatchObject({
        code: 'REMOTE_MERGE_CONFLICT',
      });
      const conflict = snapshot('conflict');
      expect(conflict.unmerged).toContain('doc.md');
      expect(readFileSync(join(a, 'doc.md'), 'utf8')).toMatch(/mine/);
      expect(readFileSync(join(a, 'doc.md'), 'utf8')).toMatch(/peer/);
      expect(diagnostics.open(a).map((i) => i.code)).toContain('REMOTE_MERGE_CONFLICT');
      const abort = await doctor.prepare('preserve-local-and-abort');
      await doctor.execute(abort.ticket);
      const restored = snapshot('aborted');
      expect(restored.head).toBe(before.head);
      expect(restored.unmerged).toBe('');
      expect(diagnostics.open(a).map((i) => i.code)).toEqual(['DIVERGED']);
      git(a, 'merge', '--no-commit', '-X', 'ours', '@{u}');
      writeFileSync(join(a, 'doc.md'), 'mine\npeer\n');
      git(a, 'add', 'doc.md');
      git(a, 'commit', '-m', 'manual resolution');
      await engine.sync({ strategy: mode });
      expect(diagnostics.open(a)).toHaveLength(0);
      expect(snapshot('resolved').counts).toBe('0\t0');
    });
  },
  45000,
);
