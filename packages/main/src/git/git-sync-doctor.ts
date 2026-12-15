import { randomUUID } from 'node:crypto';
import type {
  GitDoctorDiagnosis,
  GitDoctorRepairExecuteResult,
  GitDoctorRepairPrepareResult,
  GitDoctorStatusSnapshot,
  GitRepairAction,
  GitRepairPlan,
  GitSyncIssue,
  GitSyncIssueCategory,
} from '@nexnote/shared';
import type { SyncEngine } from './sync-engine';
import { GitServiceError, SELF_RESOLVABLE_CONFLICT_FILES, sanitizeRemoteText } from './sync-engine';
import type { AiService } from '../ai/ai-service';
import { tCurrent } from '@nexnote/shared';

/** 修复票据 TTL：预览到显式确认执行之间的最大窗口。 */
export const GIT_DOCTOR_TICKET_TTL_MS = 5 * 60_000;
export const GIT_REPAIR_ACTIONS: readonly GitRepairAction[] = [
  'integrate-merge',
  'integrate-rebase',
  'commit',
  'pull',
  'push',
  'abort-rebase-or-merge',
  'resolve-conflict-and-continue',
  'preserve-local-and-abort',
  'force-abort-rebase-or-merge',
];

const ISSUE_MESSAGE_KEYS: Record<string, string> = {
  NOT_A_REPOSITORY: 'git.doctor.issue.NOT_A_REPOSITORY',
  REBASE_IN_PROGRESS: 'git.doctor.issue.REBASE_IN_PROGRESS',
  MERGE_CONFLICT: 'git.doctor.issue.MERGE_CONFLICT',
  WORKTREE_DIRTY: 'git.doctor.issue.WORKTREE_DIRTY',
  NO_REMOTE: 'git.doctor.issue.NO_REMOTE',
  DIVERGED: 'git.doctor.issue.DIVERGED',
  AHEAD_REMOTE: 'git.doctor.issue.AHEAD_REMOTE',
  BEHIND_REMOTE: 'git.doctor.issue.BEHIND_REMOTE',
  SYNC_OK: 'git.doctor.issue.SYNC_OK',
  NO_VAULT: 'git.doctor.issue.NO_VAULT',
  GIT_BINARY_MISSING: 'git.doctor.issue.GIT_BINARY_MISSING',
  AUTH_FAILED: 'git.doctor.issue.AUTH_FAILED',
  NETWORK_ERROR: 'git.doctor.issue.NETWORK_ERROR',
  PUSH_REJECTED: 'git.doctor.issue.PUSH_REJECTED',
};

const MANUAL_GUIDANCE_KEYS: Record<GitSyncIssueCategory, string> = {
  conflict: 'git.doctor.manual.conflict',
  dirty: 'git.doctor.manual.dirty',
  auth: 'git.doctor.manual.auth',
  network: 'git.doctor.manual.network',
  'non-fast-forward': 'git.doctor.manual.non-fast-forward',
  'no-remote': 'git.doctor.manual.no-remote',
  'git-missing': 'git.doctor.manual.git-missing',
  unknown: 'git.doctor.manual.unknown',
};

const REPAIR_ACTION_KEYS: Record<GitRepairAction, string> = {
  'integrate-merge': 'git.doctor.integrate.merge',
  'integrate-rebase': 'git.doctor.integrate.rebase',
  commit: 'git.doctor.action.commit',
  pull: 'git.doctor.action.pull',
  push: 'git.doctor.action.push',
  'abort-rebase-or-merge': 'git.doctor.action.abort-rebase-or-merge',
  'resolve-conflict-and-continue': 'git.doctor.action.resolve-conflict-and-continue',
  'preserve-local-and-abort': 'git.doctor.action.preserve-local-and-abort',
  'force-abort-rebase-or-merge': 'git.doctor.action.force-abort-rebase-or-merge',
};

/** 分类 / 修复命令预览这类用户可读服务状态在主进程按当前语言成文。 */
function issueText(code: string): string {
  const key = ISSUE_MESSAGE_KEYS[code];
  // 未登记的 code 不应产生空消息：回退成 code 本身，保持可诊断而不是静默空白。
  return key ? tCurrent(key) : code;
}

/** 已知 code 一律查词典成文；未知 code 保留调用方传入的运行时消息（已脱敏）。 */
function issueMessage(code: string, runtimeMessage: string): string {
  return ISSUE_MESSAGE_KEYS[code] ? issueText(code) : runtimeMessage;
}

