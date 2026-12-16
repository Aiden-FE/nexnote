import type { ScheduleState } from './scheduler';
import { vaultIdentity } from './vault-identity';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

type Version = [string, string | null];
interface State {
  saveLease?: { ownerToken: string; pid: number; processStartedAt: number };
  schedule?: ScheduleState;
  lastSuccessAt?: number;
  commit?: {
    version: 1;
    owner: string;
    operationId: string;
    branch: string;
    head: string;
    tree: string;
    index: string;
    paths: string[];
    consume: Version[];
  };
  upgrade?: {
    version: 1;
    owner: string;
    operationId: string;
    head: string;
    index: string;
    binding: string;
    files: string[];
    ignore: string | null;
    rules?: string;
    tree?: string;
    backups?: Array<{ file: string; original: string | null; slot: number; staged: string | null }>;
  };
  migration?: {
    owner: string;
    operationId: string;
    files: Array<{ file: string; original: string | null; slot: number }>;
  };
  transfer?: {
    version: 1;
    owner: string;
    operationId: string;
    phase: 'fetch' | 'integrate' | 'merge' | 'rebase';
    head: string;
    upstream?: string;
    targetHash: string;
  };
  push?: { owner: string; targetHash: string; head: string; upstream: string };
  version: 1;
  pending: Version[];
  plan?: { journal: string; digest: string; owner: string; kind: string; source?: string };
  derived?: { source: string; entries: Version[] };
}
// Only the desktop profile can authorize replay. A checkout can provide
// replacement bytes, never its own authority to install them.
export class WriteLedger {
  private memory = new Map<string, State>();
  constructor(
    private readonly dir?: string,
    private readonly name = 'writes.json',
  ) {}
  private file(root: string) {
    const key = createHash('sha256').update(root).digest('hex');
    return join(this.dir!, key, this.name);
  }
  read(root: string): State {
    return this.readState(vaultIdentity(root));
  }
  private readState(root: string): State {
    const empty: State = { version: 1, pending: [] };
    if (!this.dir) return structuredClone(this.memory.get(root) ?? empty);
    try {
      const state = JSON.parse(readFileSync(this.file(root), 'utf8')) as State;
      if (state.version !== 1 || !Array.isArray(state.pending)) throw Error('INVALID_WRITE_LEDGER');
      return state;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty;
      throw error;
    }
  }
  update(root: string, change: (state: State) => void) {
    root = vaultIdentity(root);
    const state = this.readState(root);
    change(state);
    if (!this.dir) {
      this.memory.set(root, state);
      return;
    }
    const file = this.file(root);
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
    const tmp = file + '.' + randomUUID();
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: 'wx', flush: true });
    renameSync(tmp, file);
  }
}
