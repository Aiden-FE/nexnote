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