export class GitSyncDoctorError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'NO_VAULT'
      | 'INVALID_ACTION'
      | 'ACTION_NOT_ALLOWED'
      | 'INVALID_TICKET'
      | 'TICKET_EXPIRED'
      | 'ROOT_CHANGED'
      | 'STATE_DRIFT'
      | 'CONFLICT_PRESENT'
      | 'NO_OPERATION'
      | 'NO_AHEAD_TO_PRESERVE'
      | 'PRESERVE_LOCAL_FAILED'
      | 'CONFLICT_NOT_SELF_RESOLVABLE'
      | 'CONFLICT_CONTINUE_FAILED'
      | 'REPAIR_UNVERIFIED'
      | 'STATUS_FAILED',
  ) {
    super(message);
    this.name = 'GitSyncDoctorError';
  }
}

interface DoctorTicket {
  root: string;
  action: GitRepairAction;
  snapshot: GitDoctorStatusSnapshot;
  fingerprint?: Awaited<ReturnType<SyncEngine['doctorFingerprint']>>;
  expiresAt: number;
}

export interface GitSyncDoctorDeps {
  git: SyncEngine;
  /** 可选：未配置 AI 时自动降级为规则解释（explanationSource: 'rules'）。 */
  ai?: Pick<AiService, 'chatCompletion'>;
  getRoot: () => string | null;
  now?: () => number;
  ttlMs?: number;
}

function snapshotOf(
  status: {
    branch: string | null;
    changed: number;
    ahead: number;
    behind: number;
    remote: string | null;
    conflict: boolean;
    rebaseInProgress?: boolean;
  },
  fingerprint?: Awaited<ReturnType<SyncEngine['doctorFingerprint']>>,
): GitDoctorStatusSnapshot {
  const snapshot: GitDoctorStatusSnapshot = {
    branch: status.branch,
    changed: status.changed,
    ahead: status.ahead,
    behind: status.behind,
    remote: status.remote,
    conflict: status.conflict,
    rebaseInProgress: status.rebaseInProgress ?? false,
    ...(fingerprint ?? {}),
  };
  return snapshot;
}

function sameFiles(
  a: Array<{ path: string; sha256: string | null }>,
  b: Array<{ path: string; sha256: string | null }>,
): boolean {
  return (
    a.length === b.length &&
    a.every((file, index) => file.path === b[index]?.path && file.sha256 === b[index]?.sha256)
  );
}

type DoctorFingerprint = Awaited<ReturnType<SyncEngine['doctorFingerprint']>>;

/** 诊断快照若带内容指纹则直接复用，避免 prepare 二次读仓库。 */
function fingerprintFromSnapshot(snapshot: GitDoctorStatusSnapshot): DoctorFingerprint | undefined {
  return snapshot.headOid !== undefined &&
    snapshot.porcelain !== undefined &&
    snapshot.files !== undefined &&
    snapshot.remoteOid !== undefined
    ? {
        headOid: snapshot.headOid,
        remoteOid: snapshot.remoteOid,
        targetDigest: snapshot.targetDigest,
        porcelain: snapshot.porcelain,
        files: snapshot.files,
      }
    : undefined;
}

/** 发送给 AI 或渲染层之前剥离错误文本中的凭据/URL 细节。 */
export function sanitizeDiagnosticText(value: string): string {
  return sanitizeRemoteText(value).slice(0, 500);
}

