import { it, expect, vi } from 'vitest';
import { join, dirname } from 'node:path';
import { symlinkSync, realpathSync, rmSync } from 'node:fs';
import { validateVaultRoot } from '../../src/vault/vault-manager';
import { SyncEngine } from '../../src/git/sync-engine';
import { VaultCoordinator } from '../../src/sync/coordinator';
import { SyncDiagnostics } from '../../src/sync/diagnostics';
import { VaultFsService } from '../../src/fs/fs-service';
import { scenario } from './git-lab';

it('binds an OS temp alias to the same queue, pending writes, diagnostics and session', async () => {
  await scenario('identity', async ({ a, b }) => {
    const root = realpathSync.native(a);
    const profile = join(dirname(a), 'profile');
    const alias = join(dirname(a), 'os-tmp');
    symlinkSync(a, alias, 'junction');
    const diagnostics = new SyncDiagnostics(profile);
    const coordinator = new VaultCoordinator({ stateDir: profile });
    const app = new SyncEngine({ useSystemGit: true, coordinator, diagnostics });
    try {
      await expect(validateVaultRoot(alias)).rejects.toMatchObject({ code: 'SYMLINK_COMPONENT' });
      for (const key of ['TEMP', 'TMP', 'TMPDIR']) vi.stubEnv(key, alias);
      expect(await validateVaultRoot(alias)).toBe(root);
      app.setRoot(alias);
      await app.writeDefaultGitignore(alias);
      const fs = new VaultFsService(() => alias, undefined, app, coordinator);
      await fs.writeTextFile('doc.md', 'saved via alias');
      app.cancelAutoCommit();
      expect(coordinator.ledger.read(alias).pending).toEqual(coordinator.ledger.read(root).pending);
      expect(app.hasPendingAutoCommit()).toBe(true);
      await app.editorIncident('doc.md', 'external-edit');
      expect(diagnostics.open(alias)).toEqual(diagnostics.open(root));
      await expect(app.sync({ strategy: 'merge' })).rejects.toThrow('EDITOR_CONFLICT');
      expect(diagnostics.open(b)).toHaveLength(0);
      await expect(
        coordinator.run(b, 'initialize', (tx) => app.initialize(alias, tx)),
      ).rejects.toThrow('STALE_VAULT');
    } finally {
      app.setRoot(null);
      rmSync(alias, { recursive: true });
    }
  });
}, 30000);
