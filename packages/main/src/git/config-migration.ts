import type { WriteLedger } from '../sync/write-ledger';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type { SimpleGit } from 'simple-git';
import { safeVaultPath } from '../vault/vault-manager';
import { digest, fingerprint } from '../sync/write-gate';
import type { Transaction } from '../sync/coordinator';
import { runtimeDirectory } from '../sync/vault-lease';

export const deviceFiles = ['.nexnote/config.json', '.nexnote/layout.json'];
export async function trackedDeviceFiles(git: SimpleGit) {
  return (await git.raw(['ls-files', '-z', '--', ...deviceFiles])).split('\0').filter(Boolean);
}
export async function protectDeviceFiles(tx: Transaction, git: SimpleGit, paths: string[]) {
  const dir = await safeVaultPath(join(runtimeDirectory(tx.root), 'migration-' + tx.operationId));
  await fs.mkdir(dir, { mode: 0o700 });
  const files = [];
  for (const [i, file] of paths.entries()) {
    const target = await safeVaultPath(join(tx.root, file));
    const bytes = await fs.readFile(target).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    const backup = join(dir, i + '.copy');
    if (bytes !== null) await fs.writeFile(backup, bytes, { flag: 'wx', flush: true, mode: 0o600 });
    if ((await fingerprint(backup)) !== digest(bytes)) throw Error('MIGRATION_BACKUP_FAILED');
    const index = (await git.binaryCatFile(['blob', ':' + file])) as Buffer;
    const staged = join(dir, i + '.staged');
    await fs.writeFile(staged, index, { flag: 'wx', flush: true, mode: 0o600 });
    if ((await fingerprint(staged)) !== digest(index)) throw Error('MIGRATION_BACKUP_FAILED');
    files.push({ file, original: digest(bytes), staged: digest(index), slot: i });
  }
  await fs.writeFile(join(dir, 'manifest.json'), JSON.stringify(files), {
    flag: 'wx',
    flush: true,
    mode: 0o600,
  });
  return files;
}

export async function withDeviceFilesRemoved(
  tx: Transaction,
  git: SimpleGit,
  paths: string[],
  ledger: WriteLedger,
  action: () => Promise<void>,
) {
  const files = await protectDeviceFiles(tx, git, paths);
  const dir = join(runtimeDirectory(tx.root), 'migration-' + tx.operationId);
  ledger.update(tx.root, (s) => {
    s.migration = { operationId: tx.operationId, owner: tx.ownerToken!, files };
  });
  const errors: unknown[] = [];
  try {
    for (const file of files) {
      if (!file.original) continue;
      const target = await safeVaultPath(join(tx.root, file.file));
      const saved = join(dir, file.slot + '.original');
      tx.assertHeld();
      await fs.rename(target, saved);

      if ((await fingerprint(saved)) !== file.original) throw Error('MIGRATION_DRIFT');
    }
    await action();
  } catch (error) {
    errors.push(error);
  }
  await restoreDeviceFiles(tx, ledger);
  if (errors.length) throw errors[0];
}

export async function restoreDeviceFiles(tx: Transaction, ledger: WriteLedger) {
  const plan = ledger.read(tx.root).migration;
  if (!plan || !/^[0-9a-f-]{36}$/.test(plan.operationId)) throw Error('INVALID_MIGRATION');
  ledger.update(tx.root, (s) => {
    s.migration = { ...plan, owner: tx.ownerToken! };
  });
  const dir = join(runtimeDirectory(tx.root), 'migration-' + plan.operationId);
  for (const { file, original, slot } of plan.files) {
    if (!deviceFiles.includes(file)) throw Error('INVALID_MIGRATION');
    const target = await safeVaultPath(join(tx.root, file));
    const current = await fingerprint(target);
    if (current === original) continue;
    if (current !== null || original === null) throw Error('MIGRATION_DRIFT');
    const backup = await safeVaultPath(join(dir, slot + '.copy'));
    if ((await fingerprint(backup)) !== original) throw Error('MIGRATION_BACKUP_FAILED');
    tx.assertHeld();
    await fs.copyFile(backup, target, fs.constants.COPYFILE_EXCL);
    if ((await fingerprint(target)) !== original) throw Error('MIGRATION_RESTORE_FAILED');
  }
  ledger.update(tx.root, (s) => {
    delete s.migration;
  });
}