/** 纯规则分类：状态码优先，其次错误文本启发式。冲突永远最先判定（不自动覆盖）。 */
export function classifySyncIssue(input: {
  repository: boolean;
  conflict: boolean;
  rebaseInProgress?: boolean;
  changed: number;
  ahead: number;
  behind: number;
  remote: string | null;
}): { category: GitSyncIssueCategory; code: string; message: string } {
  if (!input.repository)
    return {
      category: 'git-missing',
      code: 'NOT_A_REPOSITORY',
      message: issueText('NOT_A_REPOSITORY'),
    };
  // DEV-082: rebase/merge paused state surfaces before unmerged-index conflicts
  // because it covers the wider window where the user is locked out of
  // committing even though git status may not yet report unmerged entries.
  if (input.rebaseInProgress) {
    return {
      category: 'conflict',
      code: 'REBASE_IN_PROGRESS',
      message: issueText('REBASE_IN_PROGRESS'),
    };
  }
  if (input.conflict)
    return {
      category: 'conflict',
      code: 'MERGE_CONFLICT',
      message: issueText('MERGE_CONFLICT'),
    };
  if (input.changed > 0)
    return {
      category: 'dirty',
      code: 'WORKTREE_DIRTY',
      message: tCurrent('git.doctor.issue.WORKTREE_DIRTY', { count: input.changed }),
    };
  if (!input.remote)
    return {
      category: 'no-remote',
      code: 'NO_REMOTE',
      message: issueText('NO_REMOTE'),
    };
  if (input.ahead > 0 && input.behind > 0)
    return {
      category: 'non-fast-forward',
      code: 'DIVERGED',
      message: issueText('DIVERGED'),
    };
  if (input.behind > 0 || input.ahead > 0)
    return {
      category: 'non-fast-forward',
      code: input.behind > 0 ? 'BEHIND_REMOTE' : 'AHEAD_REMOTE',
      message:
        input.behind > 0
          ? tCurrent('git.doctor.issue.BEHIND_REMOTE', { count: input.behind })
          : tCurrent('git.doctor.issue.AHEAD_REMOTE', { count: input.ahead }),
    };
  return {
    category: 'unknown',
    code: 'SYNC_OK',
    message: issueText('SYNC_OK'),
  };
}

/** 从异常文本/错误码分类（statusFor 抛出时的兜底路径）。 */
export function classifySyncError(error: unknown): {
  category: GitSyncIssueCategory;
  code: string;
  message: string;
} {
  const text = sanitizeDiagnosticText(
    error instanceof Error ? error.message : typeof error === 'string' ? error : String(error),
  );
  const code = (error as { code?: string } | null)?.code;
  if (code === 'GIT_BINARY_MISSING' || /bundled Git|GIT_BINARY_MISSING|git binary/i.test(text))
    return {
      category: 'git-missing',
      code: 'GIT_BINARY_MISSING',
      message: issueText('GIT_BINARY_MISSING'),
    };
  if (
    /Authentication failed|auth|credential|permission denied|403|could not read from remote/i.test(
      text,
    )
  )
    return {
      category: 'auth',
      code: 'AUTH_FAILED',
      message: issueText('AUTH_FAILED'),
    };
  if (
    /network|timed? ?out|timeout|ENOTFOUND|EAI_AGAIN|could not resolve|connection refused|offline/i.test(
      text,
    )
  )
    return {
      category: 'network',
      code: 'NETWORK_ERROR',
      message: issueText('NETWORK_ERROR'),
    };
  if (/non-fast-forward|fetch first|rejected|divergent/i.test(text))
    return {
      category: 'non-fast-forward',
      code: 'PUSH_REJECTED',
      message: issueText('PUSH_REJECTED'),
    };
  if (/CONFLICT|unmerged/i.test(text))
    return {
      category: 'conflict',
      code: 'MERGE_CONFLICT',
      message: issueText('MERGE_CONFLICT'),
    };
  return { category: 'unknown', code: code ?? 'UNKNOWN', message: text };
}

