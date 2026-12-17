import { proveTemplate, repairTemplate } from './template-recovery';
import { vaultIdentity } from '../sync/vault-identity';
import type { SyncDiagnostics } from '../sync/diagnostics';
import {
  deviceFiles,
  trackedDeviceFiles,
  protectDeviceFiles,
  restoreDeviceFiles,
  withDeviceFilesRemoved,
} from './config-migration';
import { preserveAndAbort } from './recovery';
import { AutoSyncScheduler, type ScheduleState } from '../sync/scheduler';
import { classifyRemoteFailure } from './remote-error';
import { confidenceOnly, isDerivedCommit } from './derived-commit';
import { WriteGate, type Change, digest, fingerprint } from '../sync/write-gate';
import { GitAdapter, TargetError } from './git-adapter';
import { VaultCoordinator, type Transaction } from '../sync/coordinator';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { simpleGit, type SimpleGit } from 'simple-git';
import { resolveInstalledGitRuntime, type GitRuntimeResolution } from './git-runtime';
import type { NetworkProxyDerivation } from '../settings/network-proxy';
import { isDocumentPath } from '../document/document-domain';
import { safeVaultPath } from '../vault/vault-manager';
import type {
  GitCommit,
  GitOperationResult,
  GitRemote,
  GitRestorePreview,
  GitStatus,
} from '@nexnote/shared';
import { tCurrent } from '@nexnote/shared';

const AUTO_PREFIX = 'nexnote:auto:';
const MANUAL_PREFIX = 'nexnote:manual:';
const RESTORE_PREFIX = 'nexnote:restore:';
const INITIAL_MESSAGE = () => tCurrent('git.service.initialMessage');
export const DEFAULT_DEBOUNCE_MS = 30_000;
export const MIN_COMMIT_INTERVAL_MS = 2_000;
/** 编辑器防抖窗口允许的最小/最大范围（用户配置受此约束）。 */
export const DEBOUNCE_RANGE_MS = { min: 500, max: 10 * 60_000 };
/** 校验并修正用户传入的 debounce 毫秒数（公开给 main IPC 与 settings 校验）。 */
export function normalizeDebounceMs(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_DEBOUNCE_MS;
  return Math.min(DEBOUNCE_RANGE_MS.max, Math.max(DEBOUNCE_RANGE_MS.min, Math.round(n)));
}

export interface GitCommitIdentity {
  name?: string | null;
  email?: string | null;
}

function normalizeCommitIdentityValue(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.includes('\u0000') || trimmed.includes('\n') || trimmed.includes('\r')
    ? ''
    : trimmed;
}

const OS_METADATA_FILES = ['.DS_Store', 'Thumbs.db', 'desktop.ini'] as const;

/**
 * 候选文件仍需校验所有冲突阶段和 Git 生成的工作树内容。
 */
export const SELF_RESOLVABLE_CONFLICT_FILES: readonly string[] = ['.gitignore'];
const OS_METADATA_FILES_LOWER = OS_METADATA_FILES.map((file) => file.toLowerCase());

export function isVaultSyncGuardedPath(file: string): boolean {
  // Git emits '/' separators on every platform; a backslash can be a literal
  // filename character on Unix, so do not reinterpret it as a directory here.
  // DEV-083/ADR-0016: `.nexnote/` 整目录默认 ignore，UI/config 状态不再跨设备同步。
  // DEV-100 例外：`.nexnote/metadata/` 下的文档 sidecar（format/来源溯源）随仓库同步，
  // 否则跨设备缺失 sidecar 会把 markdown 文档误判为块文档；其 tmp 写盘产物仍护栏。
  const normalized = file.replace(/^\.\//, '');
  const segments = normalized.toLowerCase().split('/');
  if (segments.some((segment) => OS_METADATA_FILES_LOWER.includes(segment))) return true;
  if (segments[0] === '.trash') return true;
  if (segments[0] !== '.nexnote') return false;
  if (normalized.toLowerCase().startsWith('.nexnote/metadata/')) {
    return (segments.at(-1) ?? '').includes('.tmp-');
  }
  return true;
}

export class GitServiceError extends Error {
  constructor(
    message: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'GitServiceError';
  }
}

export interface SyncEngineOptions {
  diagnostics?: SyncDiagnostics;
  coordinator?: VaultCoordinator;
  onSchedule?: (root: string, state: ScheduleState) => void;
  /** 生产默认使用 dugite 的嵌入式 Git；因安装损坏不可用时仅开发环境退回系统 Git。 */
  useSystemGit?: boolean;
  /**
   * 是否允许在 bundled Git 不可用时回退 PATH 系统 Git。
   * 应用入口以 !app.isPackaged 传入：开发 checkout（fresh install 下载失败/离线）可继续调试；
   * 打包产物默认 fail-closed，避免用户机静默依赖不确定的 PATH Git。
   */
  allowSystemGitFallback?: boolean;
  defaultDebounceMs?: number;
  minCommitIntervalMs?: number;
}

export interface SyncProgressEvent {
  phase: 'fetching' | 'rebasing' | 'merging' | 'pushing' | 'done' | 'error';
  message?: string;
}

export interface SyncOptions {
  automatic?: boolean;
  onStarted?: (id: string) => void;
  strategy: 'rebase' | 'merge';
  onProgress?: (event: SyncProgressEvent) => void;
}

/** DEV-073：一键同步 — fetch → 按策略合并 → push（仅当 ahead>0）。返回最新状态。 */
export interface SyncResult {
  message: string;
  status: GitStatus;
}

/** DEV-083：保留本地 ahead commits 并中止 rebase 的统计结果。 */
export interface PreserveLocalAbortResult {
  preservedHead: string;
  recoveryRef: string;
  replayStatus: 'not-needed' | 'completed' | 'blocked';
  message: string;
  root: string;
  /** 原始分支上不属于 rebase 目标的提交数。 */
  aheadCount: number;
  /** 实际写入恢复目录的 patch 文件数。 */
  exported: number;
  /** 成功回放的补丁数；中止 rebase 不需要回放。 */
  replayed: number;
  /** 无法回放的补丁文件名；中止 rebase 不会产生。 */
  failed: string[];
  /** 完整的备份目录，相对知识库根目录。 */
  recoveryDir: string;
}

export interface GitHistoryEvent {
  date: string;
  additions: number;
  deletions: number;
}

export interface GitFileHistory {
  commits: number;
  authors: number;
  firstCommitAt: string;
  lastCommitAt: string;
  events: GitHistoryEvent[];
}

export type GitFileHistoryIndex = Map<string, GitFileHistory>;

/**
 * Vault-scoped Git orchestration. This is deliberately the only main-process
 * module that invokes git: renderer code only receives typed IPC data.
 */
/**
 * 宿主 shell 可能遗留、且会触发 simple-git block-unsafe-operations 拦截的环境变量。
 * 这里只剥离 NexNote 内部 Git 操作用不到的：交互式编辑器、外部 diff/代理命令、
 * GIT_CONFIG_COUNT 环境配置注入。SSH 相关变量（GIT_SSH、GIT_SSH_COMMAND、
 * GIT_ASKPASS、SSH_ASKPASS）不剥离——vault 远程同步依赖用户的 SSH 配置，
 * 改由下方 unsafe 豁免放行。
 */
const GIT_HOST_ENV_STRIP_VARS = [
  'GIT_EDITOR',
  'GIT_SEQUENCE_EDITOR',
  'EDITOR',
  'GIT_PROXY_COMMAND',
  'GIT_EXTERNAL_DIFF',
  'GIT_CONFIG_COUNT',
] as const;

/** 剥离宿主遗留的交互式/外部工具变量，避免 simple-git 安全拦截阻断 vault 初始化。 */
export function sanitizeGitProcessEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const result = { ...env };
  for (const key of GIT_HOST_ENV_STRIP_VARS) delete result[key];
  return result;
}

export class SyncEngine {
  private root: string | null = null;
  private useSystemGit: boolean;
  private readonly allowSystemGitFallback: boolean;
  private systemFallbackWarned = false;
  private readonly defaultDebounceMs: number;
  private readonly minCommitIntervalMs: number;
  private commitDebounce: ReturnType<typeof setTimeout> | null = null;
  private lastCommitAt = 0;
  private statusListener: ((status: GitStatus) => void) | null = null;
  private commitListener: ((root: string, files: string[]) => void) | null = null;
  private syncProgressListener: ((event: SyncProgressEvent) => void) | null = null;
  /** 当前生效的自动提交防抖窗口。setDebounceMs 写入；fs handler 同步读它。 */
  private debounceMs: number;
  /** DEV-072：本进程生命周期内的网络代理配置；从 SettingsService 注入。 */
  private networkProxyEnv: NodeJS.ProcessEnv | null = null;
  private networkCliConfig: string[] | null = null;
  private networkProxyResolver: ((remoteUrl: string) => Promise<NetworkProxyDerivation>) | null =
    null;
  /** Optional Git identity for app-created commits; empty fields inherit Git config. */
  private commitIdentity: { name: string; email: string } = { name: '', email: '' };
  readonly scheduler: AutoSyncScheduler;
  private strategy: 'merge' | 'rebase' = 'rebase';

  /**
   * 分支绑定的上游远程；`branch.<name>.remote` 显式配置优先，
   * 其次解析 tracking（origin/main → origin），最后回退 origin。
   */
  private async branchRemote(git: SimpleGit, branch: string): Promise<string | null> {
    try {
      const configured = (await git.raw(['config', `branch.${branch}.remote`])).trim();
      if (configured) return configured;
    } catch {
      // no upstream configured; fall through to tracking/origin
    }
    const status = await git.status();
    if (status.tracking) {
      const slash = status.tracking.indexOf('/');
      if (slash > 0) return status.tracking.slice(0, slash);
    }
    const remotes = await git.getRemotes();
    return remotes.some((r) => r.name === 'origin') ? 'origin' : (remotes[0]?.name ?? null);
  }

  private readonly coordinator: VaultCoordinator;
  private derive?: (root: string) => Promise<Change[]>;
  private recordDerived?: (path: string, hash: string | null, operationId: string) => void;

  setDerivation(
    plan: (root: string) => Promise<Change[]>,
    record?: (path: string, hash: string | null, operationId: string) => void,
  ) {
    this.derive = plan;
    this.recordDerived = record;
  }

  async refreshDerived(root: string) {
    return this.coordinator.run(root, 'confidence', (tx) => this.applyDerived(tx));
  }

  private async applyDerived(tx: Transaction) {
    try {
      await this.commitDerived(tx);
    } catch (error) {
      if (error instanceof GitServiceError && error.code === 'LOCK_BLOCKED') throw error;
      throw new GitServiceError('DERIVED_WRITE_BLOCKED', 'DERIVED_WRITE_BLOCKED', { cause: error });
    }
  }

  private generation = 0;
  async verifySource(root: string, source: string) {
    if ((await this.git(root).raw(['rev-parse', '--verify', 'HEAD'])).trim() !== source)
      throw Error('SOURCE_DRIFT');
  }

