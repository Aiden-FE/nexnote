import { WriteLedger } from './write-ledger';
import { randomUUID } from 'node:crypto';
import { realpathSync, existsSync } from 'node:fs';
import { vaultIdentity } from './vault-identity';
import { join } from 'node:path';
import { acquireLease, LeaseError } from './vault-lease';

export interface Transaction {
  root: string;
  operationId: string;
  parentOperationId?: string;
  kind: string;
  ownerToken?: string;
  assertHeld: () => void;
}
type Operation = Omit<Transaction, 'assertHeld'>;
type Event = Operation & {
  stage: 'queued' | 'start' | 'finish' | 'cancelled' | 'blocked';
  code?: string;
  ownerToken?: string;
};
type Job = {
  queuedAt: number;
  operation: Operation;
  result: Promise<unknown>;
  execute: () => Promise<void>;
  reject: (error: unknown) => void;
};
type Lane = {
  active?: Job;
  pending: Job[];
  draining: boolean;
  idle: Set<() => void>;
};

export class VaultCoordinator {
  private lanes = new Map<string, Lane>();
  private readonly observe: (event: Event) => void;
  private readonly timeoutMs: number;
  readonly ledger: WriteLedger;
  readonly schedules: WriteLedger;
  beforeSave?: (tx: Transaction) => Promise<void>;
  onQueued?: (operation: Operation) => void;
  constructor(
    options: { stateDir?: string; observe?: (event: Event) => void; timeoutMs?: number } = {},
  ) {
    this.ledger = new WriteLedger(options.stateDir);
    this.schedules = new WriteLedger(options.stateDir, 'schedule.json');
    this.timeoutMs = options.timeoutMs ?? 120000;
    this.observe = options.observe ?? (() => {});
  }

  private lane(root: string) {
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    let lane = this.lanes.get(key);
    if (!lane) {
      lane = { pending: [], draining: false, idle: new Set() };
      this.lanes.set(key, lane);
    }
    return lane;
  }

  queueStats(root: string) {
    root = vaultIdentity(root);
    const lane = this.lanes.get(process.platform === 'win32' ? root.toLowerCase() : root);
    const oldest = lane?.pending[0];
    return {
      queueDepth: lane?.pending.length ?? 0,
      oldestWaitMs: oldest ? Math.max(0, Math.floor(performance.now() - oldest.queuedAt)) : 0,
      writerActive: Boolean(lane?.active || lane?.draining),
    };
  }

  async run<T>(vault: string, kind: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.enqueue(vault, kind, (op) => this.transaction(op, work));
  }

  // The writer in front of sync can publish a commit intent after sync was
  // requested. Inspect it only at the FIFO head, and keep one OS lease from
  // journal verification through transfer. Never enqueue nested recovery.
  runSync<T>(
    root: string,
    kind: 'sync' | 'auto-sync',
    recover: (tx: Transaction) => Promise<void>,
    transfer: (tx: Transaction) => Promise<T>,
  ): Promise<T> {
    return this.enqueue(root, kind, (op) => this.transaction(op, transfer, recover));
  }

  // A session can request recovery while a healthy operation is still writing
  // its intent. Only decide whether replay is needed at the head of the FIFO.
  async resume(
    vault: string,
    key: 'commit' | 'migration' | 'transfer' | 'write' | 'push' | 'upgrade',
    work: (tx: Transaction) => Promise<void>,
  ) {
    const root = realpathSync.native(vault);
    const pending = this.ledger.read(root);
    // No evidence to replay. Do not wait in front of drain() and allow
    // pending automatic requests to jump ahead of a switch.
    if (
      key === 'write'
        ? !pending.plan && !existsSync(join(root, '.nexnote/sync-runtime/write.json'))
        : !pending[key]
    )
      return;
    return this.enqueue(root, 'resume-' + key, async (op) => {
      const state = this.ledger.read(op.root);
      if (!(key === 'write' ? state.plan : state[key])) {
        if (key === 'write' && existsSync(join(op.root, '.nexnote/sync-runtime/write.json'))) {
          this.observe({ ...op, stage: 'blocked', code: 'UNTRUSTED_JOURNAL' });
          throw new LeaseError('UNTRUSTED_JOURNAL');
        }
        this.observe({ ...op, stage: 'cancelled', code: 'NO_PENDING_INTENT' });
        return;
      }
      await this.transaction(op, work);
    });
  }