/** 规则层修复计划：conflict 永不自动修复。 */
function planFor(
  category: GitSyncIssueCategory,
  status: {
    changed: number;
    ahead: number;
    behind: number;
    remote: string | null;
    rebaseInProgress?: boolean;
  },
  conflictFiles: string[] = [],
): {
  action: GitRepairAction | null;
  allowedAction: GitRepairAction | null;
  plan: Omit<GitRepairPlan, 'action' | 'commandPreview'> & { commandPreview: string | null };
} {
  const manual = {
    requiresConfirmation: false,
    safe: false,
    manualGuidance: tCurrent(MANUAL_GUIDANCE_KEYS[category]),
  };
  switch (category) {
    case 'conflict':
      // DEV-090: 暂停的 rebase 若只冲突在应用自有文件（.gitignore 等）上，默认动作改为
      // 「解决冲突并继续」——同步真正完成，用户不需要再手动操作。只有冲突文件全部可
      // 自动收敛时才推荐它；一旦涉及用户笔记，退回 DEV-083 的「保留笔记并中止」。
      if (
        status.rebaseInProgress &&
        conflictFiles.length > 0 &&
        conflictFiles.every((file) => SELF_RESOLVABLE_CONFLICT_FILES.includes(file))
      ) {
        return {
          action: 'resolve-conflict-and-continue',
          allowedAction: 'resolve-conflict-and-continue',
          plan: {
            ...manual,
            requiresConfirmation: true,
            safe: true,
            commandPreview: tCurrent(REPAIR_ACTION_KEYS['resolve-conflict-and-continue']),
          },
        };
      }
      // DEV-083: rebase/merge 暂停时的默认推荐动作改为「保留本地 ahead 提交并中止」。
      // 这避免了 `git rebase --abort` 把用户未推送的笔记提交也撤回的副作用——
      // 用户感知到的「内容被还原」正是这个根源。
      // 旧的 `abort-rebase-or-merge` 仍然保留在白名单里供显式降级使用。
      if (status.rebaseInProgress) {
        return {
          action: 'preserve-local-and-abort',
          allowedAction: 'preserve-local-and-abort',
          plan: {
            ...manual,
            requiresConfirmation: true,
            safe: true,
            commandPreview: tCurrent(REPAIR_ACTION_KEYS['preserve-local-and-abort']),
          },
        };
      }
      return { action: null, allowedAction: null, plan: { ...manual, commandPreview: null } };
    case 'dirty':
      return {
        action: 'commit',
        allowedAction: 'commit',
        plan: {
          ...manual,
          requiresConfirmation: true,
          safe: true,
          commandPreview: tCurrent(REPAIR_ACTION_KEYS.commit),
        },
      };
    case 'non-fast-forward':
      if (status.remote && status.ahead > 0 && status.behind > 0)
        return { action: null, allowedAction: null, plan: { ...manual, commandPreview: null } }; // 分叉必须人工
      if (status.remote && status.behind > 0 && status.changed === 0)
        return {
          action: 'pull',
          allowedAction: 'pull',
          plan: {
            ...manual,
            requiresConfirmation: true,
            safe: true,
            commandPreview: tCurrent(REPAIR_ACTION_KEYS.pull),
          },
        };
      if (status.remote && status.ahead > 0 && status.behind === 0)
        return {
          action: 'push',
          allowedAction: 'push',
          plan: {
            ...manual,
            requiresConfirmation: true,
            safe: true,
            commandPreview: tCurrent(REPAIR_ACTION_KEYS.push),
          },
        };
      return { action: null, allowedAction: null, plan: { ...manual, commandPreview: null } };
    default:
      return { action: null, allowedAction: null, plan: { ...manual, commandPreview: null } };
  }
}

/** 规则解释（AI 不可用时的降级文案）。 */
function ruleExplanation(issue: GitSyncIssue, snapshot: GitDoctorStatusSnapshot): string {
  const detail: string[] = [
    issueMessage(issue.code, issue.message),
    ...(snapshot.branch ? [tCurrent('git.doctor.status.branch', { branch: snapshot.branch })] : []),
    ...(snapshot.changed > 0
      ? [tCurrent('git.doctor.status.changed', { count: snapshot.changed })]
      : []),
    ...(snapshot.ahead > 0 ? [tCurrent('git.doctor.status.ahead', { count: snapshot.ahead })] : []),
    ...(snapshot.behind > 0
      ? [tCurrent('git.doctor.status.behind', { count: snapshot.behind })]
      : []),
    ...(!snapshot.remote && snapshot.branch ? [tCurrent('git.doctor.status.noRemote')] : []),
  ];
  return detail.join(tCurrent('git.doctor.status.separator'));
}

/**
 * 主进程 Git 同步诊断/修复编排：
 * - 诊断只读（dry-run），修复必须先 prepare（生成一次性 ticket）再显式 execute；
 * - AI 仅用于生成脱敏解释文案，从不解析为命令；未配置时规则降级；
 * - 禁止 reset --hard / clean / checkout -- . / push --force；冲突只列文件并引导人工。
 */
export class GitSyncDoctor {
  private readonly tickets = new Map<string, DoctorTicket>();
  private readonly now: () => number;
  private readonly ttlMs: number;

  constructor(private readonly deps: GitSyncDoctorDeps) {
    this.now = deps.now ?? Date.now;
    this.ttlMs = deps.ttlMs ?? GIT_DOCTOR_TICKET_TTL_MS;
  }

