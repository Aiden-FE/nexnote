import { it, expect, vi } from 'vitest';
import { join, dirname } from 'node:path';
import { writeFileSync, readFileSync } from 'node:fs';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { VaultFsService } from '../../src/fs/fs-service';
import { scenario, digest } from './git-lab';

const rounds = Number(process.env.NEXNOTE_STRESS_ROUNDS ?? 1);
if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > 100) throw Error('invalid rounds');
it(
  'E3/E12: edited text and binary incidents block sync until confirmed, derived writes converge',
  async () => {
    await scenario('edited-data', async ({ a, record, snapshot, git }) => {
      const dir = join(dirname(a), 'profile');
      const diagnostics = new SyncDiagnostics(dir);
      const coordinator = new VaultCoordinator({
        stateDir: dir,
        observe({ root: _root, ownerToken: _owner, ...e }) {
          record(e.stage, e);
        },
      });
      const app = new SyncEngine({
        useSystemGit: true,
        coordinator,
        diagnostics,
        minCommitIntervalMs: 0,
      });
      const fs = new VaultFsService(() => a, undefined, app, coordinator);
      app.setRoot(a);
      let writes = 0;
      app.setDerivation(async () => {
        const old = readFileSync(join(a, 'doc.md'));
        if (old.toString().startsWith('---')) return [];
        writes++;
        return [
          {
            path: 'doc.md',
            base: digest(old),
            bytes: Buffer.from('---\nconfidence: 80\n---\n\n' + old.toString()),
          },
        ];
      });
      try {
        for (let i = 0; i < rounds; i++) {
          const before = snapshot('before');
          const local = Buffer.from('draft ' + i + '\n');
          const peer = Buffer.from('external ' + i + '\n');
          const binary = Buffer.from([0, 255, i]);
          await fs.writeTextFile('doc.md', local.toString());
          app.cancelAutoCommit();
          writeFileSync(join(a, 'doc.md'), peer);
          writeFileSync(join(a, 'binary.xlsx'), binary);
          await app.editorIncident('doc.md', 'external-edit');
          await app.editorIncident('binary.xlsx', 'binary-editor');
          expect(
            diagnostics
              .open(a)
              .map((e) => e.kind)
              .sort(),
          ).toEqual(['binary-editor', 'external-edit']);
          await expect(app.sync({ strategy: 'merge' })).rejects.toThrow('EDITOR_CONFLICT');
          await expect(
            app.editorIncident('doc.md', 'external-edit', digest(local)),
          ).rejects.toThrow('WRITE_DRIFT');
          await app.editorIncident('binary.xlsx', 'binary-editor', digest(binary));
          await expect(app.sync({ strategy: 'merge' })).rejects.toThrow('EDITOR_CONFLICT');
          expect(snapshot('blocked').head).toBe(before.head);
          await fs.writeTextFile('saved-draft.md', local.toString());
          app.cancelAutoCommit();
          await app.editorIncident('doc.md', 'external-edit', digest(peer));
          expect(diagnostics.open(a)).toHaveLength(0);
          app.configureAutoSync(300);
          const order = ['confidence', 'echo', 'timer', 'save'];
          let n = i;
          for (let j = 3; j > 0; j--) {
            const k = n % (j + 1);
            n = Math.floor(n / (j + 1));
            [order[k], order[j]] = [order[j]!, order[k]!];
          }
          const queued: Promise<unknown>[] = [];
          const first = app.commitAuto('user edit');
          for (const input of order) {
            if (input === 'confidence') queued.push(app.refreshDerived(a));
            if (input === 'echo') app.scheduler.trigger('external');
            if (input === 'timer') app.scheduler.trigger('timer');
            if (input === 'save') queued.push(app.commitAuto('duplicate'));
          }
          await Promise.all([first, ...queued]);
          await vi.waitFor(() => expect(app.scheduler.state.phase).toBe('scheduled'), {
            timeout: 15000,
          });
          app.stopAutoSync();
          expect(writes).toBe(i + 1);
          expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('2');
          expect(git(a, 'show', '@{u}:saved-draft.md')).toBe(local.toString().trim());
          expect(git(a, 'show', '@{u}:doc.md')).toContain(peer.toString().trim());
          expect(git(a, 'show', '@{u}:doc.md')).toContain('confidence: 80');
          expect(readFileSync(join(a, 'binary.xlsx'))).toEqual(binary);
          expect(snapshot('after').status).toBe('');
          record('verified', {
            i,
            order,
            writes,
            draft: digest(local),
            peer: digest(peer),
            binary: digest(binary),
          });
        }
      } finally {
        app.setRoot(null);
      }
    });
  },
  rounds * 60000,
);
