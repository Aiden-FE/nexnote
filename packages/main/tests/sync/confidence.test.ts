import { it, expect } from 'vitest';
import { defaultVaultConfig } from '@nexnote/shared';
import { writeVaultConfig } from '../../src/vault/vault-manager';
import { LinkIndexService } from '../../src/indexer/index-service';
import { GitService } from '../../src/git/git-service';
import { ConfidenceService } from '../../src/confidence/confidence-service';
import { scenario } from './git-lab';
import { VaultFsService } from '../../src/fs/fs-service';
import { VaultCoordinator } from '../../src/sync/coordinator';

it('E3: source edit and derived frontmatter make two commits; repeated refreshes make none', async () => {
  await scenario('confidence', async ({ a, git, snapshot, record }) => {
    const queue = new VaultCoordinator();
    const app = new GitService({ useSystemGit: true, minCommitIntervalMs: 0, coordinator: queue });
    const fs = new VaultFsService(() => a, undefined, app, queue);
    app.setRoot(a);
    const index = new LinkIndexService();
    const config = defaultVaultConfig();
    config.features.confidenceFrontmatter = true;
    await writeVaultConfig(a, config);
    try {
      await fs.writeTextFile('doc.md', '---\ntitle: edited\n---\n# edited\n');
      index.setRoot(a);
      const confidence = new ConfidenceService(
        index,
        app,
        () => {},
        (e) => {
          throw e;
        },
      );
      const before = snapshot('written');
      await app.commitAuto('edit');
      const after = snapshot('derived');
      expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('2');
      expect(git(a, 'show', 'HEAD^:doc.md')).not.toContain('confidence:');
      expect(git(a, 'show', 'HEAD:doc.md')).toContain('confidence:');
      await Promise.all([confidence.refresh(), confidence.refresh()]);
      expect(snapshot('repeated')).toEqual(after);
      const history = await app.confidenceHistory();
      record('history', { commits: history.get('doc.md')?.commits });
      expect(history.get('doc.md')?.commits).toBe(2);
      expect(app.hasPendingAutoCommit()).toBe(false);
    } finally {
      app.setRoot(null);
      index.close();
    }
  });
});

it('E3: a required derivation failure leaves the source commit local and blocks push', async () => {
  await scenario('derive-failure', async ({ a, git, snapshot }) => {
    const queue = new VaultCoordinator();
    const app = new GitService({ useSystemGit: true, coordinator: queue });
    app.setRoot(a);
    const fs = new VaultFsService(() => a, undefined, app, queue);
    const before = snapshot('before');
    app.setDerivation(async () => {
      throw Error('unavailable');
    });
    await fs.writeTextFile('doc.md', 'still safe');
    app.scheduleAutoCommit('edited', 30000);
    await expect(app.sync({ strategy: 'rebase' })).rejects.toMatchObject({
      code: 'DERIVED_WRITE_BLOCKED',
    });
    const after = snapshot('source');
    expect(git(a, 'show', 'HEAD:doc.md')).toBe('still safe');
    expect(after.remote).toBe(before.remote);
    expect(after.counts).toBe('1\t0');
    await expect(app.push()).rejects.toMatchObject({ code: 'DERIVED_WRITE_BLOCKED' });
    expect(snapshot('blocked')).toEqual(after);
  });
});

it('E3: a user edit with a forged derived subject still counts as source history', async () => {
  await scenario('derived-subject', async ({ a, git }) => {
    const { writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const source = git(a, 'rev-parse', 'HEAD');
    writeFileSync(join(a, 'doc.md'), 'user edit');
    git(a, 'commit', '-am', 'nexnote:derived:confidence ' + source);
    const app = new GitService({ useSystemGit: true });
    app.setRoot(a);
    let calls = 0;
    app.setDerivation(async () => {
      calls++;
      return [];
    });
    await app.refreshDerived(a);
    expect(calls).toBe(1);
    expect((await app.confidenceHistory()).get('doc.md')?.commits).toBe(2);
  });
});

it('E3: a failed derived commit retries verified bytes without recalculating or publishing a partial state', async () => {
  await scenario('derived-retry', async ({ a, git, snapshot }) => {
    const { readFileSync, writeFileSync, unlinkSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { digest } = await import('./git-lab');
    const before = snapshot('before');
    const app = new GitService({ useSystemGit: true, minCommitIntervalMs: 0 });
    app.setRoot(a);
    let plans = 0;
    app.setDerivation(async () => {
      plans++;
      const old = readFileSync(join(a, 'doc.md'));
      return [
        {
          path: 'doc.md',
          base: digest(old),
          bytes: Buffer.from('---\nconfidence: 80\n---\n\n' + old.toString()),
        },
      ];
    });
    const hook = join(a, '.git/hooks/pre-commit');
    writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await expect(app.refreshDerived(a)).rejects.toMatchObject({ code: 'DERIVED_WRITE_BLOCKED' });
    const pending = snapshot('written');
    expect(pending.remote).toBe(before.remote);
    unlinkSync(hook);
    await app.sync({ strategy: 'rebase' });
    expect(plans).toBe(1);
    expect(git(a, 'rev-list', '--count', before.head + '..HEAD')).toBe('1');
    expect(git(a, 'rev-parse', '@{u}')).toBe(git(a, 'rev-parse', 'HEAD'));
  });
});