  /** 只读诊断（dry-run）：不产生任何写操作。 */
  async diagnose(): Promise<GitDoctorDiagnosis> {
    const root = this.deps.getRoot();
    if (!root) {
      const snapshot: GitDoctorStatusSnapshot = {
        branch: null,
        changed: 0,
        ahead: 0,
        behind: 0,
        remote: null,
        conflict: false,
      };
      const issue: GitSyncIssue = {
        category: 'git-missing',
        code: 'NO_VAULT',
        message: issueText('NO_VAULT'),
      };
      return {
        issue,
        plan: {
          action: null,
          commandPreview: null,
          requiresConfirmation: false,
          safe: false,
          manualGuidance: tCurrent(MANUAL_GUIDANCE_KEYS.unknown),
        },
        conflictFiles: [],
        explanation: issue.message,
        explanationSource: 'rules',
        status: snapshot,
      };
    }
    let snapshot: GitDoctorStatusSnapshot;
    let classified: ReturnType<typeof classifySyncIssue>;
    let conflictFiles: string[] = [];
    try {
      const status = await this.deps.git.statusFor(root);
      [snapshot] = await this.captureSnapshot(root, status);
      classified = classifySyncIssue(status);
      conflictFiles = await this.conflictFiles(root, status.conflict);
    } catch (error) {
      const classifiedError = classifySyncError(error);
      snapshot = {
        branch: null,
        changed: 0,
        ahead: 0,
        behind: 0,
        remote: null,
        conflict: false,
      };
      classified = {
        category: classifiedError.category,
        code: classifiedError.code,
        message: classifiedError.message,
      };
    }
    const allowedFiles =
      conflictFiles.length === 1 &&
      conflictFiles[0] === '.gitignore' &&
      (await this.deps.git.canRepairTemplate(root))
        ? conflictFiles
        : [];
    const { action, plan } = planFor(classified.category, snapshot, allowedFiles);
    const base = ruleExplanation(classified, snapshot);

    return {
      issue: classified,
      plan: { action, ...plan },
      conflictFiles,
      explanation: base,
      explanationSource: 'rules',
      status: snapshot,
    };
  }

  /**
   * 预览修复（仍不写仓库）：校验类别允许该 action 后签发一次性 ticket，
   * 绑定 root + 当前状态快照 + TTL。
   */
  async prepare(action: GitRepairAction): Promise<GitDoctorRepairPrepareResult> {
    if (!GIT_REPAIR_ACTIONS.includes(action))
      throw new GitSyncDoctorError(
        tCurrent('git.doctor.error.INVALID_ACTION', { action: String(action) }),
        'INVALID_ACTION',
      );
    const diagnosis = await this.diagnose();
    const { category, code } = diagnosis.issue;
    // DEV-082: REBASE_IN_PROGRESS keeps the user inside the conflict category
    // but the doctor offers a one-click abort — let prepare proceed so the
    // ticket pipeline can show the action button in the dialog.
    if (category === 'conflict' && code !== 'REBASE_IN_PROGRESS')
      throw new GitSyncDoctorError(
        tCurrent('git.doctor.error.CONFLICT_PRESENT'),
        'CONFLICT_PRESENT',
      );
    const allowedAction = diagnosis.plan.action;
    // DEV-083: REBASE_IN_PROGRESS 的 plan 默认推荐 preserve-local-and-abort，
    // 但弹窗同时提供 force-abort（用户显式放弃本地）与旧 abort 入口；
    // 三个 abort 系 action 都被允许签发票据，安全边界由 execute 的
    // TOCTOU + SyncEngine 层保持。
    // DEV-090: 冲突可自动收敛时额外允许 resolve-conflict-and-continue。
    const abortFamily: readonly GitRepairAction[] = [
      'abort-rebase-or-merge',
      'preserve-local-and-abort',
      'force-abort-rebase-or-merge',
    ];
    const actionAllowed =
      (code === 'DIVERGED' && (action === 'integrate-merge' || action === 'integrate-rebase')) ||
      allowedAction === action ||
      (code === 'REBASE_IN_PROGRESS' && abortFamily.includes(action));
    if (!actionAllowed)
      throw new GitSyncDoctorError(
        tCurrent('git.doctor.error.ACTION_NOT_ALLOWED', {
          category,
          action,
          guidance: diagnosis.plan.manualGuidance,
        }),
        'ACTION_NOT_ALLOWED',
      );
    const root = this.deps.getRoot();
    if (!root) throw new GitSyncDoctorError(issueText('NO_VAULT'), 'NO_VAULT');
    const fingerprint = fingerprintFromSnapshot(diagnosis.status);
    this.sweepExpired();
    const ticket = randomUUID();
    this.tickets.set(ticket, {
      root,
      action,
      snapshot: diagnosis.status,
      ...(fingerprint ? { fingerprint } : {}),
      expiresAt: this.now() + this.ttlMs,
    });
    return { diagnosis, ticket, ticketExpiresAt: this.now() + this.ttlMs };
  }