  private async commitDerived(tx: Transaction) {
    this.assertEditorSafety(tx.root);
    const generation = this.generation;
    if (!this.derive || this.root !== tx.root) return;
    await this.coordinator.beforeSave?.(tx);
    const git = this.git(tx.root);
    if (!(await this.isRepository(tx.root))) return;
    const source = (await git.raw(['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim();
    if (!source) return;
    const subject = (await git.raw(['log', '-1', '--format=%s'])).trim();
    const pending = this.coordinator.ledger.read(tx.root).derived;
    if (await isDerivedCommit(git, source, subject)) {
      if (pending) {
        if (subject !== 'nexnote:derived:confidence ' + pending.source) throw Error('SOURCE_DRIFT');
        await this.verifyBatch(tx.root, new Map(pending.entries));
        this.coordinator.ledger.update(tx.root, (s) => {
          delete s.derived;
        });
      }
      return;
    }
    const verify = async () => {
      tx.assertHeld();
      await this.verifySource(tx.root, source);
      if (this.root !== tx.root || generation !== this.generation) throw Error('STALE_VAULT');
    };
    if (pending && pending.source !== source) throw Error('SOURCE_DRIFT');
    if (!pending) {
      const plan = await this.derive(tx.root);
      if (!plan.length) return;
      await verify();
      const changed = await git.status();
      if (
        changed.files.some(
          (f) =>
            !isVaultSyncGuardedPath(f.path) &&
            (isDocumentPath(f.path) || plan.some((p) => p.path === f.path)),
        )
      )
        throw Error('UNSTABLE_SOURCE');
      for (const entry of plan) {
        if (!entry.bytes || !/\.(md|markdown)$/i.test(entry.path))
          throw Error('INVALID_DERIVATION');
        const old = await fsp.readFile(await safeVaultPath(path.join(tx.root, entry.path)), 'utf8');
        if (!confidenceOnly(old, entry.bytes.toString('utf8'))) throw Error('INVALID_DERIVATION');
      }
      const gate = new WriteGate(this.coordinator, {
        source,
        checkSource: verify,
        onInstalled: (root, entry, id) =>
          this.recordDerived?.(path.join(root, entry.path), entry.expected, id),
      });
      await gate.apply(tx, plan);
    }
    await verify();
    const batch = this.coordinator.ledger.read(tx.root).derived;
    if (!batch || batch.source !== source) throw Error('SOURCE_DRIFT');
    const derived = new Map(batch.entries);
    await this.verifyBatch(tx.root, derived);
    const status = await git.status();
    if (status.files.some((f) => derived.has(f.path) && f.index !== ' '))
      throw Error('DERIVED_DRIFT');
    const message = 'nexnote:derived:confidence ' + source;
    await this.commit(tx, message, derived, verify);
    tx.assertHeld();
    const head = (await git.raw(['rev-parse', 'HEAD'])).trim();
    if (!(await isDerivedCommit(git, head, message))) throw Error('INVALID_DERIVATION');
    this.coordinator.ledger.update(tx.root, (s) => {
      delete s.derived;
    });
  }
  private readonly diagnostics?: SyncDiagnostics;
  constructor(options: SyncEngineOptions = {}) {
    this.diagnostics = options.diagnostics;
    this.coordinator = options.coordinator ?? new VaultCoordinator();
    this.scheduler = new AutoSyncScheduler(
      (start) =>
        this.sync({
          automatic: true,
          strategy: this.strategy,
          onStarted: start,
          onProgress: this.syncProgressListener ?? undefined,
        }),
      (state) => {
        if (!this.root) return;
        this.coordinator.schedules.update(this.root, (s) => {
          s.schedule = state;
        });
        options.onSchedule?.(this.root, state);
        this.publishRuntime();
      },
    );
    this.coordinator.beforeSave = async (tx) => {
      if (
        !(await fsp.lstat(path.join(tx.root, '.git')).catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') return null;
          throw e;
        }))
      )
        return;
      const git = this.git(tx.root);
      const gitDir = path.resolve(tx.root, (await git.raw(['rev-parse', '--git-dir'])).trim());
      const names = await fsp.readdir(gitDir);
      const markers = names.filter((f) =>
        [
          'rebase-apply',
          'rebase-merge',
          'MERGE_HEAD',
          'CHERRY_PICK_HEAD',
          'REVERT_HEAD',
          'sequencer',
          'index.lock',
        ].includes(f),
      );
      const unmerged = await git.raw(['ls-files', '-u', '-z']);
      if (!unmerged && markers.length === 1 && markers[0] === 'index.lock') {
        throw new GitServiceError('LOCK_BLOCKED', 'LOCK_BLOCKED');
      }
      if (markers.length || unmerged) {
        this.diagnostics?.detect(
          tx.root,
          'git-integration',
          'HEAD',
          unmerged ? 'UNMERGED_INDEX' : 'OPERATION_IN_PROGRESS',
          JSON.stringify({ markers, unmerged }),
          { operationId: tx.operationId, vaultGeneration: this.generation },
        );
        throw new GitServiceError('OPERATION_IN_PROGRESS', 'OPERATION_IN_PROGRESS');
      }
      tx.assertHeld();
    };
    this.coordinator.onQueued = (op) => {
      if (op.root === this.root && op.kind === 'save' && this.scheduler.state.phase === 'running')
        this.scheduler.trigger('write');
    };
    this.useSystemGit = options.useSystemGit ?? false;
    this.allowSystemGitFallback = options.allowSystemGitFallback ?? false;
    this.defaultDebounceMs = normalizeDebounceMs(options.defaultDebounceMs ?? DEFAULT_DEBOUNCE_MS);
    this.minCommitIntervalMs = options.minCommitIntervalMs ?? MIN_COMMIT_INTERVAL_MS;
    this.debounceMs = this.defaultDebounceMs;
  }

  setRoot(root: string | null): void {
    if (root) root = vaultIdentity(root);
    if (this.root !== root) {
      this.generation++;
      this.cachedStatus = undefined;
      this.stopAutoSync();
      this.cancelAutoCommit();
    }
    this.root = root;
  }

  setUseSystemGit(enabled: boolean): void {
    this.useSystemGit = enabled;
    this.systemFallbackWarned = false;
  }

  /** Apply the vault's optional user.name/user.email override to Git subprocesses. */
  setCommitIdentity(identity: GitCommitIdentity = {}): void {
    this.commitIdentity = {
      name: normalizeCommitIdentityValue(identity.name),
      email: normalizeCommitIdentityValue(identity.email),
    };
  }

  /** Legacy fixed derivation; production resolves proxy per remote URL below. */
  setNetworkProxy(input: { env: NodeJS.ProcessEnv | null; cliConfig: string[] | null }): void {
    this.networkProxyEnv = input.env;
    this.networkCliConfig = input.cliConfig;
  }

  /** Product-level resolver: select proxy per remote URL (including PAC/system exceptions). */
  setNetworkProxyResolver(
    resolver: ((remoteUrl: string) => Promise<NetworkProxyDerivation>) | null,
  ): void {
    this.networkProxyResolver = resolver;
  }

  /** DEV-073：注册同步进度事件监听。 */
  onSyncProgress(listener: ((event: SyncProgressEvent) => void) | null): void {
    this.syncProgressListener = listener;
  }

  configureAutoSync(intervalSec = 300, strategy: 'merge' | 'rebase' = 'rebase', restore = false) {
    if (!this.root) return;
    this.strategy = strategy;
    this.scheduler.configure(
      intervalSec,
      restore ? this.coordinator.schedules.read(this.root).schedule : undefined,
    );
  }

  async recheckBlocked() {
    const root = this.root;
    if (
      !root ||
      (this.scheduler.state.phase !== 'blocked' &&
        !this.hasPendingAutoCommit() &&
        !this.diagnostics?.open(root).some((i) => i.kind === 'git-integration'))
    )
      return;
    const generation = this.generation;
    await this.coordinator.run(root, 'verify-recovery', async (tx) => {
      if (this.root !== root || this.generation !== generation) throw Error('STALE_VAULT');
      if (this.hasPendingAutoCommit() && !(await this.hasPendingGitOperation(root))) {
        this.assertEditorSafety(root);
        await this.flushInside(tCurrent('git.service.autoSummarySavePage'), tx);
      }
      await this.verifyGitIncidents(tx, true);
    });
  }
  stopAutoSync() {
    this.scheduler.stop();
  }

  /** 实际生效的 Git 是否来自系统 PATH（含开发环境 payload 缺失的回退）。 */
  effectiveUsesSystemGit(): boolean {
    return (
      resolveInstalledGitRuntime({
        useSystemGit: this.useSystemGit,
        allowSystemFallback: this.allowSystemGitFallback,
      }).source === 'system'
    );
  }

  /** 读取当前自动提交防抖窗口。 */
  getDebounceMs(): number {
    return this.debounceMs;
  }

  /**
   * 设置自动提交防抖窗口（毫秒）。接受任意输入并通过 normalizeDebounceMs 收敛到合法区间，
   * 让 IPC handler 在校验失败时仍能稳定运行（返回修正后的值）。
   */
  setDebounceMs(input: number | unknown): number {
    const next = normalizeDebounceMs(input);
    this.debounceMs = next;
    return next;
  }

  /**
   * Register a listener notified whenever repository state meaningfully changes
   * (writes, commits, remote updates, sync, restore). Handlers use this to push
   * `git:statusChanged` to the renderer without each caller knowing about windows.
   */
  onStatusChanged(listener: ((status: GitStatus) => void) | null): void {
    this.statusListener = listener;
  }

  /** Confidence recalculates the pages touched by a completed local commit. */
  onCommitted(listener: ((root: string, files: string[]) => void) | null): void {
    this.commitListener = listener;
  }

  async isRepository(root: string, runtime?: GitRuntimeResolution): Promise<boolean> {
    try {
      // simple-git discovery walks upward; a vault nested inside another repository
      // must not accidentally operate on that parent repository.
      const topLevel = (await this.git(root, runtime).raw(['rev-parse', '--show-toplevel'])).trim();
      const [realTopLevel, realRoot] = await Promise.all([
        fsp.realpath(topLevel).catch(() => path.resolve(topLevel)),
        fsp.realpath(root).catch(() => path.resolve(root)),
      ]);
      return realTopLevel === realRoot;
    } catch {
      return false;
    }
  }

  async preflight(root: string, exclusive: boolean) {
    if (!exclusive) throw new GitServiceError('LEGACY_PROCESS', 'LEGACY_PROCESS');
    const safe = await safeVaultPath(root);
    const dotGit = await fsp.lstat(path.join(safe, '.git')).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (!dotGit) return { preserve: false };
    if (dotGit.isSymbolicLink()) throw new GitServiceError('INVALID_PATH', 'INVALID_PATH');
    const git = this.git(safe);
    const dir = await safeVaultPath(
      path.resolve(safe, (await git.raw(['rev-parse', '--git-dir'])).trim()),
    );
    const entries = await fsp.readdir(dir);
    if (entries.some((name) => name.endsWith('.lock')))
      throw new GitServiceError('GIT_LOCKED', 'GIT_LOCKED');
    const legacyRecovery = await fsp
      .lstat(path.join(safe, '.nexnote', '.rebase-recovery'))
      .catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
    if (legacyRecovery) this.diagnostics?.record(safe, { stage: 'legacy-recovery' });
    const residual = entries.filter((name) =>
      [
        'rebase-apply',
        'rebase-merge',
        'MERGE_HEAD',
        'CHERRY_PICK_HEAD',
        'REVERT_HEAD',
        'sequencer',
      ].includes(name),
    );
    const unmerged = await git.raw(['ls-files', '-u', '-z']);
    const status = await git.raw([
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '--no-renames',
      '-z',
      '--untracked-files=all',
    ]);
    const files = status.split('\0').filter(Boolean);
    const preserve = Boolean(
      residual.length ||
      unmerged ||
      files.some(
        (line) =>
          line.slice(3) === '.gitignore' ||
          line.slice(3) === '.nexnote/config.json' ||
          line.slice(3) === '.nexnote/layout.json',
      ),
    );
    if (residual.length || unmerged)
      this.diagnostics?.detect(
        safe,
        'git-integration',
        'HEAD',
        unmerged ? 'UNMERGED_INDEX' : 'RESIDUAL_OPERATION_STATE',
        JSON.stringify({ residual, unmerged }),
        { stage: 'preflight' },
      );
    return { preserve };
  }

  async initialize(root: string, tx?: Transaction): Promise<GitOperationResult> {
    const safe = await fsp.realpath(await safeVaultPath(root));
    if (!tx) return this.coordinator.run(safe, 'initialize', (ctx) => this.initialize(safe, ctx));
    if (tx.root !== safe) throw Error('STALE_VAULT');
    tx.assertHeld();
    const git = this.git(safe);
    if (!(await this.isRepository(safe))) await git.init();
    await this.ensureSyncGuard(safe, tx);
    await this.commit(tx, INITIAL_MESSAGE());
    const result = {
      message: tCurrent('git.service.initializeSuccess'),
      status: await this.statusFor(safe),
    };
    this.notifyStatus(result.status);
    return result;
  }

  /** fs write path calls this; it never commits synchronously on the editor hot path. */
  scheduleAutoCommit(
    summary = tCurrent('git.service.autoSummarySavePage'),
    debounceMs?: number,
  ): void {
    // Per-call overrides are subject to the same safety floor as persisted settings.
    const ms = debounceMs === undefined ? this.debounceMs : normalizeDebounceMs(debounceMs);
    this.cancelAutoCommit();
    this.commitDebounce = setTimeout(
      () => {
        void this.commitAuto(summary).catch(() =>
          this.notifyCurrentStatus().catch(() => undefined),
        );
      },
      Math.max(0, ms),
    );
  }

  cancelAutoCommit(): void {
    if (this.commitDebounce) clearTimeout(this.commitDebounce);
    this.commitDebounce = null;
  }

  /** 是否存在排队中的自动提交计时器（关窗/sync 前据此决定是否需要 flush）。 */
  hasPendingAutoCommit(): boolean {
    return (
      this.commitDebounce !== null ||
      !!(this.root && this.coordinator.ledger.read(this.root).pending.length)
    );
  }

  /**
   * 同步/退出前落地「待提交」的自动写入。
   * 没有待提交计时器时保持 no-op：工作区里其它来源的 dirty 仍由调用方按
   * WORKTREE_DIRTY 守卫处理，不在这里擅自替用户提交。
   */
  async flushPendingAutoCommit(
    summary = tCurrent('git.service.autoSummarySavePage'),
  ): Promise<void> {
    if (!this.hasPendingAutoCommit()) return;
    return this.coordinator.run(this.requireRoot(), 'flush', (tx) => this.flushInside(summary, tx));
  }

  private async flushInside(summary: string, tx: Transaction) {
    if (!this.hasPendingAutoCommit()) return;
    this.cancelAutoCommit();
    await this.commitInside(summary, { skipThrottle: true }, tx);
  }

  /** rebase/merge 进行中时，写路径（如二进制保存）不应在冲突状态上继续写盘。 */
  async operationInProgress(): Promise<boolean> {
    const root = this.root;
    if (!root) return false;
    return this.hasPendingGitOperation(root);
  }

  async commitAuto(
    summary = tCurrent('git.service.autoSummarySavePage'),
    options: { skipThrottle?: boolean } = {},
  ): Promise<void> {
    this.cancelAutoCommit();
    return this.coordinator.run(this.requireRoot(), 'auto-commit', (tx) =>
      this.commitInside(summary, options, tx),
    );
  }

  private async commitInside(
    summary: string,
    options: { skipThrottle?: boolean },
    tx: Transaction,
  ) {
    const root = this.requireRoot();
    // A paused rebase/merge must never receive another layout commit: doing so
    // is what scrambled the todo list and stacked unstaged changes on top of
    // the conflict. Surface status so the UI shows the rebase badge instead.
    if (await this.hasPendingGitOperation(root)) {
      await this.notifyCurrentStatus();
      // Keep the durable write batch until the next verified recovery or sync.
      return;
    }
    const wait = this.minCommitIntervalMs - (Date.now() - this.lastCommitAt);
    if (wait > 0 && options.skipThrottle !== true) {
      this.commitDebounce = setTimeout(
        () => void this.commitAuto(summary).catch(() => undefined),
        wait,
      );
      return;
    }
    const git = this.git(root);
    const status = await git.status();
    if (this.hasUnresolvedConflict(status) || (await this.hasConflictMarkers(root, status))) {
      await this.notifyCurrentStatus();
      return;
    }
    if (this.coordinator.ledger.read(root).derived) await this.applyDerived(tx);
    await this.commit(tx, `${AUTO_PREFIX} ${cleanSummary(summary)}`);
    await this.applyDerived(tx);
    await this.notifyCurrentStatus();
  }

  runDoctor<T>(root: string, action: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.coordinator.run(root, 'doctor', async (tx) => {
      const result = await action(tx);
      await this.verifyGitIncidents(tx, true);
      return result;
    });
  }

  async attemptRepair<T>(
    tx: Transaction,
    action: string,
    snapshot: string,
    execute: () => Promise<T>,
  ) {
    const record = (stage: 'started' | 'failed' | 'completed' | 'transient') =>
      this.diagnostics?.repair(tx.root, action, snapshot, stage, tx.operationId);
    tx.assertHeld();
    record('started');
    try {
      const result = await execute();
      tx.assertHeld();
      record('completed');
      return result;
    } catch (error) {
      const code = (error as { code?: string }).code ?? '';
      const kind = classifyRemoteFailure(error);
      record(
        kind === 'network' ||
          kind === 'auth' ||
          ['LOCK_BLOCKED', 'TARGET_DRIFT', 'REMOTE_MERGE_CONFLICT', 'OPERATION_TIMEOUT'].includes(
            code,
          )
          ? 'transient'
          : 'failed',
      );
      throw error;
    }
  }
  async integrate(tx: Transaction, mode: 'merge' | 'rebase', head: string, upstream: string) {
    const { root } = tx;
    if (tx.kind !== 'doctor' || root !== this.requireRoot()) throw Error('WRONG_TRANSACTION');
    tx.assertHeld();
    this.assertEditorSafety(root);
    const git = this.git(root);
    if ((await this.hasPendingGitOperation(root)) || (await git.raw(['ls-files', '-u', '-z'])))
      throw new TargetError('OPERATION_IN_PROGRESS');
    const adapter = new GitAdapter(git, tx);
    const target = await adapter.bind();
    const ledger = this.coordinator.ledger;
    ledger.update(root, (state) => {
      state.transfer = {
        version: 1,
        owner: tx.ownerToken!,
        operationId: tx.operationId,
        phase: mode,
        head,
        upstream,
        targetHash: createHash('sha256').update(JSON.stringify(target)).digest('hex'),
      };
    });
    try {
      await adapter.integrate(target, mode, head, upstream);
    } catch (error) {
      tx.assertHeld();
      const unmerged = await git.raw(['ls-files', '-u', '-z']);
      if (unmerged && (await this.hasPendingGitOperation(root))) {
        this.diagnostics?.detect(
          root,
          'git-integration',
          'HEAD',
          'REMOTE_MERGE_CONFLICT',
          JSON.stringify([head, upstream, mode, unmerged]),
          { operationId: tx.operationId, action: mode, vaultGeneration: this.generation },
        );
        throw new GitServiceError(
          tCurrent('git.doctor.issue.MERGE_CONFLICT'),
          'REMOTE_MERGE_CONFLICT',
        );
      }
      throw error;
    } finally {
      tx.assertHeld();
      ledger.update(root, (state) => {
        delete state.transfer;
      });
    }
  }

  private async verifyGitIncidents(tx: Transaction, resume: boolean): Promise<boolean> {
    const { root } = tx;
    const diagnostics = this.diagnostics;
    const gitIncidents = diagnostics?.open(root).filter((i) => i.kind === 'git-integration') ?? [];
    const phase = this.scheduler.state.phase;
    if (!gitIncidents.length && !resume && phase !== 'blocked' && phase !== 'backoff') return true;
    const status = await this.statusFor(root);
    if (
      !status.repository ||
      status.conflict ||
      status.rebaseInProgress ||
      status.changed ||
      !status.branch ||
      !status.remote ||
      (await this.hasGitDirEntry(root, 'index.lock'))
    )
      return false;
    const git = this.git(root);
    const adapter = new GitAdapter(git, tx);
    const target = await adapter.bind();
    const snapshot = await this.doctorFingerprint(root);
    if (
      !snapshot.headOid ||
      !snapshot.remoteOid ||
      snapshot.porcelain ||
      (await git.raw(['ls-files', '-u', '-z']))
    )
      return false;
    const counts = (
      await git.raw([
        'rev-list',
        '--left-right',
        '--count',
        snapshot.headOid + '...' + snapshot.remoteOid,
      ])
    ).trim();
    if (
      !/^\d+\s+\d+$/.test(counts) ||
      (await git.raw(['rev-parse', target.tracking])).trim() !== snapshot.remoteOid
    )
      return false;
    const diverged = counts.split(/\s+/).every((v) => Number(v) > 0);
    tx.assertHeld();
    const evidence = JSON.stringify(snapshot);
    if (diagnostics) {
      for (const i of gitIncidents) {
        if (i.code === 'DIVERGED' && diverged) continue;
        diagnostics.resolve(root, i.incidentId, evidence);
      }
      if (diverged && !diagnostics.open(root).some((i) => i.code === 'DIVERGED'))
        diagnostics.detect(root, 'git-integration', 'HEAD', 'DIVERGED', evidence, {
          operationId: tx.operationId,
          vaultGeneration: this.generation,
        });
    } else if (diverged) return false;
    if (diagnostics?.open(root).length) return false;
    this.scheduler.manualSuccess();
    if (resume && phase === 'blocked') {
      this.scheduler.trigger('retry');
    }
    return true;
  }
  private mutate<T>(
    root: string,
    kind: string,
    tx: Transaction | undefined,
    action: (context: Transaction) => Promise<T>,
  ) {
    if (!tx) return this.coordinator.run(root, kind, action);
    if (tx.kind !== 'doctor' || tx.root !== root) throw new Error('WRONG_TRANSACTION');
    tx.assertHeld();
    return action(tx);
  }

  async commitManual(
    message: string,
    tx?: Transaction,
    review?: Awaited<ReturnType<SyncEngine['doctorFingerprint']>>,
  ): Promise<GitOperationResult> {
    const root = this.requireRoot();
    return this.mutate(root, 'commitManual', tx, async (ctx) => {
      ctx.assertHeld();
      const text = cleanSummary(message);
      if (!text) throw new GitServiceError(tCurrent('git.service.EMPTY_MESSAGE'), 'EMPTY_MESSAGE');
      if (await this.hasPendingGitOperation(root)) {
        throw new GitServiceError(
          tCurrent('git.service.REBASE_IN_PROGRESS_COMMIT'),
          'REBASE_IN_PROGRESS',
        );
      }
      if (this.coordinator.ledger.read(root).derived) await this.applyDerived(ctx);
      if (review) {
        if (!tx || tx.kind !== 'doctor') throw Error('APPROVAL_REQUIRED');
        const lines = review.porcelain.split('\0').filter(Boolean);
        const staged = lines
          .filter((line) => line[0] !== ' ' && line[0] !== '?')
          .map((line) => line.slice(3));
        const batch = new Map<string, string | null>();
        for (const { path, sha256 } of review.files) {
          if (
            isVaultSyncGuardedPath(path) ||
            staged.some(
              (file) => file === path || file.startsWith(path + '/') || path.startsWith(file + '/'),
            )
          )
            continue;
          batch.set(path, sha256);
        }
        if (!batch.size)
          throw new GitServiceError('STAGED_REVIEW_REQUIRED', 'STAGED_REVIEW_REQUIRED');
        const ensureUnchanged = async () => {
          ctx.assertHeld();
          const next = await this.doctorFingerprint(root);
          if (
            next.headOid !== review.headOid ||
            next.targetDigest !== review.targetDigest ||
            next.porcelain !== review.porcelain ||
            JSON.stringify(next.files) !== JSON.stringify(review.files)
          )
            throw new GitServiceError('STATE_DRIFT', 'STATE_DRIFT');
        };
        await ensureUnchanged();
        await this.commit(ctx, MANUAL_PREFIX + ' ' + text, batch, ensureUnchanged);
        this.coordinator.ledger.update(root, (state) => {
          state.pending = state.pending.filter(([file]) => !batch.has(file));
        });
      } else await this.commit(ctx, MANUAL_PREFIX + ' ' + text);
      await this.applyDerived(ctx);
      const result = {
        message: tCurrent('git.service.manualCommitCreated'),
        status: await this.statusFor(root),
      };
      this.notifyStatus(result.status);
      return result;
    });
  }

  /** Only exact application templates and untouched Git conflict bytes qualify. */
  async resolveConflictAndContinue(tx?: Transaction): Promise<GitOperationResult> {
    const root = this.requireRoot();
    return this.mutate(root, 'resolveConflictAndContinue', tx, async (ctx) => {
      ctx.assertHeld();
      const git = this.git(root);
      const isRebase =
        Boolean(await this.resolveGitDirEntry(root, 'rebase-merge')) ||
        Boolean(await this.resolveGitDirEntry(root, 'rebase-apply'));
      const hasMerge = await this.hasGitDirEntry(root, 'MERGE_HEAD');
      if (!isRebase && !hasMerge)
        throw new GitServiceError(tCurrent('git.service.NO_OPERATION_RESOLVE'), 'NO_OPERATION');
      if (!isRebase)
        throw new GitServiceError(
          tCurrent('git.service.MERGE_CONFLICT_NOT_SELF_RESOLVABLE'),
          'CONFLICT_NOT_SELF_RESOLVABLE',
        );
      // 逐个 commit 解决：一个 rebase 可能停多次（每个 commit 一次）。
      // `rebase --continue` 必须有一个编辑器来沿用原提交信息；这里固定为 no-op(`true`)，
      // 不接受任何用户/模型输入，因此不会引入可注入的编辑器。
      const continueGit = this.git(
        root,
        this.resolveRuntime(),
        { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' },
        { unsafeEditor: true },
      );
      for (let step = 0; step < 50; step += 1) {
        const conflicted = await this.rawStatusPorcelain(root);
        if (conflicted.length === 0) {
          throw new GitServiceError(tCurrent('git.service.NO_CONFLICT_FILES'), 'NO_OPERATION');
        }
        const foreign = conflicted.filter(
          (file) => !SyncEngine.SELF_RESOLVABLE_CONFLICT_FILES.includes(file),
        );
        if (foreign.length > 0) {
          throw new GitServiceError(
            tCurrent('git.service.CONFLICT_FOREIGN_FILES', {
              files: foreign.join(tCurrent('git.service.fileSeparator')),
            }),
            'CONFLICT_NOT_SELF_RESOLVABLE',
          );
        }
        const proof = await this.templateProof(root);
        if (!proof)
          throw new GitServiceError(
            tCurrent('git.service.CONFLICT_FOREIGN_FILES', { files: '.gitignore' }),
            'CONFLICT_NOT_SELF_RESOLVABLE',
          );
        await repairTemplate(
          ctx,
          this.coordinator,
          git,
          proof,
          Buffer.from(SyncEngine.GITIGNORE_LINES.join('\n') + '\n'),
        );
        try {
          await continueGit.raw(['rebase', '--continue']);
        } catch (error) {
          ctx.assertHeld();
          if ((await this.rawStatusPorcelain(root)).length) continue;
          throw new GitServiceError(
            tCurrent('git.service.CONFLICT_CONTINUE_FAILED', { message: errorMessage(error) }),
            'CONFLICT_CONTINUE_FAILED',
          );
        }
        if (
          !(await this.resolveGitDirEntry(root, 'rebase-merge')) &&
          !(await this.resolveGitDirEntry(root, 'rebase-apply'))
        ) {
          return this.notified({ message: tCurrent('git.service.resolveConflictSuccess'), root });
        }
      }
      throw new GitServiceError(
        tCurrent('git.service.REBASE_STEP_LIMIT'),
        'CONFLICT_CONTINUE_FAILED',
      );
    });
  }

  private templateProof(root: string) {
    return proveTemplate(root, this.git(root), [
      SyncEngine.GITIGNORE_LINES,
      SyncEngine.LEGACY_ADR0016_FULL_IGNORE_LINES,
      SyncEngine.LEGACY_ADR0003_FULL_IGNORE_LINES,
      SyncEngine.LEGACY_ADR0003_IGNORE_LINES,
      SyncEngine.LEGACY_GITIGNORE_ALLOWLIST_LINES,
    ]).catch(() => null);
  }
  async canRepairTemplate(root: string) {
    return (
      Boolean(await this.resolveGitDirEntry(root, 'rebase-merge')) &&
      Boolean(await this.templateProof(root))
    );
  }

  /**
   * 备份原始分支上相对 rebase 目标的本地提交，再中止 rebase。
   * `orig-head` 是 rebase 前的分支 HEAD；`git rebase --abort` 本身会恢复它。
   */
  async preserveLocalAndAbortRebaseOrMerge(tx?: Transaction): Promise<PreserveLocalAbortResult> {
    const root = this.requireRoot();
    return this.mutate(root, 'preserveLocalAndAbortRebaseOrMerge', tx, async (ctx) => {
      ctx.assertHeld();
      const git = this.git(root);
      const rebaseMergeDir = await this.resolveGitDirEntry(root, 'rebase-merge');
      const rebaseApplyDir = await this.resolveGitDirEntry(root, 'rebase-apply');
      const isRebase = Boolean(rebaseMergeDir) || Boolean(rebaseApplyDir);
      const hasMerge = await this.hasGitDirEntry(root, 'MERGE_HEAD');
      if (!isRebase && !hasMerge) {
        throw new GitServiceError(tCurrent('git.service.NO_OPERATION_PRESERVE'), 'NO_OPERATION');
      }

      let originalHead: string;
      let onto: string;
      if (isRebase) {
        const rebaseDir = rebaseMergeDir ?? rebaseApplyDir!;
        originalHead = (await fsp.readFile(path.join(rebaseDir, 'orig-head'), 'utf8')).trim();
        onto = (await fsp.readFile(path.join(rebaseDir, 'onto'), 'utf8')).trim();
      } else {
        originalHead = (await git.raw(['rev-parse', 'HEAD'])).trim();
        onto = (await git.raw(['rev-parse', 'MERGE_HEAD'])).trim();
      }
      try {
        const result = await preserveAndAbort(
          ctx,
          git,
          isRebase ? 'rebase' : 'merge',
          originalHead,
          onto,
        );
        return {
          ...result,
          message: tCurrent('git.service.preserveAbortSuccess', { count: result.aheadCount }),
        };
      } catch (error) {
        throw new GitServiceError(
          tCurrent('git.service.PRESERVE_LOCAL_FAILED', { message: errorMessage(error) }),
          'PRESERVE_LOCAL_FAILED',
          { cause: error },
        );
      }
    });
  }

  /** 返回存在的 `{git-dir}/{name}` 的完整路径。 */
  private async resolveGitDirEntry(root: string, name: string): Promise<string | null> {
    const git = this.git(root);
    const gitDirRaw = await git.raw(['rev-parse', '--git-dir']).catch(() => '');
    const gitDir = gitDirRaw.trim();
    if (!gitDir) return null;
    const base = path.isAbsolute(gitDir) ? gitDir : path.join(root, gitDir);
    const entry = path.join(base, name);
    try {
      await fsp.access(entry);
      return entry;
    } catch {
      return null;
    }
  }

  private async hasGitDirEntry(root: string, name: string): Promise<boolean> {
    const git = this.git(root);
    const gitDirRaw = await git.raw(['rev-parse', '--git-dir']).catch(() => '');
    const gitDir = gitDirRaw.trim();
    if (!gitDir) return false;
    const base = path.isAbsolute(gitDir) ? gitDir : path.join(root, gitDir);
    return fsp
      .access(path.join(base, name))
      .then(() => true)
      .catch(() => false);
  }

  private cachedStatus?: GitStatus;
  private runtime(root: string): GitStatus['runtime'] {
    const { phase, operationId, code, retries, dueAt } = this.scheduler.state;
    const incidents = (this.diagnostics?.open(root) ?? []).map(
      ({ kind, phase, code, incidentId, dismissed }) => ({
        incidentId,
        dismissed,
        kind,
        phase,
        code,
      }),
    );
    return {
      phase: incidents.length && phase !== 'paused' ? 'blocked' : phase,
      operationId,
      code: incidents[0]?.code ?? code,
      retries,
      dueAt,
      ...this.coordinator.queueStats(root),
      lastSuccessAt: this.coordinator.schedules.read(root).lastSuccessAt,
      incidents,
    };
  }
  private publishRuntime() {
    if (this.root && this.cachedStatus)
      this.notifyStatus({ ...this.cachedStatus, runtime: this.runtime(this.root) });
  }
  async status(): Promise<GitStatus> {
    return this.statusFor(this.requireRoot());
  }

  /** Content-bound, read-only fingerprint for Git doctor ticket TOCTOU checks. */
  async doctorFingerprint(root: string): Promise<{
    headOid: string | null;
    remoteOid: string | null;
    targetDigest?: string;
    stableDigest?: string;
    porcelain: string;
    files: Array<{ path: string; sha256: string | null }>;
  }> {
    const runtime = this.resolveRuntime();
    const git = this.git(root, runtime);
    if (!(await this.isRepository(root, runtime)))
      return { headOid: null, remoteOid: null, porcelain: '', files: [] };
    const headOid = (await git.revparse('HEAD').catch(() => '')).trim() || null;
    const remoteOid = (await git.revparse('@{u}').catch(() => '')).trim() || null;
    const refs = await git.raw([
      'for-each-ref',
      '--format=%(refname) %(upstream) %(upstream:remotename) %(upstream:remoteref)',
      'refs/heads',
    ]);
    const gitDir = path.resolve(root, (await git.raw(['rev-parse', '--git-dir'])).trim());
    const markers = [];
    for (const marker of [
      'MERGE_HEAD',
      'ORIG_HEAD',
      'AUTO_MERGE',
      'REBASE_HEAD',
      'rebase-merge/orig-head',
      'rebase-merge/onto',
      'rebase-merge/git-rebase-todo',
      'rebase-merge/stopped-sha',
      'rebase-apply/orig-head',
      'rebase-apply/onto',
      'index.lock',
    ]) {
      markers.push(await fingerprint(await safeVaultPath(path.join(gitDir, marker))));
    }
    const stableDigest = createHash('sha256')
      .update(JSON.stringify([markers, await git.raw(['ls-files', '--stage', '-z'])]))
      .update(refs)
      .update(JSON.stringify(await git.getRemotes(true)))
      .digest('hex');
    const porcelain = await git.raw([
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
      '--no-renames',
      '-z',
    ]);
    const files = [];
    for (const line of porcelain.split('\0').filter(Boolean)) {
      const file = line.slice(3);
      files.push({
        path: file,
        sha256: await fingerprint(await safeVaultPath(path.join(root, file))),
      });
    }
    const targetDigest = createHash('sha256')
      .update(stableDigest + ':' + this.generation)
      .digest('hex');
    return { headOid, remoteOid, targetDigest, stableDigest, porcelain, files };
  }

  /** Doctor 只读获取 porcelain 冲突文件列表；不暴露 git 命令给 renderer。 */
  async rawStatusPorcelain(root: string): Promise<string[]> {
    const output = await this.git(root).raw(['status', '--porcelain=v1', '-z']);
    const files: string[] = [];
    for (const item of output.split('\0')) {
      if (!item || item.length < 4) continue;
      const value = item.slice(3).replace(/\\/g, '/');
      if (item[0] === 'U' || item[1] === 'U' || item.startsWith('AA ') || item.startsWith('DD '))
        files.push(value);
    }
    return [...new Set(files)];
  }

  async statusFor(root: string): Promise<GitStatus> {
    const runtime = this.resolveRuntime();
    const git = this.git(root, runtime);
    if (!(await this.isRepository(root, runtime))) {
      return {
        repository: false,
        branch: null,
        changed: 0,
        ahead: 0,
        behind: 0,
        remote: null,
        conflict: false,
        rebaseInProgress: false,
        usingSystemGit: runtime.source === 'system',
      };
    }
    const status = await git.status();
    const remote = status.current ? await this.branchRemote(git, status.current) : null;
    const rebaseInProgress = await this.hasPendingGitOperation(root, true);
    const conflict =
      this.hasUnresolvedConflict(status) ||
      (await this.hasConflictMarkers(root, status)) ||
      (!rebaseInProgress && (await this.hasPendingGitOperation(root)));
    const result: GitStatus = {
      ...(root === this.root && this.diagnostics ? { runtime: this.runtime(root) } : {}),
      repository: true,
      branch: status.current || null,
      changed: status.files.length,
      ahead: status.ahead,
      behind: status.behind,
      remote,
      conflict,
      rebaseInProgress,
      usingSystemGit: runtime.source === 'system',
    };
    if (root === this.root) this.cachedStatus = result;
    return result;
  }

  async timeline(file?: string, limit = 100): Promise<GitCommit[]> {
    const root = this.requireRoot();
    const git = this.git(root);
    const logs = await git.log({
      '--max-count': Math.max(1, Math.min(limit, 500)),
      ...(file ? { file: this.requireVaultPath(file) } : {}),
    });
    const head = await git.revparse('HEAD');
    return logs.all.map((entry) => ({
      hash: entry.hash,
      shortHash: entry.hash.slice(0, 8),
      author: entry.author_name,
      authorEmail: entry.author_email,
      date: entry.date,
      message: entry.message,
      kind: commitKind(entry.message),
      isHead: entry.hash === head,
    }));
  }

  /**
   * One batched Git traversal for the confidence engine. Per-file `git log`
   * would turn a 1,000-page vault into 1,000 processes and miss the <10s target.
   */
  async confidenceHistory(): Promise<GitFileHistoryIndex> {
    const root = this.requireRoot();
    if (!(await this.isRepository(root))) return new Map();
    const git = this.git(root);
    const output = await git.raw([
      '-c',
      'core.quotepath=false',
      'log',
      '--all',
      '--numstat',
      '--format=%x1e%H%x1f%aI%x1f%an%x1f%ae%x1f%s',
    ]);
    const histories = new Map<string, GitFileHistory & { authorSet: Set<string> }>();
    let commit: { hash: string; date: string; author: string } | null = null;
    for (const line of output.split(/\r?\n/)) {
      if (line.startsWith('\u001e')) {
        const [hash, date, authorName, authorEmail, subject] = line.slice(1).split('\u001f');
        commit =
          hash && !(await isDerivedCommit(git, hash, subject ?? ''))
            ? { hash, date: date ?? '', author: `${authorName ?? ''} <${authorEmail ?? ''}>` }
            : null;
        continue;
      }
      const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line);
      if (!commit || !match) continue;
      const filePath = normalizeNumstatPath(match[3] ?? '');
      if (!isDocumentPath(filePath) || filePath.startsWith('.nexnote/')) continue;
      let history = histories.get(filePath);
      if (!history) {
        history = {
          commits: 0,
          authors: 0,
          firstCommitAt: commit.date,
          lastCommitAt: commit.date,
          events: [],
          authorSet: new Set(),
        };
        histories.set(filePath, history);
      }
      history.authorSet.add(commit.author);
      history.events.push({
        date: commit.date,
        additions: match[1] === '-' ? 0 : Number(match[1]),
        deletions: match[2] === '-' ? 0 : Number(match[2]),
      });
    }
    const result: GitFileHistoryIndex = new Map();
    for (const [filePath, history] of histories) {
      const events = [...history.events].sort(
        (left, right) => Date.parse(right.date) - Date.parse(left.date),
      );
      result.set(filePath, {
        commits: events.length,
        authors: history.authorSet.size,
        firstCommitAt: events.at(-1)?.date ?? history.firstCommitAt,
        lastCommitAt: events[0]?.date ?? history.lastCommitAt,
        events,
      });
    }
    return result;
  }

  async addRemote(name: string, url: string): Promise<GitOperationResult> {
    const root = this.requireRoot();
    return this.coordinator.run(root, 'addRemote', async () => {
      if (!/^[A-Za-z][A-Za-z0-9._-]*$/.test(name))
        throw new GitServiceError(tCurrent('git.service.INVALID_REMOTE_NAME'), 'INVALID_REMOTE');
      if (!url.trim())
        throw new GitServiceError(tCurrent('git.service.EMPTY_REMOTE_URL'), 'INVALID_REMOTE');
      const git = this.git(root);
      // Preflight against the URL before touching repository state: a failed
      // check must not leave a newly-added remote or an overwritten URL behind.
      try {
        const networkGit = await this.gitForNetwork(root, url);
        await networkGit.raw(['ls-remote', '--heads', url]);
      } catch (error) {
        await this.notifyCurrentStatus();
        throw new GitServiceError(
          tCurrent('git.service.REMOTE_AUTH_FAILED', {
            message: sanitizeRemoteText(errorMessage(error)),
          }),
          'REMOTE_AUTH_FAILED',
        );
      }
      const remotes = await git.getRemotes();
      if (remotes.some((remote) => remote.name === name)) await git.remote(['set-url', name, url]);
      else await git.addRemote(name, url);
      const result = {
        message: tCurrent('git.service.remoteVerified', { name }),
        status: await this.statusFor(root),
      };
      this.notifyStatus(result.status);
      return result;
    });
  }

  async remotes(): Promise<GitRemote[]> {
    const remotes = await this.git(this.requireRoot()).getRemotes(true);
    return remotes.map((remote) => ({
      name: remote.name,
      fetchUrl: sanitizeRemoteText(remote.refs.fetch),
      pushUrl: sanitizeRemoteText(remote.refs.push),
    }));
  }

  async pull(_input: { force?: boolean } = {}, tx?: Transaction): Promise<GitOperationResult> {
    const root = this.requireRoot();
    return this.mutate(root, 'pull', tx, (ctx) => this.transfer(ctx, 'pull'));
  }

  async push(tx?: Transaction): Promise<GitOperationResult> {
    const root = this.requireRoot();
    return this.mutate(root, 'push', tx, (ctx) => this.transfer(ctx, 'push'));
  }

  private assertEditorSafety(root: string) {
    if (this.diagnostics?.open(root).some((i) => i.kind !== 'git-integration'))
      throw new GitServiceError('EDITOR_CONFLICT', 'EDITOR_CONFLICT');
  }

  async editorIncident(file: string, kind: 'external-edit' | 'binary-editor', verified?: string) {
    const root = this.requireRoot();
    const generation = this.generation;
    const relative = this.requireVaultPath(file);
    const pathHash = createHash('sha256').update(relative).digest('hex');
    const diagnostics = this.diagnostics;
    if (!diagnostics) throw Error('DIAGNOSTICS_UNAVAILABLE');
    return this.coordinator.run(root, 'editor-conflict', async (tx) => {
      if (generation !== this.generation || this.root !== root) throw Error('STALE_VAULT');
      const target = await safeVaultPath(path.join(root, relative));
      const actual = await fingerprint(target);
      if (!verified) {
        diagnostics.detect(
          root,
          kind,
          relative,
          kind === 'binary-editor' ? 'BINARY_CONFLICT' : 'WRITE_DRIFT',
          actual ?? 'missing',
          { operationId: tx.operationId, vaultGeneration: generation },
        );
        this.publishRuntime();
        return;
      }
      if (verified !== (actual ?? 'missing'))
        throw new GitServiceError('WRITE_DRIFT', 'WRITE_DRIFT');
      const affected = diagnostics
        .open(root)
        .filter((i) => i.kind === kind && i.pathHash === pathHash);
      if (!affected.length) return;
      if (await this.hasPendingGitOperation(root)) throw Error('OPERATION_IN_PROGRESS');
      tx.assertHeld();
      this.registerWrites(root, [{ path: relative, sha256: actual }]);
      for (const i of affected) diagnostics.resolve(root, i.incidentId, actual ?? 'missing');
      this.publishRuntime();
      if (!diagnostics.open(root).length) {
        this.scheduler.manualSuccess();
        this.scheduler.trigger('retry');
      }
    });
  }

  private async finishUpgrade(tx: Transaction) {
    const { root } = tx;
    const ledger = this.coordinator.ledger;
    const plan = ledger.read(root).upgrade;
    if (!plan || plan.version !== 1 || plan.files.some((file) => !deviceFiles.includes(file)))
      throw new TargetError('INVALID_MIGRATION');
    const update = () => {
      tx.assertHeld();
      ledger.update(root, (state) => {
        state.upgrade = { ...plan, owner: tx.ownerToken! };
      });
    };
    update();
    const git = this.git(root);
    const head = (await git.raw(['rev-parse', 'HEAD'])).trim();
    const binding = await new GitAdapter(git, tx).bind();
    const index = await git.raw(['ls-files', '--stage', '-z']);
    const priorIndex = digest(Buffer.from(index)) === plan.index;
    const current = await fingerprint(await safeVaultPath(path.join(root, '.gitignore')));
    if (
      digest(Buffer.from(JSON.stringify(binding))) !== plan.binding ||
      (await this.hasPendingGitOperation(root)) ||
      (await this.hasGitDirEntry(root, 'index.lock')) ||
      (current !== plan.ignore && current !== plan.rules)
    )
      throw new TargetError('MIGRATION_DRIFT');
    if (!plan.backups) {
      if (head !== plan.head || !priorIndex || current !== plan.ignore)
        throw new TargetError('MIGRATION_DRIFT');
      plan.operationId = tx.operationId;
      plan.backups = await protectDeviceFiles(tx, git, plan.files);
      update();
    }
    const dir = await safeVaultPath(
      path.join(root, '.nexnote', 'sync-runtime', 'migration-' + plan.operationId),
    );
    for (const item of plan.backups) {
      if (
        (await fingerprint(await safeVaultPath(path.join(root, item.file)))) !== item.original ||
        (await fingerprint(path.join(dir, item.slot + '.copy'))) !== item.original ||
        (await fingerprint(path.join(dir, item.slot + '.staged'))) !== item.staged
      )
        throw new TargetError('MIGRATION_DRIFT');
    }
    if (head === plan.head) {
      if (!priorIndex) throw new TargetError('MIGRATION_DRIFT');
      if (current === plan.ignore) {
        await this.writeDefaultGitignore(root, tx, false, (hash) => {
          plan.rules = hash;
          update();
        });
      }
      const rules = await fingerprint(path.join(root, '.gitignore'));
      if (!rules || rules !== (plan.rules ?? plan.ignore)) throw new TargetError('MIGRATION_DRIFT');
      plan.rules = rules;
      update();
      await this.commit(
        tx,
        'nexnote: migrate device-local settings',
        new Map([['.gitignore', rules]]),
        async (tree) => {
          await this.verifySource(root, plan.head);
          if ((await git.raw(['ls-files', '--stage', '-z'])) !== index)
            throw new TargetError('INDEX_DRIFT');
          plan.tree = tree;
          update();
        },
        plan.files,
      );
    } else {
      if (
        !plan.tree ||
        current !== plan.rules ||
        (await git.raw(['rev-parse', 'HEAD^{tree}'])).trim() !== plan.tree ||
        (await git.raw(['rev-parse', 'HEAD^'])).trim() !== plan.head
      )
        throw new TargetError('MIGRATION_DRIFT');
      if (priorIndex) {
        const temp = await fsp.mkdtemp(path.join(tmpdir(), 'nexnote-upgrade-'));
        try {
          tx.assertHeld();
          await this.alignIndex(root, git, index, [...plan.files, '.gitignore'], temp);
        } finally {
          await fsp.rm(temp, { recursive: true, force: true });
        }
      }
    }
    if (
      (await git.raw(['diff', '--cached', '--name-only', '-z'])) ||
      (await trackedDeviceFiles(git)).length
    )
      throw new TargetError('MIGRATION_DRIFT');
    tx.assertHeld();
    this.diagnostics?.record(root, {
      stage: 'upgrade-verified',
      operationId: tx.operationId,
      parentOperationId: plan.operationId,
      snapshot: plan.tree,
    });
    ledger.update(root, (state) => {
      delete state.upgrade;
      delete state.plan;
    });
  }
  async resumeCommit(root: string) {
    const ledger = this.coordinator.ledger;
    if (!ledger.read(root).commit) return;
    await this.coordinator.resume(root, 'commit', (tx) => this.recoverCommit(tx));
  }

  private async recoverCommit(tx: Transaction) {
    const { root } = tx;
    const ledger = this.coordinator.ledger;
    const plan = ledger.read(root).commit;
    if (plan?.version !== 1 || !plan.paths.length || (await this.hasPendingGitOperation(root)))
      throw new TargetError('UNVERIFIED_COMMIT');
    plan.owner = tx.ownerToken!;
    ledger.update(root, (state) => {
      state.commit = plan;
    });
    const git = this.git(root);
    const branch = (await git.raw(['symbolic-ref', 'HEAD'])).trim();
    if (branch !== plan.branch) throw new TargetError('TARGET_DRIFT');
    const head = (await git.raw(['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim();
    const index = await git.raw(['ls-files', '--stage', '-z']);
    const unchanged = digest(Buffer.from(index)) === plan.index;
    if (head === plan.head) {
      if (!unchanged) throw new TargetError('INDEX_DRIFT');
    } else {
      const actual = (await git.raw(['log', '-1', '--format=%T %P', 'HEAD'])).trim();
      if (actual !== [plan.tree, plan.head].join(' ').trim()) throw new TargetError('TARGET_DRIFT');
      if (unchanged) {
        const temp = await fsp.mkdtemp(path.join(tmpdir(), 'nexnote-resume-index-'));
        try {
          tx.assertHeld();
          await this.alignIndex(root, git, index, plan.paths, temp);
        } finally {
          await fsp.rm(temp, { recursive: true, force: true });
        }
      }
      const changed = (
        await git.raw(['diff', '--cached', '--no-renames', '--name-only', '-z'])
      ).split('\0');
      if (plan.paths.some((p) => changed.includes(p))) throw new TargetError('INDEX_DRIFT');
    }
    tx.assertHeld();
    ledger.update(root, (state) => {
      if (head !== plan.head) {
        const consumed = new Map(plan.consume);
        state.pending = state.pending.filter(([file, sha]) => consumed.get(file) !== sha);
      }
      delete state.commit;
    });
  }

  async resumeMigration(root: string) {
    const state = this.coordinator.ledger.read(root);
    if (state.upgrade) {
      if (state.plan) await new WriteGate(this.coordinator).resume(root);
      await this.coordinator.resume(root, 'upgrade', (tx) => this.finishUpgrade(tx));
    }
    if (this.coordinator.ledger.read(root).migration)
      await this.coordinator.resume(root, 'migration', (tx) =>
        restoreDeviceFiles(tx, this.coordinator.ledger),
      );
  }

  async resumeTransfer(root: string) {
    if (!this.coordinator.ledger.read(root).transfer) return;
    await this.coordinator.resume(root, 'transfer', async (tx) => {
      const ledger = this.coordinator.ledger;
      const plan = ledger.read(root).transfer;
      if (
        !plan ||
        plan.version !== 1 ||
        !['fetch', 'integrate', 'merge', 'rebase'].includes(plan.phase)
      )
        throw new TargetError('UNVERIFIED_TRANSFER');
      ledger.update(root, (state) => {
        state.transfer = { ...plan, owner: tx.ownerToken! };
      });
      const git = this.git(root);
      const adapter = new GitAdapter(git, tx, (url) => this.gitForNetwork(root, url));
      const explicit = plan.phase === 'merge' || plan.phase === 'rebase';
      if (explicit && (await this.hasPendingGitOperation(root))) {
        const ref = 'refs/nexnote/recovery/' + plan.operationId;
        const original = (await git.raw(['rev-parse', '--verify', ref])).trim();
        const rebase =
          (await this.resolveGitDirEntry(root, 'rebase-merge')) ??
          (await this.resolveGitDirEntry(root, 'rebase-apply'));
        const from = rebase
          ? (await fsp.readFile(path.join(rebase, 'orig-head'), 'utf8')).trim()
          : (await git.raw(['rev-parse', 'HEAD'])).trim();
        const onto = rebase
          ? (await fsp.readFile(path.join(rebase, 'onto'), 'utf8')).trim()
          : (await git.raw(['rev-parse', 'MERGE_HEAD'])).trim();
        if (
          (plan.phase === 'rebase') !== Boolean(rebase) ||
          original !== plan.head ||
          from !== original ||
          onto !== plan.upstream ||
          (await this.hasGitDirEntry(root, 'index.lock'))
        )
          throw new TargetError('TRANSFER_DRIFT');
        tx.assertHeld();
        const unmerged = await git.raw(['ls-files', '-u', '-z']);
        this.diagnostics?.detect(
          root,
          'git-integration',
          'HEAD',
          unmerged ? 'REMOTE_MERGE_CONFLICT' : 'RESIDUAL_OPERATION_STATE',
          JSON.stringify([from, onto, plan.phase, unmerged]),
          { operationId: tx.operationId, parentOperationId: plan.operationId },
        );
        ledger.update(root, (state) => {
          delete state.transfer;
        });
        return;
      }
      const target = await adapter.bind();
      const head = (await git.raw(['rev-parse', 'HEAD'])).trim();
      const upstream = (await git.raw(['rev-parse', target.tracking])).trim();
      if (
        createHash('sha256').update(JSON.stringify(target)).digest('hex') !== plan.targetHash ||
        (await this.hasPendingGitOperation(root)) ||
        (await this.hasGitDirEntry(root, 'index.lock')) ||
        (await git.raw(['--no-optional-locks', 'status', '--porcelain=v1', '-z'])) ||
        (plan.phase === 'integrate' && plan.upstream !== upstream) ||
        (!explicit && head !== plan.head && (plan.phase !== 'integrate' || head !== upstream))
      )
        throw new TargetError('TRANSFER_DRIFT');
      if (explicit && head !== plan.head) {
        if (
          plan.upstream !== upstream ||
          (
            await git.raw(['rev-parse', '--verify', 'refs/nexnote/recovery/' + plan.operationId])
          ).trim() !== plan.head
        )
          throw new TargetError('TRANSFER_DRIFT');
        await git.raw(['merge-base', '--is-ancestor', upstream, head]);
      }
      if (head !== plan.head && plan.phase !== 'rebase')
        await git.raw(['merge-base', '--is-ancestor', plan.head, head]);
      tx.assertHeld();
      this.diagnostics?.record(root, {
        stage: 'transfer-recovered',
        phase: plan.phase,
        operationId: tx.operationId,
        parentOperationId: plan.operationId,
      });
      ledger.update(root, (s) => {
        delete s.transfer;
      });
    });
  }
  async resumePush(root: string) {
    if (!this.coordinator.ledger.read(root).push) return;
    await this.coordinator.resume(root, 'push', async (tx) => {
      const prior = this.coordinator.ledger.read(root).push;
      if (!prior) throw new TargetError('PUSH_UNVERIFIED');
      this.coordinator.ledger.update(root, (state) => {
        state.push = { ...prior, owner: tx.ownerToken! };
      });
      const git = this.git(root);
      if (
        (await this.hasPendingGitOperation(root)) ||
        (await this.hasGitDirEntry(root, 'index.lock'))
      )
        throw new TargetError('OPERATION_IN_PROGRESS');
      const adapter = new GitAdapter(git, tx);
      const target = await adapter.bind();
      if (createHash('sha256').update(JSON.stringify(target)).digest('hex') !== prior.targetHash)
        throw new TargetError('TARGET_DRIFT');
      const local = (await git.raw(['rev-parse', 'HEAD'])).trim();
      if ((await git.raw(['merge-base', local, prior.head])).trim() !== prior.head)
        throw new TargetError('PUSH_UNVERIFIED');
      // Leave the pending push intact. The next automatic or manual transaction
      // fetches the pinned branch before deciding whether any push is needed.
    });
  }

  async sync(options: SyncOptions): Promise<SyncResult> {
    const root = this.requireRoot();
    const result = await this.coordinator.runSync(
      root,
      options.automatic ? 'auto-sync' : 'sync',
      (tx) => this.recoverCommit(tx),
      (ctx) => {
        options.onStarted?.(ctx.operationId);
        return this.transfer(ctx, 'sync', options);
      },
    );
    if (!options.automatic && this.root === root) this.scheduler.manualSuccess();
    return result;
  }

  private async transfer(
    tx: Transaction,
    action: 'sync' | 'pull' | 'push',
    options?: SyncOptions,
  ): Promise<SyncResult> {
    const { root } = tx;
    const git = this.git(root);
    const adapter = new GitAdapter(git, tx, (url) => this.gitForNetwork(root, url));
    const fetchChecked = async (target: Awaited<ReturnType<GitAdapter['bind']>>) => {
      tx.assertHeld();
      const prior = (await git.raw(['rev-parse', '--verify', target.tracking])).trim();
      const local = (await git.raw(['rev-parse', '--verify', 'HEAD'])).trim();
      if ((await this.hasPendingGitOperation(root)) || (await git.raw(['ls-files', '-u', '-z'])))
        throw new TargetError('OPERATION_IN_PROGRESS');
      const result = await adapter.fetch(target);
      const { head, upstream, ahead, behind } = result;
      const context = {
        operationId: tx.operationId,
        parentOperationId: tx.parentOperationId,
        vaultGeneration: this.generation,
        ahead,
        behind,
        trackingBefore: digest(Buffer.from(prior)),
        trackingAfter: digest(Buffer.from(upstream)),
        targetHash: digest(Buffer.from(JSON.stringify(target))),
        snapshot: digest(Buffer.from(head + upstream)),
      };
      this.diagnostics?.record(root, { ...context, stage: 'fetched' });
      if (head !== local) throw new TargetError('TARGET_DRIFT');
      const marker = await this.hasPendingGitOperation(root);
      const unmerged = await git.raw(['ls-files', '-u', '-z']);
      tx.assertHeld();
      if (marker || unmerged) {
        if (prior === upstream && behind === 0) {
          this.diagnostics?.detect(
            root,
            'git-integration',
            'HEAD',
            'SELF_CONFLICT',
            JSON.stringify([head, upstream, marker, unmerged]),
            { ...context, anomaly: 'new-marker-during-fetch' },
          );
          throw new TargetError('SELF_CONFLICT');
        }
        throw new TargetError('OPERATION_IN_PROGRESS');
      }
      return result;
    };
    const emit = (phase: SyncProgressEvent['phase']) => {
      if (!options) return;
      try {
        options.onProgress?.({ phase });
        if (options.onProgress !== this.syncProgressListener)
          this.syncProgressListener?.({ phase });
      } catch {
        /* observers cannot affect git */
      }
    };
    try {
      this.assertEditorSafety(root);
      if (await this.hasPendingGitOperation(root)) throw new TargetError('OPERATION_IN_PROGRESS');
      if (await this.hasGitDirEntry(root, 'index.lock'))
        throw new GitServiceError('LOCK_BLOCKED', 'LOCK_BLOCKED');
      if (this.coordinator.ledger.read(root).derived) await this.applyDerived(tx);
      let migrated:
        { target: Awaited<ReturnType<GitAdapter['bind']>>; upstream: string } | undefined;
      const legacy = await trackedDeviceFiles(git);
      if (legacy.length) {
        const target = await adapter.bind();
        if (await this.hasPendingGitOperation(root)) throw new TargetError('OPERATION_IN_PROGRESS');
        const status = await git.status();
        if (status.files.some((f) => !legacy.includes(f.path) || f.index !== ' '))
          throw new TargetError('MIGRATION_STAGED');
        emit('fetching');
        const relation = await fetchChecked(target);
        migrated = { target, upstream: relation.upstream };
        if (relation.ahead && relation.behind) throw new TargetError('DIVERGED');
        if (relation.behind) {
          if (action === 'push') throw new TargetError('BEHIND_REMOTE');
          const remote = await git.raw([
            'ls-tree',
            '-r',
            '--name-only',
            relation.upstream,
            '--',
            ...deviceFiles,
          ]);
          if (remote.trim()) throw new TargetError('MIGRATION_REMOTE_CONFIG');
          await withDeviceFilesRemoved(tx, git, legacy, this.coordinator.ledger, () =>
            adapter.fastForward(target, relation.head, relation.upstream, legacy),
          );
        } else {
          const plan = {
            version: 1 as const,
            owner: tx.ownerToken!,
            operationId: tx.operationId,
            head: relation.head,
            index: digest(Buffer.from(await git.raw(['ls-files', '--stage', '-z'])))!,
            binding: digest(Buffer.from(JSON.stringify(target)))!,
            files: legacy,
            ignore: await fingerprint(path.join(root, '.gitignore')),
          };
          this.coordinator.ledger.update(root, (state) => {
            state.upgrade = plan;
          });
          await this.finishUpgrade(tx);
        }
      }
      if (!this.hasPendingAutoCommit()) {
        const dirty = await git.status();
        if (dirty.files.length)
          throw new GitServiceError(
            tCurrent('git.service.WORKTREE_DIRTY', { count: dirty.files.length }),
            'WORKTREE_DIRTY',
          );
      }
      const target = migrated?.target ?? (await adapter.bind());
      if (await this.hasPendingGitOperation(root)) throw new TargetError('OPERATION_IN_PROGRESS');
      await this.flushInside(tCurrent('git.service.autoSummaryBeforeSync'), tx);
      const status = await git.status();
      if (status.files.length)
        throw new GitServiceError(
          tCurrent('git.service.WORKTREE_DIRTY', { count: status.files.length }),
          'WORKTREE_DIRTY',
        );
      if (!migrated) emit('fetching');
      const targetHash = createHash('sha256').update(JSON.stringify(target)).digest('hex');
      const initialHead = (await git.raw(['rev-parse', 'HEAD'])).trim();
      this.coordinator.ledger.update(root, (state) => {
        state.transfer = {
          version: 1,
          phase: 'fetch',
          owner: tx.ownerToken!,
          operationId: tx.operationId,
          targetHash,
          head: initialHead,
        };
      });
      const { head, upstream, ahead, behind } = migrated
        ? await adapter.relation(target)
        : await fetchChecked(target);
      if (migrated && migrated.upstream !== upstream) throw new TargetError('TARGET_DRIFT');
      if (head !== initialHead) throw new TargetError('TARGET_DRIFT');

      const prior = this.coordinator.ledger.read(root).push;
      if (prior) {
        if (prior.targetHash !== targetHash) throw new TargetError('TARGET_DRIFT');
        if (prior.head !== upstream && prior.upstream !== upstream) {
          const base = (await git.raw(['merge-base', prior.head, upstream])).trim();
          if (base !== prior.head) throw new TargetError('PUSH_UNVERIFIED');
        }
        this.coordinator.ledger.update(root, (s) => {
          delete s.push;
        });
      }
      if (ahead && behind) throw new TargetError('DIVERGED');
      if (behind) {
        if (action === 'push') throw new TargetError('BEHIND_REMOTE');
        emit('merging');
        this.coordinator.ledger.update(root, (state) => {
          state.transfer = { ...state.transfer!, phase: 'integrate', upstream };
        });
        await adapter.fastForward(target, head, upstream);
      } else if (ahead && action !== 'pull') {
        // Fetch has been verified. The derived transaction owns recovery from here.
        this.coordinator.ledger.update(root, (state) => {
          delete state.transfer;
        });
        await this.applyDerived(tx);
        const derivedHead = (await git.raw(['rev-parse', 'HEAD'])).trim();
        if (derivedHead !== head && (await git.raw(['rev-parse', 'HEAD^'])).trim() !== head)
          throw new TargetError('TARGET_DRIFT');
        emit('pushing');
        this.coordinator.ledger.update(root, (s) => {
          delete s.transfer;
          s.push = { owner: tx.ownerToken!, head: derivedHead, upstream, targetHash };
        });
        await adapter.push(target, derivedHead, upstream);
        tx.assertHeld();
        this.coordinator.ledger.update(root, (s) => {
          delete s.push;
        });
      }
      const safe = await this.verifyGitIncidents(tx, false);
      this.coordinator.schedules.update(root, (s) => {
        s.lastSuccessAt = Date.now();
      });
      if (safe) this.scheduler.manualSuccess();
      const final = await this.statusFor(root);
      this.notifyStatus(final);
      emit('done');
      return {
        message: tCurrent(
          action === 'pull'
            ? 'git.service.pullSuccess'
            : action === 'push'
              ? 'git.service.pushSuccess'
              : 'git.service.syncSuccess',
        ),
        status: final,
      };
    } catch (error) {
      emit('error');
      const code = (error as { code?: string }).code;
      if (
        code &&
        ['OPERATION_IN_PROGRESS', 'DIVERGED', 'MERGE_CONFLICT', 'WORKTREE_DIRTY'].includes(code)
      ) {
        const snapshot = await this.doctorFingerprint(root).catch(() => null);
        this.diagnostics?.detect(root, 'git-integration', 'HEAD', code, JSON.stringify(snapshot), {
          operationId: tx.operationId,
          vaultGeneration: this.generation,
        });
      }
      if (error instanceof TargetError) throw new GitServiceError(error.message, error.code);
      if (error instanceof GitServiceError) throw error;
      throw this.remoteOperationError(action, error);
    } finally {
      tx.assertHeld();
      if (this.coordinator.ledger.read(root).transfer?.operationId === tx.operationId)
        this.coordinator.ledger.update(root, (s) => {
          delete s.transfer;
        });
    }
  }

  /** Clone only into a validated direct child name under a caller-validated parent. */
  async cloneInto(url: string, parentDir: string, name: string): Promise<GitOperationResult> {
    if (!path.isAbsolute(parentDir))
      throw new GitServiceError(tCurrent('git.service.clone.PARENT_NOT_ABSOLUTE'), 'INVALID_PATH');
    if (!name || name === '.' || name === '..' || path.basename(name) !== name) {
      throw new GitServiceError(tCurrent('git.service.clone.INVALID_NAME'), 'INVALID_PATH');
    }
    const targetDir = path.resolve(parentDir, name);
    if (path.dirname(targetDir) !== path.resolve(parentDir)) {
      throw new GitServiceError(tCurrent('git.service.clone.NOT_DIRECT_CHILD'), 'INVALID_PATH');
    }
    const safeParent = await safeVaultPath(parentDir);
    const safeTarget = await safeVaultPath(path.join(safeParent, name));
    const git = await this.gitForNetwork(safeParent, url);
    await git.clone(url, safeTarget);

    return this.notified({ message: tCurrent('git.service.cloneSuccess'), root: safeTarget });
  }

  /** 轻量探测：ls-remote --heads，仅验证远端可达（不下载仓库内容）。 */
  async lsRemote(url: string): Promise<void> {
    if (!url.trim())
      throw new GitServiceError(tCurrent('git.service.EMPTY_REMOTE_URL'), 'INVALID_REMOTE');
    // ls-remote 不需要本地仓库，但 simple-git 的 baseDir 必须存在。
    // 使用 Node 的跨平台临时目录，避免 Windows 上不存在 `/tmp` 导致预检恒失败。
    const baseDir = tmpdir();
    mkdirSync(baseDir, { recursive: true });
    const git = await this.gitForNetwork(baseDir, url);
    await git.raw(['ls-remote', '--heads', '--exit-code', url]);
  }

  async previewRestore(file: string, commit: string): Promise<GitRestorePreview> {
    const root = this.requireRoot();
    const relative = await this.requireRestorableFile(root, file, commit);
    const git = this.git(root);
    const [target, current] = await Promise.all([
      git.show([`${commit}:${relative}`]),
      // requireRestorableFile rejected symlink components, so this cannot follow outside root.
      fsp.readFile(path.join(root, relative), 'utf8').catch(() => null),
    ]);
    return { path: relative, commit, current, target };
  }

  async restoreFile(file: string, commit: string): Promise<GitOperationResult> {
    const root = this.requireRoot();
    return this.coordinator.run(root, 'restoreFile', async (tx) => {
      const relative = await this.requireRestorableFile(root, file, commit);
      const git = this.git(root);
      const absolute = await safeVaultPath(path.join(root, relative));
      const base = await fingerprint(absolute);
      const head = (await git.raw(['rev-parse', 'HEAD'])).trim();
      if (await git.raw(['--literal-pathspecs', 'status', '--porcelain', '--', relative]))
        throw new GitServiceError('WRITE_DRIFT', 'WRITE_DRIFT');
      const temp = await fsp.mkdtemp(path.join(tmpdir(), 'nexnote-restore-'));
      try {
        const isolated = this.git(root, this.resolveRuntime(), {
          GIT_INDEX_FILE: path.join(temp, 'index'),
        });
        await isolated.raw(['read-tree', commit]);
        const target = path.join(temp, 'files');
        await fsp.mkdir(target);
        await isolated.raw([
          'checkout-index',
          '--prefix=' + target.split(path.sep).join('/') + '/',
          '--',
          relative,
        ]);
        const bytes = await fsp.readFile(await safeVaultPath(path.join(target, relative)));
        await this.verifySource(root, head);
        const gate = new WriteGate(this.coordinator, {
          onInstalled: (_, e, id) => this.recordDerived?.(absolute, e.expected, id),
          onApplied: () => this.registerWrites(root, [{ path: relative, sha256: digest(bytes) }]),
        });
        await gate.apply(tx, [{ path: relative, bytes, base }]);
        await this.commit(
          tx,
          `${RESTORE_PREFIX} restore ${relative} from ${commit.slice(0, 8)}`,
          new Map([[relative, digest(bytes)]]),
          () => this.verifySource(root, head),
        );
        this.coordinator.ledger.update(root, (s) => {
          s.pending = s.pending.filter(([file]) => file !== relative);
        });
      } finally {
        await fsp.rm(temp, { recursive: true, force: true });
      }
      this.lastCommitAt = Date.now();
      return this.notified({
        message: tCurrent('git.service.restoreSuccess', { path: relative }),
        root,
      });
    });
  }

  private hasUnresolvedConflict(status: Awaited<ReturnType<SimpleGit['status']>>): boolean {
    return (
      status.conflicted.length > 0 ||
      status.files.some((file) => file.index === 'U' || file.working_dir === 'U')
    );
  }

  /**
   * Detect a paused rebase/merge without invoking status(): the presence of
   * git's operation directories/files under GIT_DIR is authoritative and
   * read-only. A rebase paused on a content conflict leaves rebase-merge/
   * (interactive) or rebase-apply/ (am) even before the index reports an
   * unmerged path, so this catches the window where commitAuto() used to stack
   * more layout commits.
   *
   * Marker 集合必须与 git 自身以及本类的 abort/resolve 动作保持一致：
   * rebase-merge / rebase-apply / MERGE_HEAD。**不要把 REBASE_HEAD 加回来**——
   * 它只是 rebase 停留期间指向最近 checkout 提交的伪引用，可能在 rebase 机制
   * 结束后残留；孤立的 REBASE_HEAD 下 `git status` 完全干净，git 不认为有任何
   * 操作进行中。历史缺陷：状态检测把它算作“rebase 进行中”，而
   * preserveLocalAndAbortRebaseOrMerge /
   * resolveConflictAndContinue 都只认上面三个标记，导致部分设备永久显示
   * “存在未完成的 rebase/merge”，同时每次修复都正确地报 NO_OPERATION，
   * commitAuto/commitManual 也被同一个误报锁死。
   */
  private async hasPendingGitOperation(root: string, integrationOnly = false): Promise<boolean> {
    const git = this.git(root);
    const gitDirRaw = await git.raw(['rev-parse', '--git-dir']).catch(() => '');
    const gitDir = gitDirRaw.trim();
    if (!gitDir) return false;
    const base = path.isAbsolute(gitDir) ? gitDir : path.join(root, gitDir);
    const markers = [
      'rebase-merge',
      'rebase-apply',
      'MERGE_HEAD',
      'REVERT_HEAD',
      'CHERRY_PICK_HEAD',
      'sequencer',
    ];
    const checks = await Promise.all(
      (integrationOnly ? markers.slice(0, 3) : markers).map((name) =>
        fsp
          .access(path.join(base, name))
          .then(() => true)
          .catch(() => false),
      ),
    );
    return checks.some(Boolean);
  }

  private async hasConflictMarkers(
    root: string,
    status: Awaited<ReturnType<SimpleGit['status']>>,
  ): Promise<boolean> {
    const changedFiles = status.files.map((file) => file.path).filter(Boolean);
    for (const file of changedFiles) {
      const contents = await fsp.readFile(path.join(root, file), 'utf8').catch(() => null);
      if (!contents) continue;
      let start = false,
        divider = false;
      for (const line of contents.split(/\r?\n/)) {
        if (line.startsWith('<<<<<<< ')) {
          start = true;
          divider = false;
        } else if (start && line === '=======') divider = true;
        else if (divider && line.startsWith('>>>>>>> ')) return true;
      }
    }
    return false;
  }

  private async notified(input: { message: string; root: string }): Promise<GitOperationResult> {
    const status = await this.statusFor(input.root);
    this.notifyStatus(status);
    return { message: input.message, status };
  }

  private async notifyCurrentStatus(): Promise<void> {
    if (this.root) this.notifyStatus(await this.statusFor(this.root));
  }

  private notifyStatus(status: GitStatus): void {
    this.statusListener?.(status);
  }

  registerWrites(root: string, writes: ReadonlyArray<{ path: string; sha256: string | null }>) {
    const batch = new Map(this.coordinator.ledger.read(root).pending);
    for (const write of writes) {
      if (isVaultSyncGuardedPath(write.path)) continue;
      if (
        path.isAbsolute(write.path) ||
        write.path
          .split('/')
          .some((part) => !part || part === '..' || part === '.' || part.toLowerCase() === '.git')
      )
        throw new GitServiceError('INVALID_PATH', 'INVALID_PATH');
      batch.set(write.path, write.sha256);
    }
    this.coordinator.ledger.update(root, (s) => {
      s.pending = [...batch];
    });
  }

  private async verifyBatch(root: string, batch: Map<string, string | null>) {
    for (const [file, expected] of batch) {
      const safe = await safeVaultPath(path.join(root, file));
      const bytes = await fsp.readFile(safe).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' || (expected === null && error.code === 'EISDIR')) return null;
        throw error;
      });
      const actual = bytes === null ? null : createHash('sha256').update(bytes).digest('hex');
      if (actual !== expected) throw new GitServiceError('WRITE_DRIFT', 'WRITE_DRIFT');
    }
  }
  private async commit(
    tx: Transaction,
    message: string,
    derived?: Map<string, string | null>,
    beforeCommit?: (tree: string) => Promise<void>,
    migration: string[] = [],
  ): Promise<void> {
    const { root } = tx;
    tx.assertHeld();
    this.assertEditorSafety(root);
    const automatic = derived !== undefined || message.startsWith(AUTO_PREFIX);
    const registeredOnly = automatic || message.startsWith(MANUAL_PREFIX);
    const batch = new Map(derived ?? this.coordinator.ledger.read(root).pending);
    if (automatic && !batch.size && !migration.length) return;
    await this.verifyBatch(root, batch);
    const git = this.git(root);
    await this.ensureIdentity(git);
    const originalHead = (await git.raw(['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim();
    const hasHead = !!originalHead;
    // --no-renames reports both endpoints of a rename as separate add/delete entries;
    // with rename detection the source would collapse into the destination.
    const stagedBefore = new Set(
      (await git.raw(['diff', '--cached', '--name-only', '-z', '--no-renames']))
        .split('\0')
        .filter(Boolean),
    );
    // Leaf paths only: modified files plus tracked paths whose worktree entry is gone.
    // `git diff --name-only` can report a former FILE that is now a DIRECTORY; staging
    // through that name would recursively absorb the directory, so deletions are
    // derived from the tracked index instead and directories never become add inputs.
    const modified = (await git.raw(['diff', '--name-only', '-z', '--no-renames']))
      .split('\0')
      .filter(Boolean);
    const tracked = (await git.raw(['ls-files', '-z'])).split('\0').filter(Boolean);
    const worktreeMissing = new Set<string>();
    for (const file of tracked) {
      const stat = await fsp.lstat(path.join(root, file)).catch(() => null);
      if (!stat || stat.isDirectory()) worktreeMissing.add(file);
    }
    const untracked = (await git.raw(['ls-files', '-z', '--others', '--exclude-standard']))
      .split('\0')
      .filter(Boolean);
    const conflictsWithStaged = (file: string): boolean =>
      [...stagedBefore].some(
        (staged) =>
          file === staged || file.startsWith(`${staged}/`) || staged.startsWith(`${file}/`),
      );
    // A path already staged by the user owns its entire file/directory namespace.
    // This prevents a staged file later replaced by `file/inner.md` from being
    // overwritten in the isolated index by the descendant path.
    const leaves = [...new Set([...modified, ...untracked])].filter(
      (file) => !conflictsWithStaged(file) && !worktreeMissing.has(file),
    );
    const deletions = [...new Set([...worktreeMissing, ...modified])].filter(
      (file) => worktreeMissing.has(file) || !tracked.includes(file),
    );
    // Only accept paths that currently resolve to a regular file on disk.
    const allowed: string[] = [];
    for (const file of leaves) {
      if (
        (registeredOnly && !batch.has(file)) ||
        stagedBefore.has(file) ||
        isVaultSyncGuardedPath(file)
      )
        continue;
      const stat = await fsp.lstat(path.join(root, file)).catch(() => null);
      if (stat?.isFile()) allowed.push(file);
    }
    const removed = [...new Set(deletions)].filter(
      (file) =>
        (!registeredOnly || batch.has(file)) &&
        !conflictsWithStaged(file) &&
        !isVaultSyncGuardedPath(file),
    );
    const guardedInHead = hasHead
      ? (await git.raw(['ls-tree', '-r', '-z', '--name-only', 'HEAD']))
          .split('\0')
          .filter(Boolean)
          .filter(isVaultSyncGuardedPath)
      : [];
    const guardedCandidates = (await git.raw(['ls-files', '-z', '--others']))
      .split('\0')
      .filter(Boolean)
      .filter((file) => !file.startsWith('.nexnote/sync-runtime/'))
      .filter(isVaultSyncGuardedPath);
    if (guardedCandidates.length)
      console.info('[git] sync guard skipped:', guardedCandidates.length);

    // Clean the real index first, including force-added guarded files. Do not reset:
    // migration deletions stay staged and all files remain on disk.
    if (!automatic) await this.untrackGuardedArtifacts(git);

    // Commit through an isolated index seeded from HEAD. This guarantees unrelated
    // user-staged content cannot leak into NexNote manual/automatic commits.
    const indexBefore = await git.raw(['ls-files', '--stage', '-z']);
    const temp = await fsp.mkdtemp(path.join(tmpdir(), 'nexnote-git-index-'));
    try {
      const isolated = this.git(root, this.resolveRuntime(), {
        GIT_INDEX_FILE: path.join(temp, 'index'),
      });
      await isolated.raw(hasHead ? ['read-tree', 'HEAD'] : ['read-tree', '--empty']);
      await this.stageLiteralPaths(isolated, ['rm', '--cached', '-f', '--ignore-unmatch'], removed);
      await this.stageLiteralPaths(isolated, ['add'], allowed);
      // Old .nexnote/ rules hide the metadata directory itself. Only the
      // exact, registered sidecar bytes may override those rules.
      const sidecars = [...batch]
        .filter(
          ([file, hash]) =>
            hash &&
            /^\.nexnote\/metadata\/[a-zA-Z0-9_-]+\.json$/.test(file) &&
            !conflictsWithStaged(file) &&
            !tracked.includes(file) &&
            !allowed.includes(file),
        )
        .map(([file]) => file);
      await this.stageLiteralPaths(isolated, ['add', '-f'], sidecars);
      await this.stageLiteralPaths(isolated, ['rm', '--cached', '--ignore-unmatch'], migration);
      await this.stageLiteralPaths(
        isolated,
        ['rm', '--cached', '-f', '--ignore-unmatch'],
        guardedInHead,
      );
      // Fail closed: the isolated index must end with zero guarded paths. A violation
      // aborts the commit instead of being committed or silently rewritten.
      const finalPaths = (await isolated.raw(['ls-files', '-z', '--cached']))
        .split('\0')
        .filter(Boolean);
      for (const file of sidecars) {
        if (!finalPaths.includes(file)) throw new GitServiceError('BLOB_DRIFT', 'BLOB_DRIFT');
      }
      const leaked = finalPaths.filter(isVaultSyncGuardedPath);
      if (leaked.length > 0) {
        console.error('[git] sync guard blocked commit:', leaked.length);
        throw new GitServiceError(
          tCurrent('git.service.SYNC_GUARD_VIOLATION'),
          'SYNC_GUARD_VIOLATION',
        );
      }
      const committed = (
        await isolated.raw(['diff', '--cached', '--no-renames', '--name-only', '-z'])
      )
        .split('\0')
        .filter(Boolean);
      if (automatic && committed.some((file) => !batch.has(file) && !migration.includes(file)))
        throw new GitServiceError('UNREGISTERED_WRITE', 'UNREGISTERED_WRITE');
      await this.verifyBatch(root, batch);
      for (const file of committed) {
        const hash = batch.get(file);
        if (!hash) continue;
        const bytes = await fsp.readFile(await safeVaultPath(path.join(root, file)));
        if (createHash('sha256').update(bytes).digest('hex') !== hash)
          throw new GitServiceError('WRITE_DRIFT', 'WRITE_DRIFT');
        const source = path.join(temp, 'content');
        await fsp.writeFile(source, bytes);
        const expected = (await git.raw(['hash-object', '--path=' + file, '--', source])).trim();
        const actual = (await isolated.raw(['rev-parse', '--verify', ':' + file])).trim();
        if (actual !== expected) throw new GitServiceError('BLOB_DRIFT', 'BLOB_DRIFT');
      }
      const consume = () => {
        if (!derived)
          this.coordinator.ledger.update(root, (s) => {
            s.pending = s.pending.filter(
              ([file, expected]) => batch.get(file) !== expected || conflictsWithStaged(file),
            );
          });
      };
      if (committed.length === 0) {
        consume();
        return;
      }
      if (await this.hasGitDirEntry(root, 'index.lock'))
        throw new GitServiceError('LOCK_BLOCKED', 'LOCK_BLOCKED');
      const tree = (await isolated.raw(['write-tree'])).trim();
      await beforeCommit?.(tree);
      tx.assertHeld();
      const ledger = this.coordinator.ledger;
      const independent = !ledger.read(root).upgrade;
      if (independent) {
        const branch = (await git.raw(['symbolic-ref', 'HEAD'])).trim();
        const current = (await git.raw(['rev-parse', '--verify', 'HEAD']).catch(() => '')).trim();
        if (current !== originalHead) throw new TargetError('TARGET_DRIFT');
        ledger.update(root, (state) => {
          state.commit = {
            version: 1,
            owner: tx.ownerToken!,
            operationId: tx.operationId,
            branch,
            head: originalHead,
            tree,
            index: digest(Buffer.from(indexBefore))!,
            paths: committed,
            consume: [...batch].filter(([file]) => !conflictsWithStaged(file)),
          };
        });
      }
      tx.assertHeld();
      try {
        if (await this.hasGitDirEntry(root, 'index.lock'))
          throw new GitServiceError('LOCK_BLOCKED', 'LOCK_BLOCKED');
        await isolated.commit(message);
        if ((await git.raw(['rev-parse', 'HEAD^{tree}'])).trim() !== tree)
          throw new GitServiceError('BLOB_DRIFT', 'BLOB_DRIFT');
      } catch (error) {
        // A rejected hook has no commit to finish. Keep the pending batch for retry.
        tx.assertHeld();
        if (
          independent &&
          originalHead &&
          (await git.raw(['rev-parse', '--verify', 'HEAD'])).trim() === originalHead &&
          (await git.raw(['ls-files', '--stage', '-z'])) === indexBefore
        )
          ledger.update(root, (state) => {
            delete state.commit;
          });
        throw error;
      }
      await this.alignIndex(root, git, indexBefore, committed, temp);
      consume();
      if (independent)
        ledger.update(root, (state) => {
          delete state.commit;
        });
      this.lastCommitAt = Date.now();
      if (!derived) this.commitListener?.(root, committed);
    } finally {
      await fsp.rm(temp, { recursive: true, force: true });
    }
  }

  private async alignIndex(
    root: string,
    git: SimpleGit,
    indexBefore: string,
    committed: string[],
    temp: string,
  ) {
    // Lock the real index before comparing. A concurrent git add must
    // either win intact or observe index.lock, never be silently reset.
    const index = path.resolve(root, (await git.raw(['rev-parse', '--git-path', 'index'])).trim());
    const lock = index + '.lock';
    const handle = await fsp.open(lock, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') throw new GitServiceError('LOCK_BLOCKED', 'LOCK_BLOCKED');
      throw error;
    });
    let installed = false;
    try {
      if ((await git.raw(['ls-files', '--stage', '-z'])) !== indexBefore)
        throw new GitServiceError('INDEX_DRIFT', 'INDEX_DRIFT');
      const copy = path.join(temp, 'aligned');
      await fsp.copyFile(index, copy).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') throw e;
      });
      const aligned = this.git(root, this.resolveRuntime(), { GIT_INDEX_FILE: copy });
      await this.stageLiteralPaths(aligned, ['reset', '-q', 'HEAD'], committed);
      await handle.writeFile(await fsp.readFile(copy));
      await handle.sync();
      await handle.close();
      await fsp.rename(lock, index);
      installed = true;
    } finally {
      await handle.close();
      if (!installed) await fsp.rm(lock, { force: true });
    }
  }
  private async ensureIdentity(git: SimpleGit): Promise<void> {
    const [name, email] = await Promise.all([
      git.raw(['config', '--get', 'user.name']).catch(() => ''),
      git.raw(['config', '--get', 'user.email']).catch(() => ''),
    ]);
    if (!name.trim() && !this.commitIdentity.name) await git.addConfig('user.name', 'NexNote');
    if (!email.trim() && !this.commitIdentity.email)
      await git.addConfig('user.email', 'noreply@nexnote.local');
  }

  /**
   * Vault-local `.gitignore` 模板（ADR-0016 + DEV-100 修订）：
   *  - `.nexnote/` 下的运行时产物（索引、缓存、锁、数据库、UI/会话配置）忽略；
   *  - 例外：`.nexnote/metadata/` 文档 sidecar（format / 来源溯源）随仓库同步——
   *    否则跨设备缺失 sidecar 会把 markdown 文档误判为块文档（DEV-100）；
   *    sidecar 的 tmp 写盘产物仍忽略。
   *  - 绑定时幂等修复：完整模板前置，用户规则逐字保留且拥有后置优先级。
   */
  static readonly GITIGNORE_LINES: readonly string[] = [
    '# NexNote: ignore .nexnote/ runtime state (index, cache, locks, database,',
    '# per-device UI/session state) but track document metadata sidecars so the',
    '# block/markdown format survives cross-device sync. See ADR-0016, DEV-100.',
    '.nexnote/*',
    '!.nexnote/metadata/',
    '.nexnote/metadata/*.tmp-*',
    '# NexNote: operating-system metadata never belongs in the knowledge base.',
    ...OS_METADATA_FILES,
  ];

  /**
   * DEV-100 迁移：ADR-0016 旧模板（`.nexnote/` 整目录 ignore）的完整块。
   * 旧 vault 绑定时该块会被识别并替换为新模板，避免旧规则作为「用户规则」
   * 后置覆盖新模板的 `!.nexnote/metadata/` 例外。
   */
  static readonly LEGACY_ADR0016_FULL_IGNORE_LINES: readonly string[] = [
    '# NexNote: ignore the entire .nexnote/ runtime directory (index, cache, locks,',
    '# database, and per-device UI/session state). See ADR-0016.',
    '.nexnote/',
    '# NexNote: operating-system metadata never belongs in the knowledge base.',
    ...OS_METADATA_FILES,
  ];

  /**
   * DEV-100 迁移：ADR-0003 全忽略变体（allowlist 行已被 DEV-083 迁移剥掉后残留的形态）：
   * ADR-0003 注释 + `.nexnote/`（± OS 元数据块）。不剥掉它会作为「用户规则」后置
   * 覆盖新模板的 `!.nexnote/metadata/` 例外。
   */
  static readonly LEGACY_ADR0003_FULL_IGNORE_LINES: readonly string[] = [
    '# NexNote: ignore the entire .nexnote/ runtime directory by default, then re-allow',
    '# versioned, reconstructible configuration files. See ADR 0003.',
    '.nexnote/',
    '# NexNote: operating-system metadata never belongs in the knowledge base.',
    ...OS_METADATA_FILES,
  ];

  static readonly LEGACY_ADR0003_IGNORE_LINES: readonly string[] = [
    '# NexNote: ignore the entire .nexnote/ runtime directory by default, then re-allow',
    '# versioned, reconstructible configuration files. See ADR 0003.',
    '.nexnote/',
  ];

  /**
   * Legacy `.gitignore` block from ADR-0003 that allowed `config.json` and
   * `layout.json` to be tracked. ADR-0016 retires this allowlist; the migration
   * path strips every variant of this block from existing user `.gitignore`
   * files so the new template (full `.nexnote/` ignore) takes effect.
   */
  static readonly LEGACY_GITIGNORE_ALLOWLIST_LINES: readonly string[] = [
    '!/.nexnote/',
    '.nexnote/*',
    '!/.nexnote/config.json',
    '!/.nexnote/layout.json',
  ];

  static readonly SELF_RESOLVABLE_CONFLICT_FILES: readonly string[] =
    SELF_RESOLVABLE_CONFLICT_FILES;

  async writeDefaultGitignore(
    root: string,
    tx?: Transaction,
    register = false,
    beforeRules?: (hash: string) => void,
  ): Promise<void> {
    const safe = await fsp.realpath(await safeVaultPath(root));
    const filename = path.join(safe, '.gitignore');
    if (!tx)
      return this.coordinator.run(safe, 'initialize', (ctx) =>
        this.writeDefaultGitignore(safe, ctx),
      );
    if (tx.root !== safe) throw Error('STALE_VAULT');
    tx.assertHeld();
    const stat = await fsp.lstat(filename).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (stat && (!stat.isFile() || stat.nlink !== 1))
      throw new GitServiceError(tCurrent('git.service.GITIGNORE_NOT_REGULAR'), 'INVALID_PATH');
    const original = stat ? await fsp.readFile(await safeVaultPath(filename)) : null;
    const existing = original ?? Buffer.alloc(0);
    const bomBytes = Buffer.from([0xef, 0xbb, 0xbf]);
    const hasBom = existing.subarray(0, bomBytes.length).equals(bomBytes);
    const originalUserBytes = hasBom ? existing.subarray(bomBytes.length) : existing;
    const templateBytes = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join('\n')}\n`, 'utf8');
    const crlfTemplateBytes = Buffer.from(`${SyncEngine.GITIGNORE_LINES.join('\r\n')}\r\n`, 'utf8');
    // DEV-083/ADR-0016 migration: also strip the legacy ADR-0003 allowlist
    // block (the `!/.nexnote/config.json` / `!/.nexnote/layout.json` lines) so
    // older vaults fall back to the new full-`.nexnote/` ignore template.
    const legacyAllowlistLf = Buffer.from(
      `${SyncEngine.LEGACY_GITIGNORE_ALLOWLIST_LINES.join('\n')}\n`,
      'utf8',
    );
    const legacyAllowlistCrlf = Buffer.from(
      `${SyncEngine.LEGACY_GITIGNORE_ALLOWLIST_LINES.join('\r\n')}\r\n`,
      'utf8',
    );
    // DEV-100 migration: strip the ADR-0016 full-`.nexnote/` ignore block so the
    // metadata-sidecar exception template replaces it instead of being overridden
    // by a leftover user-position `.nexnote/` rule.
    const legacyFullIgnoreLf = Buffer.from(
      `${SyncEngine.LEGACY_ADR0016_FULL_IGNORE_LINES.join('\n')}\n`,
      'utf8',
    );
    const legacyFullIgnoreCrlf = Buffer.from(
      `${SyncEngine.LEGACY_ADR0016_FULL_IGNORE_LINES.join('\r\n')}\r\n`,
      'utf8',
    );
    const legacyAdr0003FullLf = Buffer.from(
      `${SyncEngine.LEGACY_ADR0003_FULL_IGNORE_LINES.join('\n')}\n`,
      'utf8',
    );
    const legacyAdr0003FullCrlf = Buffer.from(
      `${SyncEngine.LEGACY_ADR0003_FULL_IGNORE_LINES.join('\r\n')}\r\n`,
      'utf8',
    );
    const legacyAdr0003Lf = Buffer.from(
      `${SyncEngine.LEGACY_ADR0003_IGNORE_LINES.join('\n')}\n`,
      'utf8',
    );
    const legacyAdr0003Crlf = Buffer.from(
      `${SyncEngine.LEGACY_ADR0003_IGNORE_LINES.join('\r\n')}\r\n`,
      'utf8',
    );
    const templateBlocks = findTemplateBlocks(originalUserBytes, [
      templateBytes,
      crlfTemplateBytes,
      legacyAllowlistLf,
      legacyAllowlistCrlf,
      legacyFullIgnoreLf,
      legacyFullIgnoreCrlf,
      legacyAdr0003FullLf,
      legacyAdr0003FullCrlf,
      legacyAdr0003Lf,
      legacyAdr0003Crlf,
    ]);
    if (
      templateBlocks.length === 1 &&
      templateBlocks[0]!.start === 0 &&
      templateBlocks[0]!.bytes.equals(templateBytes)
    ) {
      return;
    }
    // Move every complete canonical block out of the user byte stream before
    // prepending one LF-canonical block. User bytes are sliced and concatenated,
    // never decoded/re-encoded, so malformed UTF-8 remains byte-identical.
    const remainingUserBytes = removeTemplateBlocks(originalUserBytes, templateBlocks);
    const content = Buffer.concat([
      hasBom ? bomBytes : Buffer.alloc(0),
      templateBytes,
      remainingUserBytes,
    ]);
    const gate = new WriteGate(this.coordinator, {
      onApplied: () => {
        if (register) this.registerWrites(safe, [{ path: '.gitignore', sha256: digest(content) }]);
      },
    });
    beforeRules?.(digest(content)!);
    await gate.apply({ ...tx, kind: 'save' }, [
      { path: '.gitignore', base: digest(original), bytes: content },
    ]);
  }

  /** 停止跟踪已入库的二进制文档，保留磁盘文件；只接受固定的三种扩展名。 */
  async untrackBinaryDocuments(
    root: string,
    tx?: Transaction,
    updateRules?: () => Promise<string>,
  ): Promise<number> {
    root = await fsp.realpath(await safeVaultPath(root));
    if (!tx)
      return this.coordinator.run(root, 'save', (ctx) => this.untrackBinaryDocuments(root, ctx));
    if (tx.root !== root) throw Error('STALE_VAULT');
    tx.assertHeld();
    const git = this.git(root);
    const tracked = (await git.raw(['ls-files', '-z'])).split('\0').filter(Boolean);
    const binary = tracked.filter((file) => /\.(?:xlsx|xmind)$/i.test(file));
    const staged = (await git.raw(['diff', '--cached', '--name-only', '--no-renames', '-z'])).split(
      '\0',
    );
    if (
      (updateRules && staged.includes('.gitignore')) ||
      staged.some((file) => /\.(xlsx|xmind)$/i.test(file))
    )
      throw new GitServiceError('MIGRATION_STAGED', 'MIGRATION_STAGED');
    const batch = new Map<string, string | null>();
    if (updateRules) batch.set('.gitignore', await updateRules());
    if (binary.length || batch.size) {
      await this.commit(
        tx,
        'nexnote: stop tracking binary documents',
        batch,
        async () => {
          tx.assertHeld();
          if (
            (await git.raw(['diff', '--cached', '--name-only', '--no-renames', '-z']))
              .split('\0')
              .some((file) => binary.includes(file) || file === '.gitignore')
          )
            throw Error('INDEX_DRIFT');
        },
        binary,
      );
      this.coordinator.ledger.update(root, (state) => {
        state.pending = state.pending.filter(
          ([file, expected]) =>
            !binary.includes(file) && (!batch.has(file) || batch.get(file) !== expected),
        );
      });
    }
    return binary.length;
  }

  private async ensureLocalExcludes(tx: Transaction) {
    // Only the current worktree's own Git directory is writable here.
    const info = await safeVaultPath(path.join(tx.root, '.git', 'info'));
    tx.assertHeld();
    await fsp.mkdir(info, { recursive: true });
    const file = await safeVaultPath(path.join(info, 'exclude'));
    const stat = await fsp.lstat(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new TargetError('INVALID_PATH');
    const previous = stat ? await fsp.readFile(file, 'utf8') : '';
    const lines = new Set(previous.split(/\r?\n/));
    const missing = SyncEngine.GITIGNORE_LINES.filter(
      (line) => !line.startsWith('#') && !lines.has(line),
    );
    if (!missing.length) return;
    tx.assertHeld();
    await fsp.appendFile(
      file,
      (previous && !previous.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n',
      { flush: true },
    );
  }

  async ensureSyncGuard(root: string, tx?: Transaction): Promise<void> {
    if (!tx)
      return this.coordinator.run(await safeVaultPath(root), 'initialize', (ctx) =>
        this.ensureSyncGuard(root, ctx),
      );
    tx.assertHeld();
    const git = this.git(root);
    if ((await this.hasPendingGitOperation(root)) || (await git.raw(['ls-files', '-u'])).length)
      return;
    const staged = (await git.raw(['diff', '--cached', '--name-only', '-z', '--no-renames']))
      .split('\0')
      .filter(Boolean);
    if (staged.some((file) => isVaultSyncGuardedPath(file) || file === '.gitignore'))
      throw new GitServiceError('MIGRATION_STAGED', 'MIGRATION_STAGED');
    if ((await trackedDeviceFiles(git)).length) return;
    // Opening two existing clones must not generate two independent template
    // commits before either one has fetched. Keep runtime exclusions private.
    if ((await git.raw(['remote'])).trim()) {
      if (tx.root !== (await fsp.realpath(await safeVaultPath(root)))) throw Error('STALE_VAULT');
      await this.ensureLocalExcludes(tx);
      return;
    }
    const clean = !(
      await git.raw(['--no-optional-locks', 'status', '--porcelain=v1', '--', '.gitignore'])
    ).length;
    await this.writeDefaultGitignore(root, tx, clean);
    await this.untrackGuardedArtifacts(git);
  }

  /**
   * Upgrade migration for vaults created before ADR 0003. `git rm --cached`
   * removes only guarded local artifacts from the index; files remain on disk.
   * Config/layout are deliberately not touched because the gitignore allowlist
   * makes them portable vault state.
   */
  private async untrackGuardedArtifacts(git: SimpleGit): Promise<void> {
    const tracked = await git.raw(['ls-files', '-z']);
    const guarded = [
      ...new Set(tracked.split('\0').filter(Boolean).filter(isVaultSyncGuardedPath)),
    ];
    const staged = (await git.raw(['diff', '--cached', '--name-only', '-z', '--no-renames'])).split(
      '\0',
    );
    // Only drop redundant system metadata when Git confirms the worktree
    // still has the same bytes. Settings and staged-only versions remain protected.
    const dirty = new Set(
      (await git.raw(['diff', '--no-renames', '--name-only', '-z'])).split('\0'),
    );
    if (
      guarded.some(
        (file) =>
          staged.includes(file) &&
          (dirty.has(file) || !OS_METADATA_FILES_LOWER.includes(path.basename(file).toLowerCase())),
      )
    )
      throw new GitServiceError('MIGRATION_STAGED', 'MIGRATION_STAGED');
    await this.stageLiteralPaths(git, ['rm', '--cached', '--ignore-unmatch'], guarded);
    if (guarded.length) console.info('[git] sync guard untracked:', guarded.length);
  }

  /** NUL file input avoids argv limits, quoting, wildcard and pathspec interpretation. */
  private async stageLiteralPaths(
    git: SimpleGit,
    command: string[],
    files: string[],
  ): Promise<void> {
    if (files.length === 0) return;
    const temp = await fsp.mkdtemp(path.join(tmpdir(), 'nexnote-git-paths-'));
    try {
      const filename = path.join(temp, 'paths');
      await fsp.writeFile(filename, `${files.join('\0')}\0`, { mode: 0o600 });
      await git.raw([
        '--literal-pathspecs',
        ...command,
        `--pathspec-from-file=${filename}`,
        '--pathspec-file-nul',
      ]);
    } finally {
      await fsp.rm(temp, { recursive: true, force: true });
    }
  }

  private git(
    baseDir: string,
    runtime: GitRuntimeResolution = this.resolveRuntime(),
    extraEnv: NodeJS.ProcessEnv = {},
    /** DEV-090：仅 `rebase --continue` 需要；编辑器固定为 no-op，不接受用户输入。 */
    options: { unsafeEditor?: boolean; networkProxy?: NetworkProxyDerivation } = {},
  ): SimpleGit {
    if (runtime.source === 'missing') {
      throw new GitServiceError(tCurrent('git.service.GIT_BINARY_MISSING'), 'GIT_BINARY_MISSING');
    }
    if (runtime.source === 'system' && !this.useSystemGit && !this.systemFallbackWarned) {
      this.systemFallbackWarned = true;
      console.warn(
        '[git] bundled Git payload 未就位（postinstall 下载失败或离线安装），当前回退 PATH 系统 Git；' +
          '发布/打包前请先执行 pnpm rebuild dugite 恢复捆绑 Git',
      );
    }
    // Do not inject dugite paths when its downloaded executable is unavailable.
    // In that development fallback, preserve the user's normal Git environment.
    const binary = runtime.binary;
    const env = sanitizeGitProcessEnv(runtime.environment ?? process.env);
    const networkProxy = options.networkProxy ?? {
      env: this.networkProxyEnv,
      cliConfig: this.networkCliConfig,
    };
    if (networkProxy.cliConfig !== null) {
      for (const key of [
        'HTTP_PROXY',
        'HTTPS_PROXY',
        'ALL_PROXY',
        'http_proxy',
        'https_proxy',
        'all_proxy',
      ]) {
        delete env[key];
      }
    }
    Object.assign(env, networkProxy.env ?? {}, this.commitIdentityEnv(), extraEnv);
    if (networkProxy.cliConfig !== null) {
      env.GIT_CONFIG_COUNT = String(networkProxy.cliConfig.length);
      networkProxy.cliConfig.forEach((entry, index) => {
        const separator = entry.indexOf('=');
        env[`GIT_CONFIG_KEY_${index}`] = entry.slice(0, separator);
        env[`GIT_CONFIG_VALUE_${index}`] = entry.slice(separator + 1);
      });
    }
    // Concurrent status reads must never take index.lock to refresh Git's
    // stat cache. Required locks on actual writes are unaffected.
    env.GIT_OPTIONAL_LOCKS = '0';
    const instance = simpleGit({
      baseDir,
      binary,
      maxConcurrentProcesses: 1,
      trimmed: false,
      unsafe: {
        allowUnsafePack: true,
        allowUnsafeCustomBinary: true,
        allowUnsafePager: true,
        allowUnsafeConfigPaths: true,
        allowUnsafeTemplateDir: true,
        allowUnsafeSshCommand: true,
        allowUnsafeAskPass: true,
        allowUnsafeConfigEnvCount: true,
        ...(options.unsafeEditor ? { allowUnsafeEditor: true } : {}),
      },
    }).env(env);
    return instance;
  }

  private commitIdentityEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    if (this.commitIdentity.name) {
      env.GIT_AUTHOR_NAME = this.commitIdentity.name;
      env.GIT_COMMITTER_NAME = this.commitIdentity.name;
    }
    if (this.commitIdentity.email) {
      env.GIT_AUTHOR_EMAIL = this.commitIdentity.email;
      env.GIT_COMMITTER_EMAIL = this.commitIdentity.email;
    }
    return env;
  }

  private async gitForNetwork(
    baseDir: string,
    remoteUrl: string,
    runtime: GitRuntimeResolution = this.resolveRuntime(),
    extraEnv: NodeJS.ProcessEnv = {},
  ): Promise<SimpleGit> {
    const networkProxy = this.networkProxyResolver
      ? await this.networkProxyResolver(remoteUrl)
      : { env: this.networkProxyEnv, cliConfig: this.networkCliConfig };
    return this.git(baseDir, runtime, extraEnv, { networkProxy });
  }

  private resolveRuntime(): GitRuntimeResolution {
    return resolveInstalledGitRuntime({
      useSystemGit: this.useSystemGit,
      allowSystemFallback: this.allowSystemGitFallback,
    });
  }

  private requireRoot(): string {
    if (!this.root) throw new GitServiceError(tCurrent('vault.error.NO_VAULT'), 'NO_VAULT');
    return this.root;
  }

  private requireVaultPath(file: string): string {
    if (!file || path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) {
      throw new GitServiceError(tCurrent('git.service.PATH_OUTSIDE_VAULT'), 'INVALID_PATH');
    }
    return file.replace(/\\/g, '/');
  }

  private async requireRestorableFile(root: string, file: string, commit: string): Promise<string> {
    const relative = this.requireVaultPath(file);
    const normalized = path.posix.normalize(relative);
    if (
      normalized === '.' ||
      normalized.endsWith('/') ||
      normalized === '' ||
      relative.endsWith('/.') ||
      relative.split('/').some((segment) => segment === '.')
    ) {
      throw new GitServiceError(tCurrent('git.service.restoreMustBeTracked'), 'INVALID_PATH');
    }

    // lstat every existing component: neither preview nor restore may follow a vault
    // symlink to disclose or overwrite an external file.
    let current = root;
    for (const segment of normalized.split('/')) {
      current = path.join(current, segment);
      const stat = await fsp.lstat(current).catch(() => null);
      if (stat?.isSymbolicLink()) {
        throw new GitServiceError(tCurrent('git.service.restoreSymlinkRejected'), 'INVALID_PATH');
      }
    }

    const git = this.git(root);
    if (!/^[0-9a-f]{7,64}$/i.test(commit))
      throw new GitServiceError('INVALID_COMMIT', 'INVALID_COMMIT');
    const tracked = await git.raw([
      '--literal-pathspecs',
      'ls-tree',
      '-r',
      '-z',
      commit,
      '--',
      normalized,
    ]);
    if (
      !/^100(644|755) blob /.test(tracked) ||
      tracked.slice(tracked.indexOf('\t') + 1) !== normalized + '\0'
    ) {
      throw new GitServiceError(tCurrent('git.service.restoreNotInCommit'), 'INVALID_PATH');
    }
    return normalized;
  }

  private remoteOperationError(action: 'pull' | 'push' | 'sync', error: unknown): GitServiceError {
    const text = sanitizeRemoteText(errorMessage(error));
    const kind = classifyRemoteFailure(error);
    if (kind === 'conflict')
      return new GitServiceError(
        tCurrent(`git.service.remoteConflict.${action}`, { message: text }),
        'MERGE_CONFLICT',
        { cause: error },
      );
    if (kind === 'network')
      return new GitServiceError(
        tCurrent(`git.service.remoteNetworkFailed.${action}`, { message: text }),
        'NETWORK_ERROR',
        { cause: error },
      );
    return new GitServiceError(
      tCurrent(`git.service.remoteFailed.${action}`, { message: text }),
      kind === 'auth' ? 'AUTH_FAILED' : 'REMOTE_OPERATION_FAILED',
      { cause: error },
    );
  }
}

interface TemplateBlock {
  start: number;
  end: number;
  bytes: Buffer;
}

/** Find the next line-boundary match, continuing past inline false positives. */
function findNextTemplateBlock(input: Buffer, bytes: Buffer, from: number): TemplateBlock | null {
  let search = from;
  while (search < input.length) {
    const index = input.indexOf(bytes, search);
    if (index < 0) return null;
    if (index === 0 || input[index - 1] === 0x0a) {
      return { start: index, end: index + bytes.length, bytes };
    }
    search = index + 1;
  }
  return null;
}

/** Find all complete template bodies at line boundaries without decoding user bytes. */
function findTemplateBlocks(input: Buffer, variants: Buffer[]): TemplateBlock[] {
  const blocks: TemplateBlock[] = [];
  let cursor = 0;
  while (cursor < input.length) {
    const candidates = variants
      .map((bytes) => findNextTemplateBlock(input, bytes, cursor))
      .filter((block): block is TemplateBlock => block !== null)
      .sort((left, right) => left.start - right.start || right.bytes.length - left.bytes.length);
    const found = candidates[0];
    if (!found) break;
    blocks.push(found);
    cursor = found.end;
  }
  return blocks;
}

/** Remove template bodies only; adjacent user line terminators always remain untouched. */
function removeTemplateBlocks(input: Buffer, blocks: TemplateBlock[]): Buffer {
  if (blocks.length === 0) return input;
  const pieces: Buffer[] = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start > cursor) pieces.push(input.subarray(cursor, block.start));
    cursor = Math.max(cursor, block.end);
  }
  if (cursor < input.length) pieces.push(input.subarray(cursor));
  return Buffer.concat(pieces);
}

function cleanSummary(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 160);
}

function normalizeNumstatPath(rawPath: string): string {
  let value = rawPath.trim();
  if (value.length > 1 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
  const renamed = value.match(/^(.*)\{(.*) => (.*)\}(.*)$/) ?? value.match(/^(.*) => (.*)$/);
  if (renamed) {
    if (renamed[3] !== undefined)
      value = `${renamed[1] ?? ''}${renamed[3] ?? ''}${renamed[4] ?? ''}`;
    else value = renamed[2] ?? value;
  }
  return value.replace(/\\/g, '/').replace(/\/+/g, '/');
}

function commitKind(message: string): GitCommit['kind'] {
  if (message.startsWith(INITIAL_MESSAGE())) return 'initial';
  if (message.startsWith(AUTO_PREFIX)) return 'auto';
  if (message.startsWith(MANUAL_PREFIX)) return 'manual';
  if (message.startsWith(RESTORE_PREFIX)) return 'restore';
  return 'other';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Remove userinfo, access tokens, and query credentials before IPC can expose text. */
export function sanitizeRemoteText(value: string): string {
  return value
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^\s/@:]+):[^\s/@]+@/gi, '$1$2:***@')
    .replace(/(authorization\s*:\s*)(?:bearer|basic|token)\s+[^\s,;"']+/gi, '$1***')
    .replace(
      /([?&](?:access_token|client_secret|api_key|apikey|token|password|passwd|secret|key)=)[^\s&#]+/gi,
      '$1***',
    )
    .replace(
      /\b((?:client[_-]?secret|api[_-]?key|access[_-]?token|secret[_-]?key|private[_-]?key|refresh[_-]?token|auth[_-]?token|password|passwd|token|secret|key)\s*[=:]\s*)["']?[^\s"',;&]+/gi,
      '$1***',
    )
    .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@');
}
