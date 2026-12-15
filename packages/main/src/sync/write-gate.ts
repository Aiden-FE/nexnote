import { randomUUID, createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join, dirname, isAbsolute } from 'node:path';
import type { Transaction, VaultCoordinator } from './coordinator';
import { runtimeDirectory } from './vault-lease';
import { safeVaultPath } from '../vault/vault-manager';

type Hash = string | null;
export interface Change {
  path: string;
  base: Hash;
  bytes: Buffer | null;
}
interface Entry {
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
    for (const hash of [entry.base, entry.expected])
      if (hash !== null && !/^[a-f0-9]{64}$/.test(hash)) throw Error('INVALID_JOURNAL');
  }
  return journal;
}

export class WriteGate {
  constructor(
    private readonly coordinator: VaultCoordinator,
    private readonly hooks: {
      onPhase?: (event: Readonly<Journal>) => void;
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
    const plan = changes.slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const seen = new Set<string>();
    const journal: Journal = {
      version: 1,
      operationId: tx.operationId,
      parentOperationId: tx.parentOperationId,
      phase: 'prepared',
      completed: 0,
      entries: [],
    };
    for (const [i, change] of plan.entries()) {
      const key = process.platform === 'win32' ? change.path.toLowerCase() : change.path;
      if (seen.has(key)) throw Error('DUPLICATE_WRITE');
      seen.add(key);
      await location(tx.root, change.path);
      const expected = digest(change.bytes);
      if (change.bytes !== null) {
        await fs.writeFile(join(dir, tx.operationId + '-' + i + '.new'), change.bytes, {
          flag: 'wx',
          mode: 0o600,
          flush: true,
        });
      }
      journal.entries.push({ path: change.path, base: change.base, expected });
    }
    await this.store(tx, journal, 'prepared');
    await this.finish(tx, journal);
  }

  async resume(root: string) {
    if (!(await load(root))) return;
    return this.coordinator.run(root, 'recovery', async (tx) => {
      const journal = await load(tx.root);
      if (!journal) throw Error('NO_WRITE_JOURNAL');
      await this.finish(tx, journal);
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

  private async finish(tx: Transaction, journal: Journal) {
    const dir = runtimeDirectory(tx.root);
    const prefix = join(dir, journal.operationId + '-');
    try {
      journal.completed = 0;
      await this.store(tx, journal, 'applying');
      for (const [i, entry] of journal.entries.entries()) {
        const target = await location(tx.root, entry.path);
        const temp = prefix + i + '.new';
        const original = prefix + i + '.old';
        const current = await fingerprint(target);
        if (current !== entry.expected) {
          const saved = await fingerprint(original);
          if (current !== entry.base && !(current === null && saved === entry.base))
            throw Error('WRITE_DRIFT');
          if (
            entry.expected !== null &&
            (await fingerprint(await safeVaultPath(temp))) !== entry.expected
          )
            throw Error('INVALID_WRITE_PAYLOAD');
          await fs.mkdir(dirname(target), { recursive: true });
          tx.assertHeld();
          if (current !== null) {
            if (saved !== null) throw Error('WRITE_DRIFT');
            await fs.rename(target, original);
            if ((await fingerprint(original)) !== entry.base) {
              await fs.link(original, target);
              throw Error('WRITE_DRIFT');
            }
          }
          // A concurrent creation cannot be overwritten. The journal owns
          // both original and replacement until every entry verifies.
          if (entry.expected !== null) {
            const install = prefix + i + '.install';
            await fs
              .copyFile(temp, install, fs.constants.COPYFILE_EXCL)
              .catch(async (error: NodeJS.ErrnoException) => {
                if (
                  error.code !== 'EEXIST' ||
                  (await fingerprint(await safeVaultPath(install))) !== entry.expected
                )
                  throw error;
              });
            await fs.link(install, target);
            await fs.unlink(install);
          }
        }
        if ((await fingerprint(target)) !== entry.expected) throw Error('WRITE_DRIFT');
        journal.completed++;
        await this.store(tx, journal, 'applying');
      }
      for (const entry of journal.entries) {
        if ((await fingerprint(await location(tx.root, entry.path))) !== entry.expected)
          throw Error('WRITE_DRIFT');
      }
      await this.store(tx, journal, 'applied');
      this.hooks.onApplied?.(tx.root, journal.entries, journal.operationId);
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