  /**
   * 显式确认执行：ticket 一次性消费 + TTL + root/action/status 三重 TOCTOU 校验。
   * 只调用 SyncEngine 既有安全路径（commitManual / pull / push），无其它命令入口。
   */
  async execute(ticket: string): Promise<GitDoctorRepairExecuteResult> {
    const entry = this.tickets.get(ticket);
    if (!entry)
      throw new GitSyncDoctorError(tCurrent('git.doctor.error.INVALID_TICKET'), 'INVALID_TICKET');
    this.tickets.delete(ticket); // 一次性：无论成败都消费
    return this.deps.git.runDoctor(entry.root, async (tx) => {
      if (entry.expiresAt <= this.now())
        throw new GitSyncDoctorError(tCurrent('git.doctor.error.TICKET_EXPIRED'), 'TICKET_EXPIRED');
      if (this.deps.getRoot() !== entry.root)
        throw new GitSyncDoctorError(tCurrent('git.doctor.error.ROOT_CHANGED'), 'ROOT_CHANGED');
      // TOCTOU：execute 前重新取完整快照（含内容指纹），与 prepare 时不一致即拒绝。
      // statusFor 失败时以稳定错误码返回，避免原始异常消息经 IPC 暴露。
      let status;
      try {
        status = await this.deps.git.statusFor(entry.root);
      } catch {
        throw new GitSyncDoctorError(tCurrent('git.doctor.error.STATUS_FAILED'), 'STATUS_FAILED');
      }
      const [snapshot, fingerprint] = await this.captureSnapshot(entry.root, status);
      const sameRootState =
        snapshot.branch === entry.snapshot.branch &&
        snapshot.changed === entry.snapshot.changed &&
        snapshot.ahead === entry.snapshot.ahead &&
        snapshot.behind === entry.snapshot.behind &&
        snapshot.remote === entry.snapshot.remote &&
        snapshot.conflict === entry.snapshot.conflict;
      const sameContent =
        entry.fingerprint !== undefined &&
        fingerprint !== undefined &&
        entry.fingerprint.headOid === fingerprint.headOid &&
        entry.fingerprint.remoteOid === fingerprint.remoteOid &&
        entry.fingerprint.targetDigest === fingerprint.targetDigest &&
        entry.fingerprint.porcelain === fingerprint.porcelain &&
        sameFiles(entry.fingerprint.files, fingerprint.files);
      // DEV-082/083: a rebase that ended on its own between prepare and execute
      // is the only drift we want to translate into NO_OPERATION rather than the
      // blanket STATE_DRIFT. Resolve that case first so users get an accurate
      // "already resolved" message instead of "you must re-diagnose".
      if (
        (entry.action === 'abort-rebase-or-merge' ||
          entry.action === 'preserve-local-and-abort' ||
          entry.action === 'force-abort-rebase-or-merge' ||
          entry.action === 'resolve-conflict-and-continue') &&
        !(snapshot.rebaseInProgress ?? false)
      )
        throw new GitSyncDoctorError(tCurrent('git.doctor.error.NO_OPERATION'), 'NO_OPERATION');
      if (!sameRootState || !sameContent)
        throw new GitSyncDoctorError(tCurrent('git.doctor.error.STATE_DRIFT'), 'STATE_DRIFT');
      // DEV-082: a true unmerged-index conflict still aborts even for the abort
      // action — `git rebase --abort` may refuse to run when the user has staged
      // partial resolutions that diverge from the original HEAD, so refuse early.
      // A paused rebase can have an unmerged index; the service backs up the
      // original branch before aborting, without trying to replay the conflict.
      // DEV-090: resolve-conflict-and-continue exists precisely to consume that
      // unmerged index, so it is allowed through this guard too.
      if (
        snapshot.conflict &&
        entry.action !== 'abort-rebase-or-merge' &&
        entry.action !== 'preserve-local-and-abort' &&
        entry.action !== 'force-abort-rebase-or-merge' &&
        entry.action !== 'resolve-conflict-and-continue'
      )
        throw new GitSyncDoctorError(
          tCurrent('git.doctor.error.CONFLICT_PRESENT'),
          'CONFLICT_PRESENT',
        );

      const evidence = JSON.stringify([
        fingerprint!.stableDigest,
        fingerprint!.headOid,
        fingerprint!.remoteOid,
        fingerprint!.porcelain,
        fingerprint!.files,
      ]);
      return this.deps.git.attemptRepair(tx, entry.action, evidence, async () => {
        let message: string;
        let preserve: GitDoctorRepairExecuteResult['preserve'] | undefined;
        if (entry.action === 'integrate-merge' || entry.action === 'integrate-rebase') {
          if (!fingerprint?.headOid || !fingerprint.remoteOid)
            throw new GitSyncDoctorError(tCurrent('git.doctor.error.STATE_DRIFT'), 'STATE_DRIFT');
          await this.deps.git.integrate(
            tx,
            entry.action === 'integrate-merge' ? 'merge' : 'rebase',
            fingerprint.headOid,
            fingerprint.remoteOid,
          );
          message = tCurrent('git.doctor.integrated');
        } else if (entry.action === 'commit') {
          await this.deps.git.commitManual(
            tCurrent('git.service.doctorPreSyncMessage'),
            tx,
            fingerprint,
          );
          message = tCurrent('git.doctor.result.commit');
        } else if (entry.action === 'pull') {
          await this.deps.git.pull({}, tx);
          message = tCurrent('git.doctor.result.pull');
        } else if (entry.action === 'abort-rebase-or-merge') {
          await this.deps.git.abortInProgressRebaseOrMerge(tx);
          message = tCurrent('git.doctor.result.abort');
        } else if (entry.action === 'resolve-conflict-and-continue') {
          try {
            message = (await this.deps.git.resolveConflictAndContinue(tx)).message;
          } catch (error) {
            if (error instanceof GitServiceError) {
              if (error.code === 'NO_OPERATION')
                throw new GitSyncDoctorError(error.message, 'NO_OPERATION');
              if (error.code === 'CONFLICT_NOT_SELF_RESOLVABLE')
                throw new GitSyncDoctorError(error.message, 'CONFLICT_NOT_SELF_RESOLVABLE');
              if (error.code === 'CONFLICT_CONTINUE_FAILED')
                throw new GitSyncDoctorError(error.message, 'CONFLICT_CONTINUE_FAILED');
            }
            throw error;
          }
        } else if (entry.action === 'preserve-local-and-abort') {
          let result;
          try {
            result = await this.deps.git.preserveLocalAndAbortRebaseOrMerge(tx);
          } catch (error) {
            if (error instanceof GitServiceError) {
              if (error.code === 'NO_OPERATION')
                throw new GitSyncDoctorError(error.message, 'NO_OPERATION');
              if (error.code === 'NO_AHEAD_TO_PRESERVE')
                throw new GitSyncDoctorError(error.message, 'NO_AHEAD_TO_PRESERVE');
              if (error.code === 'PRESERVE_LOCAL_FAILED')
                throw new GitSyncDoctorError(error.message, 'PRESERVE_LOCAL_FAILED');
            }
            throw error;
          }
          preserve = {
            aheadCount: result.aheadCount,
            exported: result.exported,
            replayed: result.replayed,
            preservedHead: result.preservedHead,
            recoveryRef: result.recoveryRef,
            replayStatus: result.replayStatus,
            failed: result.failed,
            recoveryDir: result.recoveryDir,
          };
          message = result.message;
        } else if (entry.action === 'force-abort-rebase-or-merge') {
          await this.deps.git.abortInProgressRebaseOrMerge(tx);
          message = tCurrent('git.doctor.result.forceAbort');
        } else {
          await this.deps.git.push(tx);
          message = tCurrent('git.doctor.result.push');
        }
        let after;
        try {
          after = await this.deps.git.statusFor(entry.root);
        } catch {
          throw new GitSyncDoctorError(
            tCurrent('git.doctor.error.STATUS_AFTER_REPAIR_FAILED'),
            'STATUS_FAILED',
          );
        }
        if (!after.repository || after.conflict || after.rebaseInProgress)
          throw new GitSyncDoctorError(
            tCurrent('git.doctor.error.STATUS_AFTER_REPAIR_FAILED'),
            'REPAIR_UNVERIFIED',
          );
        const [afterSnapshot] = await this.captureSnapshot(entry.root, after);
        return { message, status: afterSnapshot, ...(preserve ? { preserve } : {}) };
      });
    });
  }

