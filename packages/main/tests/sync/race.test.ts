import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { SyncEngine } from '../../src/git/sync-engine';
import { scenario, commitBarrier, digest } from './git-lab';

it.each(['manual', 'timer'])(
  'E2: %s sync waits for active auto commit, no dirty retry',
  async (trigger) => {
    await scenario('active-' + trigger, async ({ a, record, snapshot, git, remote }) => {
      const events: string[] = [];
      const coordinator = new VaultCoordinator({
        observe({ root: _root, ...event }) {
          record(event.stage, event);
          events.push(event.kind + '-' + event.stage + (event.code ?? ''));
        },
      });
      const app = new SyncEngine({ useSystemGit: true, coordinator });
      app.setRoot(a);
      const before = snapshot('before');
      writeFileSync(join(a, 'doc.md'), 'edited\n');
      const gate = commitBarrier(a);
      const operation = trigger === 'timer' ? 'auto-sync' : 'sync';
      let manual: Promise<unknown> | undefined;
      try {
        app.registerWrites(a, [{ path: 'doc.md', sha256: digest('edited\n') }]);
        app.scheduleAutoCommit('edit', 500);
        const hookPid = await gate.entered;
        record('pre-commit', { hookPid, pending: app.hasPendingAutoCommit() });
        // Pending ownership survives timer consumption until the commit is verified.
        expect(app.hasPendingAutoCommit()).toBe(true);
        if (trigger === 'timer') app.configureAutoSync(1, 'rebase');
        else {
          manual = app.sync({ strategy: 'rebase' });
          void manual.catch(() => undefined);
        }
        await vi.waitFor(() => expect(events).toContain(operation + '-queued'), { timeout: 4000 });
        app.stopAutoSync();
        expect(events).not.toContain(operation + '-start');
        const during = snapshot('during');
        expect(during).toMatchObject({
          head: before.head,
          remote: before.remote,
          upstream: before.upstream,
          unmerged: '',
          markers: [],
        });
      } finally {
        app.stopAutoSync();
        gate.release();
        record('release');
        await vi.waitFor(() => expect(events).toContain('auto-commit-finishOK'), {
          timeout: 10000,
        });
      }
      await manual;
      await vi.waitFor(() => expect(events).toContain(operation + '-finishOK'), { timeout: 7000 });
      expect(app.hasPendingAutoCommit()).toBe(false);
      const after = snapshot('after');
      expect(after.head).not.toBe(before.head);
      expect(after.remote).toBe(after.head);
      expect(after.status).toBe('');
      expect(git(remote, 'show', 'main:doc.md')).toBe('edited');
      expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('1');
    });
  },
);
