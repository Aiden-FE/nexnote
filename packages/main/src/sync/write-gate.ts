import { beginInstall } from './file-visibility';
import { randomUUID, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join, dirname, isAbsolute } from 'node:path';
import type { Transaction, VaultCoordinator } from './coordinator';
import { runtimeDirectory } from './vault-lease';
import { safeVaultPath } from '../vault/vault-manager';

type Hash = string | null;
type DirectoryOp = 'mkdir' | 'rmdir';
export interface Change {
  directory?: DirectoryOp;
  path: string;
  base: Hash;
  bytes: Buffer | null;
}
interface Entry {
  directory?: DirectoryOp;
  path: string;
  base: Hash;
  expected: Hash;
}
interface Journal {
  version: 1;
  operationId: string;
  parentOperationId?: string;
  phase: 'prepared' | 'applying' | 'applied' | 'failed';
  completed: number;
  entries: Entry[];
}

export function digest(bytes: Buffer | null) {
  return bytes === null ? null : createHash('sha256').update(bytes).digest('hex');
}
async function read(path: string) {
  try {
    return await fs.readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}
export async function fingerprint(path: string) {
  return digest(await read(path));
}

function location(root: string, path: string) {
  if (
    isAbsolute(path) ||
    path.includes('\\') ||
    path.includes(':') ||
    path
      .split('/')
      .some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git') ||
    /^\.nexnote\/sync-runtime(\/|$)/i.test(path)
  )
    throw Error('UNSAFE_WRITE_PATH');
  return safeVaultPath(join(root, path));
}

async function directoryExists(target: string) {
  const stat = await fs.lstat(target).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (stat && !stat.isDirectory()) throw Error('WRITE_DRIFT');
  return !!stat;
}

async function load(root: string) {
  const file = await safeVaultPath(join(root, '.nexnote/sync-runtime/write.json'));
  const bytes = await read(file);
  if (!bytes) return;
  const journal = JSON.parse(bytes.toString('utf8')) as Journal;
  if (
    journal.version !== 1 ||
    !/^[a-f0-9-]{36}$/.test(journal.operationId) ||
    !Array.isArray(journal.entries) ||
    !journal.entries.length ||
    !['prepared', 'applying', 'applied', 'failed'].includes(journal.phase)
  )
    throw Error('INVALID_JOURNAL');
  for (const entry of journal.entries) {
    await location(root, entry.path);
    if (
      entry.directory !== undefined &&
      (!['mkdir', 'rmdir'].includes(entry.directory) ||
        entry.base !== null ||
        entry.expected !== null)
    )
      throw Error('INVALID_JOURNAL');
    for (const hash of [entry.base, entry.expected])
      if (hash !== null && !/^[a-f0-9]{64}$/.test(hash)) throw Error('INVALID_JOURNAL');
  }
  return journal;
}

async function installExclusive(source: string, target: string) {
  try {
    await fs.link(source, target);
  } catch (error) {
    if (
      !['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV'].includes(
        (error as NodeJS.ErrnoException).code ?? '',
      )
    )
      throw error;
    await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
  }
}

function planDigest(j: Journal) {
  return createHash('sha256')
    .update(JSON.stringify([j.operationId, j.parentOperationId, j.entries]))
    .digest('hex');
}

export class WriteGate {
  constructor(
    private readonly coordinator: VaultCoordinator,
    private readonly hooks: {
      source?: string;
      checkSource?: (root: string, source: string) => Promise<void>;
      onPhase?: (event: Readonly<Journal>) => void;
      onInstalled?: (root: string, entry: Entry, id: string, parent?: string) => void;
      onApplied?: (root: string, entries: Entry[], operationId: string) => void;
    } = {},
  ) {}

  async pending(root: string) {
    return (await load(root))?.entries ?? [];
  }

  write(root: string, changes: Change[]) {
    const plan = changes.map((e) => ({ ...e, bytes: e.bytes ? Buffer.from(e.bytes) : null }));
    return this.coordinator.run(root, 'save', (tx) => this.apply(tx, plan));
  }

  async apply(tx: Transaction, changes: Change[]) {
    tx.assertHeld();
    if (!changes.length) return;
    if (await load(tx.root)) throw Error('WRITE_RECOVERY_REQUIRED');
    const dir = runtimeDirectory(tx.root);
    const rank = (c: Change) =>
      c.directory === 'mkdir' ? 0 : c.directory === 'rmdir' ? 3 : c.bytes === null ? 2 : 1;
    const plan = changes
      .slice()
      .sort(
        (a, b) =>
          rank(a) - rank(b) || (a.path < b.path ? -1 : 1) * (a.directory === 'rmdir' ? -1 : 1),
      );
    const seen = new Set<string>();
    const journal: Journal = {
      version: 1,
      operationId: tx.operationId,
      parentOperationId: tx.parentOperationId,
      phase: 'prepared',
      completed: 0,
      entries: [],
    };
    for (const change of plan) {
      const key = process.platform === 'win32' ? change.path.toLowerCase() : change.path;
      if (seen.has(key)) throw Error('DUPLICATE_WRITE');
      seen.add(key);
      const target = await location(tx.root, change.path);
      if (change.directory) {
        if ((await directoryExists(target)) !== (change.directory === 'rmdir'))
          throw Error('WRITE_DRIFT');
        journal.entries.push({
          path: change.path,
          directory: change.directory,
          base: null,
          expected: null,
        });
        continue;
      }
      if ((await fingerprint(target)) !== change.base) throw Error('WRITE_DRIFT');
      journal.entries.push({
        path: change.path,
        base: change.base,
        expected: digest(change.bytes),
      });
    }
    for (const [i, change] of plan.entries()) {
      if (change.bytes !== null) {
        await fs.writeFile(join(dir, tx.operationId + '-' + i + '.new'), change.bytes, {
          flag: 'wx',
          mode: 0o600,
          flush: true,
        });
      }
    }
    tx.assertHeld();
    this.coordinator.ledger.update(tx.root, (s) => {
      s.plan = {
        journal: JSON.stringify(journal),
        digest: planDigest(journal),
        owner: tx.ownerToken!,
        kind: this.hooks.source ? 'derived' : tx.kind,
        source: this.hooks.source,
      };
    });
    await this.store(tx, journal, 'prepared');
    await this.finish(tx, journal);
  }

  async resume(root: string) {
    return this.coordinator.resume(root, 'write', async (tx) => {
      const plan = this.coordinator.ledger.read(tx.root).plan;
      if (!plan) throw Error('UNTRUSTED_JOURNAL');
      const initial = (await load(tx.root)) ?? (JSON.parse(plan.journal) as Journal);
      if (
        !initial ||
        plan.digest !== planDigest(initial) ||
        (plan.kind !== 'save' &&
          !(
            plan.kind === 'template-repair' &&
            initial.entries.length === 1 &&
            initial.entries[0]?.path === '.gitignore'
          ) &&
          plan.kind !== 'restoreFile' &&
          !(plan.kind === 'derived' && plan.source && this.hooks.checkSource))
      )
        throw Error('UNTRUSTED_JOURNAL');
      tx.assertHeld();
      this.coordinator.ledger.update(tx.root, (state) => {
        state.plan = { ...plan, owner: tx.ownerToken! };
      });
      await this.finish(tx, initial, plan.source, plan.kind === 'template-repair');
    });
  }

  private async store(tx: Transaction, journal: Journal, phase: Journal['phase']) {
    tx.assertHeld();
    journal.phase = phase;
    const dir = runtimeDirectory(tx.root);
    const tmp = join(dir, randomUUID() + '.tmp');
    await fs.writeFile(tmp, JSON.stringify(journal), { flag: 'wx', flush: true, mode: 0o600 });
    await fs.rename(tmp, join(dir, 'write.json'));
    this.hooks.onPhase?.({ ...journal });
  }

  private async finish(
    tx: Transaction,
    journal: Journal,
    source = this.hooks.source,
    template = false,
  ) {
    const dir = runtimeDirectory(tx.root);
    const prefix = join(dir, journal.operationId + '-');
    try {
      journal.completed = 0;
      await this.store(tx, journal, 'applying');
      for (const [i, entry] of journal.entries.entries()) {
        const target = await location(tx.root, entry.path);
        if (entry.directory) {
          tx.assertHeld();
          const exists = await directoryExists(target);
          if (entry.directory === 'mkdir' && !exists) await fs.mkdir(target, { recursive: true });
          if (entry.directory === 'rmdir' && exists) await fs.rmdir(target);
          journal.completed++;
          await this.store(tx, journal, 'applying');
          continue;
        }
        const temp = prefix + i + '.new';
        const original = prefix + i + '.old';
        const saved = await fingerprint(await safeVaultPath(original));
        if (saved !== null && saved !== entry.base) throw Error('BACKUP_DRIFT');
        const finishInstall = beginInstall(target);
        try {
          const current = await fingerprint(target);
          if (current !== entry.expected) {
            if (current !== entry.base && !(current === null && saved === entry.base))
              throw Error('WRITE_DRIFT');
            if (
              entry.expected !== null &&
              (await fingerprint(await safeVaultPath(temp))) !== entry.expected
            )
              throw Error('INVALID_WRITE_PAYLOAD');
            await fs.mkdir(dirname(target), { recursive: true });
            const install = prefix + i + '.install';
            if (entry.expected !== null) {
              await fs
                .copyFile(temp, install, fs.constants.COPYFILE_EXCL)
                .catch(async (error: NodeJS.ErrnoException) => {
                  if (
                    error.code !== 'EEXIST' ||
                    (await fingerprint(await safeVaultPath(install))) !== entry.expected
                  )
                    throw error;
                });
            }
            if (source) await this.hooks.checkSource!(tx.root, source);
            tx.assertHeld();
            if (current !== null) {
              if (saved !== null) throw Error('WRITE_DRIFT');
              await fs.rename(target, original);
            }
            try {
              if (current !== null && (await fingerprint(original)) !== entry.base)
                throw Error('WRITE_DRIFT');
              tx.assertHeld();
              if (entry.expected !== null) {
                await installExclusive(install, target);
                await fs.unlink(install);
              }
            } catch (error) {
              // Restore only into an empty path. A racing creation and both
              // journal copies must survive for diagnosis.
              if (current !== null && (await fingerprint(target)) === null) {
                await installExclusive(original, target);
                await fs.unlink(original);
              }
              throw error;
            }
          }
          if ((await fingerprint(target)) !== entry.expected) throw Error('WRITE_DRIFT');
          this.hooks.onInstalled?.(tx.root, entry, journal.operationId, journal.parentOperationId);
        } finally {
          finishInstall();
        }
        journal.completed++;
        await this.store(tx, journal, 'applying');
      }
      for (const [i, entry] of journal.entries.entries()) {
        const backup = await fingerprint(await safeVaultPath(prefix + i + '.old'));
        if (backup !== null && backup !== entry.base) throw Error('BACKUP_DRIFT');
        if (entry.directory) {
          if (
            (await directoryExists(await location(tx.root, entry.path))) !==
            (entry.directory === 'mkdir')
          )
            throw Error('WRITE_DRIFT');
          continue;
        }
        if ((await fingerprint(await location(tx.root, entry.path))) !== entry.expected)
          throw Error('WRITE_DRIFT');
      }
      await this.store(tx, journal, 'applied');
      if (source) {
        await this.hooks.checkSource!(tx.root, source);
        this.coordinator.ledger.update(tx.root, (state) => {
          state.derived = { source, entries: journal.entries.map((e) => [e.path, e.expected]) };
        });
      } else if (!template)
        this.hooks.onApplied?.(
          tx.root,
          journal.entries.filter((e) => !e.directory),
          journal.operationId,
        );
    } catch (error) {
      await this.store(tx, journal, 'failed');
      throw error;
    }
    await fs.unlink(join(dir, 'write.json'));

    for (const i of journal.entries.keys()) {
      for (const suffix of ['.new', '.old', '.install'])
        await fs.rm(prefix + i + suffix, { force: true });
    }
  }
}