  /** 渲染层「忽略」：清空所有未消费票据。 */
  dismiss(): void {
    this.tickets.clear();
  }

  private async fingerprintOf(
    root: string,
  ): Promise<Awaited<ReturnType<SyncEngine['doctorFingerprint']>> | undefined> {
    try {
      return await this.deps.git.doctorFingerprint(root);
    } catch {
      return undefined; // 无指纹 → execute 一律拒绝（fail-closed）
    }
  }

  /**
   * 组装快照并附加内容绑定指纹；指纹抓取失败时按无指纹处理（execute 会拒绝）。
   * 指纹只含 OID、porcelain 状态行与文件 sha256，绝不包含文件内容或凭据。
   */
  private async captureSnapshot(
    root: string,
    status: Awaited<ReturnType<SyncEngine['statusFor']>>,
  ): Promise<
    [GitDoctorStatusSnapshot, Awaited<ReturnType<SyncEngine['doctorFingerprint']>> | undefined]
  > {
    if (!status.repository)
      return [snapshotOf(status), { headOid: null, remoteOid: null, porcelain: '', files: [] }];
    try {
      const fingerprint = await this.deps.git.doctorFingerprint(root);
      return [snapshotOf(status, fingerprint), fingerprint];
    } catch {
      return [snapshotOf(status), undefined];
    }
  }