  private async enqueue<T>(
    vault: string,
    kind: string,
    execute: (op: Operation) => Promise<T>,
  ): Promise<T> {
    const root = realpathSync.native(vault);
    const lane = this.lane(root);
    if (lane.draining) throw new LeaseError('VAULT_SWITCHING');
    if (kind === 'auto-sync') {
      const existing = lane.pending.find((job) => job.operation.kind === kind);
      if (existing) return existing.result as Promise<T>;
    }
    const operation = {
      root,
      kind,
      operationId: randomUUID(),
      parentOperationId: lane.active?.operation.operationId,
    };
    this.observe({ ...operation, stage: 'queued' });
    this.onQueued?.(operation);
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const result = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    lane.pending.push({
      queuedAt: performance.now(),
      operation,
      result,
      reject,
      execute: async () => {
        try {
          resolve(await execute(operation));
        } catch (error) {
          reject(error);
        }
      },
    });
    if (!lane.active) void this.pump(lane);
    return result;
  }

  private async pump(lane: Lane) {
    while ((lane.active = lane.pending.shift())) await lane.active.execute();
    for (const done of lane.idle) done();
    lane.idle.clear();
  }

  async drain<T>(
    vault: string,
    change: (tx: Transaction) => Promise<T>,
    timeoutMs = 30000,
  ): Promise<T> {
    const root = realpathSync.native(vault);
    const lane = this.lane(root);
    if (lane.draining) throw new LeaseError('VAULT_SWITCHING');
    lane.draining = true;
    try {
      const cancelled = lane.pending.filter((job) => job.operation.kind === 'auto-sync');
      lane.pending = lane.pending.filter((job) => job.operation.kind !== 'auto-sync');
      for (const job of cancelled) {
        job.reject(new LeaseError('VAULT_SWITCHING'));
        this.observe({ ...job.operation, stage: 'cancelled', code: 'VAULT_SWITCHING' });
      }
      if (lane.active) {
        const active = lane.active;
        await new Promise<void>((resolve, reject) => {
          const done = () => {
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(() => {
            lane.idle.delete(done);
            reject(new LeaseError('DRAIN_TIMEOUT'));
            this.observe({ ...active.operation, stage: 'blocked', code: 'DRAIN_TIMEOUT' });
          }, timeoutMs);
          lane.idle.add(done);
        });
      }
      return await this.transaction({ root, kind: 'drain', operationId: randomUUID() }, change);
    } finally {
      lane.draining = false;
    }
  }

  private async transaction<T>(
    op: Operation,
    work: (tx: Transaction) => Promise<T>,
    recoverCommit?: (tx: Transaction) => Promise<void>,
  ) {
    let lease;
    const commit =
      op.kind === 'resume-commit' || recoverCommit ? this.ledger.read(op.root).commit : undefined;
    const expectedCommitOwner = commit?.owner;
    try {
      if ((op.kind === 'resume-commit' || commit) && !commit?.owner)
        throw new LeaseError('UNVERIFIED_COMMIT');
      const upgrade = op.kind === 'resume-upgrade' ? this.ledger.read(op.root).upgrade : undefined;
      if (op.kind === 'resume-upgrade' && !upgrade?.owner)
        throw new LeaseError('INVALID_MIGRATION');
      const migration =
        op.kind === 'resume-migration' ? this.ledger.read(op.root).migration : undefined;
      if (op.kind === 'resume-migration' && !migration) throw new LeaseError('INVALID_MIGRATION');
      const transfer =
        op.kind === 'resume-transfer' ? this.ledger.read(op.root).transfer : undefined;
      if (op.kind === 'resume-transfer' && !transfer?.owner)
        throw new LeaseError('UNVERIFIED_TRANSFER');
      const recoveringPush = op.kind === 'resume-push';
      const push = recoveringPush ? this.ledger.read(op.root).push : undefined;
      if (recoveringPush && !push?.owner) throw new LeaseError('UNVERIFIED_PUSH');
      const replay = op.kind === 'resume-write';
      const plan = replay ? this.ledger.read(op.root).plan : undefined;
      if (replay && !plan) throw new LeaseError('UNTRUSTED_JOURNAL');
      lease = acquireLease(op.root, {
        beforeSave:
          op.kind === 'save'
            ? (identity) =>
                this.ledger.update(op.root, (state) => {
                  state.saveLease = identity;
                })
            : undefined,
        abandonedSave:
          op.kind === 'initialize'
            ? (previous) => {
                const state = this.ledger.read(op.root);
                const witness = state.saveLease;
                return (
                  !!witness &&
                  witness.ownerToken === previous.ownerToken &&
                  witness.pid === previous.pid &&
                  witness.processStartedAt === previous.processStartedAt &&
                  !(
                    state.plan ||
                    state.commit ||
                    state.transfer ||
                    state.upgrade ||
                    state.migration ||
                    state.push
                  ) &&
                  !existsSync(join(op.root, '.nexnote/sync-runtime/write.json'))
                );
              }
            : undefined,
        recovery:
          op.kind === 'recovery' ||
          replay ||
          recoveringPush ||
          !!migration ||
          !!transfer ||
          !!commit ||
          !!upgrade,
        expectedOwner:
          commit?.owner ??
          plan?.owner ??
          push?.owner ??
          migration?.owner ??
          transfer?.owner ??
          upgrade?.owner,
      });
    } catch (error) {
      this.observe({
        ...op,
        stage: 'blocked',
        code: error instanceof LeaseError ? error.code : 'LOCK_UNAVAILABLE',
      });
      throw error;
    }
    const owned = { ...op, ownerToken: lease.ownerToken };
    let success = false;
    let recorded = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      this.observe({ ...owned, stage: 'blocked', code: 'OPERATION_TIMEOUT' });
    }, this.timeoutMs);
    const assertHeld = () => {
      if (timedOut) throw new LeaseError('OPERATION_TIMEOUT');
      lease.assertHeld();
    };
    try {
      this.observe({ ...owned, stage: 'start' });
      try {
        if (
          op.kind !== 'recovery' &&
          op.kind !== 'resume-write' &&
          existsSync(join(op.root, '.nexnote/sync-runtime/write.json'))
        )
          throw new LeaseError('WRITE_RECOVERY_REQUIRED');
        if (!recoverCommit && op.kind !== 'resume-commit' && this.ledger.read(op.root).commit)
          throw new LeaseError('COMMIT_RECOVERY_REQUIRED');
        if (op.kind !== 'resume-migration' && this.ledger.read(op.root).migration)
          throw new LeaseError('MIGRATION_RECOVERY_REQUIRED');
        if (
          !['resume-upgrade', 'resume-write'].includes(op.kind) &&
          this.ledger.read(op.root).upgrade
        )
          throw new LeaseError('UPGRADE_RECOVERY_REQUIRED');
        if (op.kind !== 'resume-transfer' && this.ledger.read(op.root).transfer)
          throw new LeaseError('TRANSFER_RECOVERY_REQUIRED');
        const pendingCommit = recoverCommit && this.ledger.read(op.root).commit;
        if (recoverCommit && pendingCommit) {
          if (!expectedCommitOwner || pendingCommit.owner !== expectedCommitOwner)
            throw new LeaseError('UNVERIFIED_COMMIT');
          assertHeld();
          await recoverCommit({ ...owned, assertHeld });
          assertHeld();
          if (this.ledger.read(op.root).commit) throw new LeaseError('COMMIT_RECOVERY_REQUIRED');
        }
        if (op.kind === 'save') await this.beforeSave?.({ ...owned, assertHeld });
        const value = await work({ ...owned, assertHeld });
        assertHeld();
        success = true;
        return value;
      } finally {
        this.observe({ ...owned, stage: 'finish', code: success ? 'OK' : 'ERROR' });
        recorded = true;
      }
    } finally {
      clearTimeout(timer);
      lease.release(
        !timedOut &&
          recorded &&
          (![
            'recovery',
            'resume-write',
            'resume-push',
            'resume-migration',
            'resume-transfer',
            'resume-commit',
            'resume-upgrade',
          ].includes(op.kind) ||
            success),
        () => {
          if (
            this.ledger.read(op.root).plan?.owner === lease.ownerToken &&
            !existsSync(join(op.root, '.nexnote/sync-runtime/write.json')) &&
            success
          ) {
            this.ledger.update(op.root, (state) => {
              delete state.plan;
            });
          }
        },
      );
    }
  }
}
