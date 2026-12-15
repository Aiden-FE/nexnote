import { it, expect } from 'vitest';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { GitSyncDoctor } from '../../src/git/git-sync-doctor';
import { acquireLease } from '../../src/sync/vault-lease';
import { scenario } from './git-lab';
const rounds = Number(process.env.NEXNOTE_CONFLICT_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100) throw Error('invalid rounds');
it.each(['head', 'worktree', 'index', 'root', 'lease'])(
  'E5: rejects changed %s with no second mutation',
  async (point) => {
    await scenario('doctor-drift-' + point, async ({ a, b, git, snapshot, record }) => {
      const engine = new SyncEngine({ useSystemGit: true });
      let current = a;
      engine.setRoot(current);
      const doctor = new GitSyncDoctor({ git: engine, getRoot: () => current });
      for (let i = 0; i < rounds; i++) {
        const file = join(a, 'doc.md');
        writeFileSync(file, 'outstanding ' + i);
        if (point === 'index') {
          git(a, 'add', 'doc.md');
          writeFileSync(file, 'visible ' + i);
        }
        const approval = await doctor.prepare('commit');
        const before = snapshot('approved');
        if (point === 'head') git(a, 'commit', '--allow-empty', '-m', 'peer ' + i);
        if (point === 'worktree') writeFileSync(file, 'changed ' + i);
        if (point === 'index') {
          writeFileSync(file, 'other stage ' + i);
          git(a, 'add', 'doc.md');
          writeFileSync(file, 'visible ' + i);
        }
        if (point === 'root') {
          current = b;
          engine.setRoot(b);
        }
        const lease = point === 'lease' ? acquireLease(a) : undefined;
        try {
          const changed = snapshot('drift');
          const other = point === 'root' ? snapshot('peer', b) : null;
          const code =
            point === 'lease' ? 'LOCK_BLOCKED' : point === 'root' ? 'ROOT_CHANGED' : 'STATE_DRIFT';
          await expect(doctor.execute(approval.ticket)).rejects.toMatchObject({ code });
          await expect(doctor.execute(approval.ticket)).rejects.toMatchObject({
            code: 'INVALID_TICKET',
          });
          expect(snapshot('untouched')).toEqual(changed);
          if (other) expect(snapshot('peer-untouched', b)).toEqual(other);
          record('verified', {
            i,
            point,
            code,
            approved: before.head,
            head: changed.head,
            index: changed.index,
            doc: changed.doc,
          });
        } finally {
          lease?.release(true);
          current = a;
          engine.setRoot(a);
        }
      }
    });
  },
  rounds * 30000,
);