  /** 冲突文件列表（unmerged index + 冲突标记文件），只读。 */
  private async conflictFiles(root: string, conflict: boolean): Promise<string[]> {
    if (!conflict) return [];
    try {
      const output = await this.deps.git.rawStatusPorcelain(root);
      return output;
    } catch {
      return [];
    }
  }

  private explanation?: {
    root: string | null;
    content: string;
    ticket: string;
    expires: number;
    base: string;
  };

  async previewExplanation() {
    const root = this.deps.getRoot();
    const diagnosis = await this.diagnose();
    if (!root || this.deps.getRoot() !== root) throw Error('STALE_VAULT');
    const { issue, status } = diagnosis;
    const content =
      '请用简体中文解释此 Git 同步状态及安全下一步。只输出简短说明，不输出命令或索要凭据。\\n' +
      JSON.stringify({
        category: issue.category,
        code: issue.code,
        ahead: status.ahead,
        behind: status.behind,
        changed: status.changed,
        conflict: status.conflict,
      });
    const ticket = randomUUID();
    this.explanation = {
      root,
      content,
      ticket,
      expires: this.now() + this.ttlMs,
      base: diagnosis.explanation,
    };
    return { ticket, content };
  }

  async confirmExplanation(ticket: string): Promise<{ text: string; source: 'ai' | 'rules' }> {
    const preview = this.explanation;
    this.explanation = undefined;
    if (
      !preview ||
      ticket !== preview.ticket ||
      preview.root !== this.deps.getRoot() ||
      preview.expires <= this.now()
    )
      throw Error('EXPLANATION_EXPIRED');
    const { base, content } = preview;
    if (!this.deps.ai) return { text: base, source: 'rules' };
    try {
      const result = await this.deps.ai.chatCompletion({
        feature: 'chat',
        messages: [{ role: 'user', content }],
      });
      const text = result.content.trim();
      // 防御：若模型仍返回了命令样式文本，丢弃并降级为规则文案。
      if (
        !text ||
        /\b(git\s+\w+|rm\s+-rf|reset\s+--hard|checkout\s+--|clean\b)/i.test(text) ||
        text.length > 800
      )
        return { text: base, source: 'rules' };
      return { text: sanitizeDiagnosticText(text), source: 'ai' };
    } catch {
      return { text: base, source: 'rules' };
    }
  }

  private sweepExpired(): void {
    const now = this.now();
    for (const [ticket, entry] of this.tickets)
      if (entry.expiresAt <= now) this.tickets.delete(ticket);
  }
}
