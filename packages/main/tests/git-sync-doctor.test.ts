import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setCurrentLanguage } from '@nexnote/shared';
import {
  GIT_DOCTOR_TICKET_TTL_MS,
  GIT_REPAIR_ACTIONS,
  GitSyncDoctor,
  GitSyncDoctorError,
  classifySyncError,
  classifySyncIssue,
  sanitizeDiagnosticText,
} from '../src/git/git-sync-doctor';
import type { SyncEngine } from '../src/git/sync-engine';
import { GitServiceError } from '../src/git/sync-engine';
import type { GitStatus } from '@nexnote/shared';

// Silence @typescript-eslint/no-unused-vars when the only references live inside
// describe.runIf() blocks that ESLint's parser occasionally mis-scopes. The
// sentinel is never read at runtime.
const _gitServiceErrorRef = GitServiceError;
void _gitServiceErrorRef;

/** 可控 SyncEngine 替身：statusFor / commitManual / pull / push 全部可编程。 */
type FakeGit = SyncEngine & {
  statusFor: ReturnType<typeof vi.fn>;
  commitManual: ReturnType<typeof vi.fn>;
  pull: ReturnType<typeof vi.fn>;
  push: ReturnType<typeof vi.fn>;
  doctorFingerprint: ReturnType<typeof vi.fn>;
};
function fakeGit(status: Partial<GitStatus> = {}): FakeGit {
  return {
    attemptRepair: (
      _tx: unknown,
      _action: string,
      _evidence: string,
      run: () => Promise<unknown>,
    ) => run(),
    runDoctor: (_root: string, action: () => Promise<unknown>) => action(),
    statusFor: vi.fn(async (): Promise<GitStatus> => ({
      repository: true,
      branch: 'main',
      changed: 0,
      ahead: 0,
      behind: 0,
      remote: 'origin',
      conflict: false,
      rebaseInProgress: false,
      usingSystemGit: false,
      ...status,
    })),
    commitManual: vi.fn(async () => ({ message: 'committed', status: {} as GitStatus })),
    pull: vi.fn(async () => ({ message: 'pulled', status: {} as GitStatus })),
    push: vi.fn(async () => ({ message: 'pushed', status: {} as GitStatus })),
    canRepairTemplate: vi.fn(async () => true),
    rawStatusPorcelain: vi.fn(async () => [] as string[]),
    doctorFingerprint: vi.fn(async () => ({
      headOid: 'head-1',
      remoteOid: 'remote-1',
      porcelain: ' M note.md',
      files: [{ path: 'note.md', sha256: 'hash-1' }],
    })),
  } as unknown as FakeGit;
}

function doctorWith(
  git: FakeGit,
  opts: { ai?: object; root?: string | null; now?: () => number; ttlMs?: number } = {},
) {
  let root = opts.root !== undefined ? opts.root : '/vault/a';
  const doctor = new GitSyncDoctor({
    git,
    ai: opts.ai as never,
    getRoot: () => root,
    ...(opts.now ? { now: opts.now } : {}),
    ...(opts.ttlMs !== undefined ? { ttlMs: opts.ttlMs } : {}),
  });
  return {
    doctor,
    setRoot(next: string | null) {
      root = next;
    },
  };
}

describe('classifySyncIssue（规则优先分类）', () => {
  const ok = {
    repository: true,
    conflict: false,
    changed: 0,
    ahead: 0,
    behind: 0,
    remote: 'origin',
  };
  it('非仓库 → git-missing', () => {
    expect(classifySyncIssue({ ...ok, repository: false }).category).toBe('git-missing');
  });
  it('冲突最优先 → conflict', () => {
    expect(
      classifySyncIssue({ ...ok, conflict: true, changed: 3, ahead: 1, behind: 1 }).category,
    ).toBe('conflict');
  });
  it('脏工作区 → dirty', () => {
    expect(classifySyncIssue({ ...ok, changed: 2 }).category).toBe('dirty');
  });
  it('无远程 → no-remote', () => {
    expect(classifySyncIssue({ ...ok, remote: null }).category).toBe('no-remote');
  });
  it('分叉/落后 → non-fast-forward', () => {
    expect(classifySyncIssue({ ...ok, ahead: 1, behind: 2 }).category).toBe('non-fast-forward');
    expect(classifySyncIssue({ ...ok, behind: 2 }).category).toBe('non-fast-forward');
  });
  it('全部正常 → unknown/SYNC_OK', () => {
    const r = classifySyncIssue(ok);
    expect(r.category).toBe('unknown');
    expect(r.code).toBe('SYNC_OK');
  });
});

describe('ADR-0023 doctor service text language authority', () => {
  const ok = {
    repository: true,
    conflict: false,
    changed: 0,
    ahead: 0,
    behind: 0,
    remote: 'origin',
  };
  beforeEach(() => setCurrentLanguage('en-US'));
  afterEach(() => setCurrentLanguage('zh-CN'));

  it('classifies known issue codes and stable errors in English', () => {
    expect(classifySyncIssue({ ...ok, changed: 2 }).message).toBe(
      'The worktree has 2 uncommitted changes',
    );
    expect(classifySyncError(new Error('Authentication failed')).message).toBe(
      'Remote authentication failed',
    );
  });

  it('known issue codes resolve from the catalog instead of a hard-coded fallback', () => {
    expect(classifySyncIssue({ ...ok, repository: false }).message).toBe(
      'The current directory is not a Git repository',
    );
    expect(classifySyncIssue({ ...ok, remote: null }).message).toBe(
      'The current branch has no remote configured',
    );
    expect(classifySyncIssue({ ...ok, ahead: 1, behind: 1 }).message).toBe(
      'The local and remote branches have diverged',
    );
    expect(classifySyncIssue(ok).message).toBe('Local and remote are in sync');
    expect(
      classifySyncError(
        Object.assign(new Error('bundled Git missing'), { code: 'GIT_BINARY_MISSING' }),
      ).message,
    ).toBe('The Git executable is unavailable');
  });

  it('unknown codes keep the sanitized runtime message as the upstream boundary', () => {
    expect(classifySyncError(new Error('fatal: unrelated plumbing failure')).message).toBe(
      'fatal: unrelated plumbing failure',
    );
  });
});

describe('classifySyncError（异常分类兜底）', () => {
  it('认证错误 → auth', () => {
    expect(classifySyncError(new Error('Authentication failed for https://x/y.git')).category).toBe(
      'auth',
    );
  });
  it('网络错误 → network', () => {
    expect(
      classifySyncError(new Error('fatal: unable to access: Could not resolve host: x')).category,
    ).toBe('network');
  });
  it.each([
    'fatal: unable to access https://github.com/example/repo.git/: schannel: server closed abruptly (missing close_notify)',
    'fatal: unable to access https://github.com/example/repo.git/: Recv failure: Connection was reset',
    'fatal: unable to access https://github.com/example/repo.git/: Connection was reset',
  ])('TLS/连接重置文本 → network / NETWORK_ERROR: %s', (message) => {
    expect(classifySyncError(new Error(message))).toMatchObject({
      category: 'network',
      code: 'NETWORK_ERROR',
    });
  });
  it.each(['ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH'])(
    'Node network error code %s → network / NETWORK_ERROR',
    (code) => {
      expect(
        classifySyncError(Object.assign(new Error('transport aborted'), { code })),
      ).toMatchObject({ category: 'network', code: 'NETWORK_ERROR' });
    },
  );
  it('non-fast-forward → non-fast-forward', () => {
    expect(
      classifySyncError(
        new Error('Updates were rejected because the remote contains work (non-fast-forward)'),
      ).category,
    ).toBe('non-fast-forward');
  });
  it('Git 二进制缺失 → git-missing', () => {
    expect(
      classifySyncError(
        Object.assign(new Error('bundled Git 缺失'), { code: 'GIT_BINARY_MISSING' }),
      ).category,
    ).toBe('git-missing');
  });
  it('未知 → unknown', () => {
    expect(classifySyncError(new Error('奇怪错误')).category).toBe('unknown');
  });
});

describe('DEV-128 actionable error copy', () => {
  afterEach(() => setCurrentLanguage('zh-CN'));

  it.each([
    ['zh-CN', '当前同步状态已变化'],
    ['en-US', 'The sync state changed'],
  ] as const)(
    'ACTION_NOT_ALLOWED uses localized issue prose without raw Git tokens (%s)',
    async (language, prefix) => {
      setCurrentLanguage(language);
      const git = fakeGit({ ahead: 2 });
      const { doctor } = doctorWith(git);
      const error = (await doctor.prepare('commit').catch((caught) => caught)) as Error & {
        code?: string;
      };
      expect(error.code).toBe('ACTION_NOT_ALLOWED');
      expect(error.message).toContain(prefix);
      expect(error.message).not.toContain('non-fast-forward');
      expect(error.message).not.toContain('commit');
      expect(error.message).not.toContain('{category}');
      expect(error.message).not.toContain('{action}');
    },
  );
});

describe('DEV-126 parameterized diagnosis copy', () => {
  afterEach(() => setCurrentLanguage('zh-CN'));

  it('interpolates WORKTREE_DIRTY counts and omits the repeated issue sentence from explanation', async () => {
    for (const count of [1, 3]) {
      const { doctor } = doctorWith(fakeGit({ changed: count }));
      const diagnosis = await doctor.diagnose();
      expect(diagnosis.issue.message).toBe(`工作区有 ${count} 个未提交变更`);
      expect(diagnosis.explanation).toBe('当前分支 main');
      expect(diagnosis.explanation).not.toContain('{count}');
      expect(diagnosis.explanation).not.toContain('个未提交文件');
      expect(diagnosis.explanation).not.toContain(diagnosis.issue.message);
    }
  });

  it('interpolates ahead/behind counts in zh-CN without literal placeholders', async () => {
    const ahead = await doctorWith(fakeGit({ ahead: 2 })).doctor.diagnose();
    expect(ahead.issue.message).toBe('本地有 2 个提交待推送');
    expect(ahead.explanation).toBe('当前分支 main；领先远程 2 个提交');
    expect(ahead.explanation).not.toContain('{count}');

    const behind = await doctorWith(fakeGit({ behind: 3 })).doctor.diagnose();
    expect(behind.issue.message).toBe('远程有 3 个提交待拉取');
    expect(behind.explanation).toBe('当前分支 main；落后远程 3 个提交');
    expect(behind.explanation).not.toContain('{count}');
  });

  it('interpolates parameterized counts in en-US', async () => {
    setCurrentLanguage('en-US');
    const dirty = await doctorWith(fakeGit({ changed: 2 })).doctor.diagnose();
    expect(dirty.issue.message).toBe('The worktree has 2 uncommitted changes');
    expect(dirty.explanation).toBe('Current branch main');
    expect(dirty.explanation).not.toContain('{count}');
    expect(dirty.explanation).not.toContain('uncommitted files');

    const ahead = await doctorWith(fakeGit({ ahead: 2 })).doctor.diagnose();
    expect(ahead.issue.message).toBe('2 local commits are waiting to push');
    expect(ahead.explanation).toBe('Current branch main; 2 commits ahead of remote');
    expect(ahead.explanation).not.toContain('{count}');

    const behind = await doctorWith(fakeGit({ behind: 3 })).doctor.diagnose();
    expect(behind.issue.message).toBe('3 remote commits are waiting to pull');
    expect(behind.explanation).toBe('Current branch main; 3 commits behind remote');
    expect(behind.explanation).not.toContain('{count}');
  });

  it('does not repeat the issue title when no branch/context is available', async () => {
    const missing = await doctorWith(fakeGit({ repository: false })).doctor.diagnose();
    expect(missing.issue.code).toBe('NOT_A_REPOSITORY');
    expect(missing.explanation).not.toContain(missing.issue.message);

    const noVault = await doctorWith(fakeGit(), { root: null }).doctor.diagnose();
    expect(noVault.issue.code).toBe('NO_VAULT');
    expect(noVault.explanation).not.toContain(noVault.issue.message);
  });
});

describe('runtime-aware diagnose（DEV-127）', () => {
  it.each([
    ['NETWORK_ERROR', 'network', 'NETWORK_ERROR'],
    ['REMOTE_OPERATION_FAILED', 'unknown', 'SYNC_BLOCKED'],
    ['AUTH_REQUIRED', 'auth', 'AUTH_FAILED'],
    ['LOCK_BLOCKED', 'unknown', 'SYNC_BLOCKED'],
  ] as const)(
    'clean repository + blocked %s reports its runtime issue instead of SYNC_OK',
    async (code, category, issueCode) => {
      const git = fakeGit({
        runtime: { phase: 'blocked', code, retries: 1, incidents: [] },
      });
      const { doctor } = doctorWith(git);
      const diagnosis = await doctor.diagnose();
      expect(diagnosis.issue.category).toBe(category);
      expect(diagnosis.issue.code).toBe(issueCode);
      expect(diagnosis.issue.code).not.toBe('SYNC_OK');
    },
  );

  it('clean repository + healthy scheduled runtime remains SYNC_OK', async () => {
    const git = fakeGit({
      runtime: { phase: 'scheduled', retries: 0, incidents: [] },
    });
    const { doctor } = doctorWith(git);
    expect((await doctor.diagnose()).issue.code).toBe('SYNC_OK');
  });
});

describe('sanitizeDiagnosticText（脱敏）', () => {
  it('剥离 URL userinfo 凭据', () => {
    expect(sanitizeDiagnosticText('https://user:secret@github.com/a/b.git')).not.toContain(
      'secret',
    );
  });
  it('剥离 token=xxx 键值对', () => {
    expect(sanitizeDiagnosticText('fetch failed token=abc123 after retry')).not.toContain('abc123');
  });
  it('剥离 Authorization Bearer/Basic 以及凭据键（含下划线和 URL query）', () => {
    const text = sanitizeDiagnosticText(
      'Authorization: Bearer bearer-value; Authorization: Basic basic-value ' +
        'client_secret=cs-value api_key=ak-value access_token=at-value password=pw-value ' +
        'token=tok-value secret=sec-value key=key-value ' +
        'https://host/x?client_secret=url-cs&api_key=url-ak&access_token=url-at',
    );
    expect(text).toContain('Authorization: ***');
    for (const secret of [
      'bearer-value',
      'basic-value',
      'cs-value',
      'ak-value',
      'at-value',
      'pw-value',
      'tok-value',
      'sec-value',
      'key-value',
      'url-cs',
      'url-ak',
      'url-at',
    ])
      expect(text).not.toContain(secret);
  });
});

describe('GitSyncDoctor 修复计划（白名单 + 禁止破坏命令）', () => {
  it('dirty → commit；behind+clean → pull；ahead → push', async () => {
    const a = doctorWith(fakeGit({ changed: 2 }));
    expect((await a.doctor.diagnose()).plan.action).toBe('commit');
    const b = doctorWith(fakeGit({ behind: 3 }));
    expect((await b.doctor.diagnose()).plan.action).toBe('pull');
    const c = doctorWith(fakeGit({ ahead: 2 }));
    expect((await c.doctor.diagnose()).plan.action).toBe('push');
  });
  it('分叉（ahead+behind）不提供自动修复', async () => {
    const { doctor } = doctorWith(fakeGit({ ahead: 1, behind: 1 }));
    const d = await doctor.diagnose();
    expect(d.plan.action).toBeNull();
    expect(d.plan.safe).toBe(false);
  });
  it('conflict 不自动覆盖：action=null，只给人工指引', async () => {
    const { doctor } = doctorWith(fakeGit({ conflict: true }));
    const d = await doctor.diagnose();
    expect(d.issue.category).toBe('conflict');
    expect(d.plan.action).toBeNull();
    expect(d.plan.safe).toBe(false);
    expect(d.plan.manualGuidance).toContain('手动解决冲突');
  });
  it('所有 commandPreview 均不含破坏性命令', async () => {
    for (const action of GIT_REPAIR_ACTIONS) {
      const git = fakeGit(
        action === 'commit' ? { changed: 1 } : action === 'pull' ? { behind: 1 } : { ahead: 1 },
      );
      const { doctor } = doctorWith(git);
      const d = await doctor.diagnose();
      const preview = d.plan.commandPreview ?? '';
      expect(preview).toBeTruthy();
      expect(preview).not.toMatch(
        /reset\s+--hard|clean|checkout\s+--\s*\.|push\s+.*--force|push\s+-f/,
      );
    }
  });
});

describe('ticket 一次性 / TTL / 参数漂移（TOCTOU）', () => {
  it('ticket 只能消费一次；第二次 INVALID_TICKET', async () => {
    const git = fakeGit({ changed: 2 });
    git.statusFor.mockResolvedValue({
      repository: true,
      branch: 'main',
      changed: 2,
      ahead: 0,
      behind: 0,
      remote: 'origin',
      conflict: false,
      rebaseInProgress: false,
      usingSystemGit: false,
    });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    // commit 后 changed=0：execute 内部校验用同一替身状态 → 先复刻漂移再复位
    git.statusFor.mockResolvedValue({
      repository: true,
      branch: 'main',
      changed: 2,
      ahead: 0,
      behind: 0,
      remote: 'origin',
      conflict: false,
      rebaseInProgress: false,
      usingSystemGit: false,
    });
    await doctor.execute(ticket);
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'INVALID_TICKET' });
  });
  it('过期 ticket 拒绝执行（TICKET_EXPIRED）且一次性消费', async () => {
    let clock = 1_000_000;
    const git = fakeGit({ changed: 1 });
    const { doctor } = doctorWith(git, { now: () => clock, ttlMs: 60_000 });
    const { ticket } = await doctor.prepare('commit');
    clock += 61_000;
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'TICKET_EXPIRED' });
    clock += 1;
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'INVALID_TICKET' });
  });
  it('prepare 后 vault 切换 → ROOT_CHANGED，且 git 操作未被调用', async () => {
    const git = fakeGit({ changed: 1 });
    const { doctor, setRoot } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    setRoot('/vault/b');
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'ROOT_CHANGED' });
    expect(git.commitManual).not.toHaveBeenCalled();
  });
  it('状态漂移（prepare 后 changed 变化）→ STATE_DRIFT，不执行任何命令', async () => {
    const git = fakeGit({ changed: 1 });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    git.statusFor.mockResolvedValue({
      repository: true,
      branch: 'main',
      changed: 5,
      ahead: 0,
      behind: 0,
      remote: 'origin',
      conflict: false,
      usingSystemGit: false,
    });
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'STATE_DRIFT' });
    expect(git.commitManual).not.toHaveBeenCalled();
  });
  it('内容指纹漂移（文件 sha256）→ STATE_DRIFT，不执行命令', async () => {
    const git = fakeGit({ changed: 1 });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    git.doctorFingerprint.mockResolvedValue({
      headOid: 'head-1',
      remoteOid: 'remote-1',
      porcelain: ' M note.md',
      files: [{ path: 'note.md', sha256: 'changed-hash' }],
    });
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'STATE_DRIFT' });
    expect(git.commitManual).not.toHaveBeenCalled();
  });
  it('prepare 拒绝不属于该类别的 action（ACTION_NOT_ALLOWED）', async () => {
    const git = fakeGit({ ahead: 2 }); // 类别只允许 push
    const { doctor } = doctorWith(git);
    await expect(doctor.prepare('pull')).rejects.toMatchObject({ code: 'ACTION_NOT_ALLOWED' });
  });
  it('prepare 非法 action → INVALID_ACTION', async () => {
    const { doctor } = doctorWith(fakeGit());
    await expect(doctor.prepare('reset --hard' as never)).rejects.toMatchObject({
      code: 'INVALID_ACTION',
    });
  });
  it('conflict 状态 prepare → CONFLICT_PRESENT，不签发票据', async () => {
    const git = fakeGit({ conflict: true });
    const { doctor } = doctorWith(git);
    await expect(doctor.prepare('commit')).rejects.toMatchObject({ code: 'CONFLICT_PRESENT' });
  });
  it('dismiss 清空票据：execute → INVALID_TICKET', async () => {
    const git = fakeGit({ changed: 1 });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    doctor.dismiss();
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'INVALID_TICKET' });
  });
  it('无 vault → git-missing/NO_VAULT 诊断且不抛错', async () => {
    const { doctor } = doctorWith(fakeGit(), { root: null });
    const d = await doctor.diagnose();
    expect(d.issue.code).toBe('NO_VAULT');
  });
  it('statusFor 原始异常 → STATUS_FAILED 稳定文案，票据一次性消费', async () => {
    const git = fakeGit({ changed: 1 });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    git.statusFor.mockRejectedValue(new Error('Authorization: Bearer sk-live-abcdef123'));
    const error = await doctor.execute(ticket).catch((e: Error & { code?: string }) => e);
    expect(error).toMatchObject({ code: 'STATUS_FAILED' });
    expect(error.message).not.toContain('sk-live-abcdef123');
    expect(error.message).toBe('无法读取当前仓库状态，请重试');
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'INVALID_TICKET' });
    expect(git.commitManual).not.toHaveBeenCalled();
  });
  it('execute 走 commitManual/pull/push 既有安全路径且无其它 git 调用', async () => {
    const git = fakeGit({ changed: 1 });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('commit');
    const result = await doctor.execute(ticket);
    expect(git.commitManual).toHaveBeenCalledOnce();
    expect(result.message).toBeTruthy();
  });
});

describe('AI 解释（脱敏降级）', () => {
  it('未配置 AI → 规则降级 explanationSource=rules', async () => {
    const { doctor } = doctorWith(fakeGit({ behind: 2 }));
    const d = await doctor.diagnose();
    expect(d.explanationSource).toBe('rules');
    expect(d.explanation).toContain('落后');
  });
  it('自动诊断不调用 AI，只有确认一次性预览才发送', async () => {
    const ai = { chatCompletion: vi.fn(async () => ({ content: '远程有新版本，拉取即可同步。' })) };
    const { doctor } = doctorWith(fakeGit({ behind: 2 }), { ai });
    await doctor.diagnose();
    const preview = await doctor.previewExplanation();
    expect(ai.chatCompletion).not.toHaveBeenCalled();
    const d = await doctor.confirmExplanation(preview.ticket);
    expect(d.source).toBe('ai');
    expect(ai.chatCompletion).toHaveBeenCalledExactlyOnceWith({
      feature: 'chat',
      messages: [{ role: 'user', content: preview.content }],
    });
    await expect(doctor.confirmExplanation(preview.ticket)).rejects.toThrow();
    expect(ai.chatCompletion).toHaveBeenCalledOnce();
  });
  it('AI 失败 → 规则降级不抛错', async () => {
    const ai = {
      chatCompletion: vi.fn(async () => {
        throw new Error('AI_NOT_CONFIGURED');
      }),
    };
    const { doctor } = doctorWith(fakeGit({ behind: 2 }), { ai });
    const preview = await doctor.previewExplanation();
    const d = await doctor.confirmExplanation(preview.ticket);
    expect(d.source).toBe('rules');
  });
  it('AI 返回命令样式文本 → 丢弃降级为规则', async () => {
    const ai = {
      chatCompletion: vi.fn(async () => ({ content: '请执行 git reset --hard origin/main' })),
    };
    const { doctor } = doctorWith(fakeGit({ behind: 2 }), { ai });
    const preview = await doctor.previewExplanation();
    const d = await doctor.confirmExplanation(preview.ticket);
    expect(d.source).toBe('rules');
    expect(d.text).not.toContain('reset');
  });
});

describe('常量', () => {
  it('TTL 默认 5 分钟；中止操作必须先保留本地内容', () => {
    expect(GIT_DOCTOR_TICKET_TTL_MS).toBe(5 * 60_000);
    expect(GIT_REPAIR_ACTIONS).toEqual([
      'integrate-merge',
      'integrate-rebase',
      'commit',
      'pull',
      'push',
      'resolve-conflict-and-continue',
      'preserve-local-and-abort',
    ]);
  });
  it('GitSyncDoctorError 携带稳定 code', () => {
    expect(new GitSyncDoctorError('x', 'TICKET_EXPIRED').code).toBe('TICKET_EXPIRED');
  });
});

describe('DEV-082 rebase-in-progress 路径', () => {
  it('classifySyncIssue 在 rebaseInProgress 时返回 REBASE_IN_PROGRESS，conflict 字段不抢占', () => {
    const base = {
      repository: true,
      changed: 0,
      ahead: 0,
      behind: 0,
      remote: 'origin',
    };
    expect(classifySyncIssue({ ...base, conflict: false, rebaseInProgress: true })).toMatchObject({
      category: 'conflict',
      code: 'REBASE_IN_PROGRESS',
    });
  });

  it('诊断 rebaseInProgress 时 plan.action 命中 preserve-local-and-abort（DEV-083 默认）', async () => {
    const git = fakeGit({ rebaseInProgress: true });
    const { doctor } = doctorWith(git);
    const diagnosis = await doctor.diagnose();
    expect(diagnosis.issue.code).toBe('REBASE_IN_PROGRESS');
    expect(diagnosis.plan.action).toBe('preserve-local-and-abort');
    expect(diagnosis.plan.requiresConfirmation).toBe(true);
    expect(diagnosis.plan.safe).toBe(true);
  });

  it('诊断无 rebaseInProgress 时 plan.action 为 null（保持旧 conflict 引导）', async () => {
    const git = fakeGit({ conflict: true });
    const { doctor } = doctorWith(git);
    const diagnosis = await doctor.diagnose();
    expect(diagnosis.issue.code).toBe('MERGE_CONFLICT');
    expect(diagnosis.plan.action).toBeNull();
  });

  it('命令返回成功但操作标记残留时禁止报修复成功', async () => {
    const git = fakeGit({ rebaseInProgress: true });
    git.preserveLocalAndAbortRebaseOrMerge = vi.fn(async () => ({
      message: 'verified',
      root: 'vault',
      preservedHead: 'a',
      recoveryRef: 'ref',
      replayStatus: 'not-needed' as const,
      aheadCount: 0,
      exported: 0,
      replayed: 0,
      failed: [],
      recoveryDir: 'backup',
    }));
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('preserve-local-and-abort');
    expect(ticket).toMatch(/^[0-9a-f-]{36}$/i);
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'REPAIR_UNVERIFIED' });
    expect(git.preserveLocalAndAbortRebaseOrMerge).toHaveBeenCalledOnce();
  });

  it('execute 期间 rebase 已自然结束 → NO_OPERATION，doctor 不再触发 abort', async () => {
    const git = fakeGit({ rebaseInProgress: true });
    git.preserveLocalAndAbortRebaseOrMerge = vi.fn();
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('preserve-local-and-abort');
    // simulate the rebase being resolved or aborted before the user clicked confirm
    git.statusFor.mockResolvedValue({
      repository: true,
      branch: 'main',
      changed: 0,
      ahead: 0,
      behind: 0,
      remote: 'origin',
      conflict: false,
      rebaseInProgress: false,
      usingSystemGit: false,
    });
    await expect(doctor.execute(ticket)).rejects.toMatchObject({ code: 'NO_OPERATION' });
    expect(git.preserveLocalAndAbortRebaseOrMerge).not.toHaveBeenCalled();
  });
});

describe('DEV-090 应用自有文件冲突自动解决并继续', () => {
  it('未知规则或用户手改的 .gitignore 只能保留现场', async () => {
    const git = fakeGit({ rebaseInProgress: true, conflict: true });
    git.rawStatusPorcelain = vi.fn(async () => ['.gitignore']);
    git.canRepairTemplate = vi.fn(async () => false);
    const { doctor } = doctorWith(git);
    expect((await doctor.diagnose()).plan.action).toBe('preserve-local-and-abort');
    await expect(doctor.prepare('resolve-conflict-and-continue')).rejects.toMatchObject({
      code: 'ACTION_NOT_ALLOWED',
    });
  });
  it('仅有模板证据的 .gitignore 时默认推荐 resolve-conflict-and-continue', async () => {
    const git = fakeGit({ rebaseInProgress: true, conflict: true });
    git.rawStatusPorcelain = vi.fn(async () => ['.gitignore']);
    const { doctor } = doctorWith(git);
    const diagnosis = await doctor.diagnose();
    expect(diagnosis.issue.code).toBe('REBASE_IN_PROGRESS');
    expect(diagnosis.conflictFiles).toEqual(['.gitignore']);
    expect(diagnosis.plan.action).toBe('resolve-conflict-and-continue');
  });

  it('冲突涉及用户笔记时退回 preserve-local-and-abort', async () => {
    const git = fakeGit({ rebaseInProgress: true, conflict: true });
    git.rawStatusPorcelain = vi.fn(async () => ['.gitignore', 'notes/a.md']);
    const { doctor } = doctorWith(git);
    const diagnosis = await doctor.diagnose();
    expect(diagnosis.plan.action).toBe('preserve-local-and-abort');
  });

  it('execute(resolve-conflict-and-continue) 经 TOCTOU 校验后调用 service 并返回 message', async () => {
    const git = fakeGit({ rebaseInProgress: true, conflict: true });
    git.rawStatusPorcelain = vi.fn(async () => ['.gitignore']);
    git.resolveConflictAndContinue = vi.fn(async () => {
      git.statusFor.mockResolvedValue(await fakeGit({}).statusFor('vault'));
      return { message: '已自动解决同步冲突并完成 rebase', status: {} as GitStatus };
    });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('resolve-conflict-and-continue');
    const result = await doctor.execute(ticket);
    expect(git.resolveConflictAndContinue).toHaveBeenCalledOnce();
    expect(result.message).toContain('完成 rebase');
  });

  it('service 拒绝非应用自有文件冲突时映射为 CONFLICT_NOT_SELF_RESOLVABLE', async () => {
    const git = fakeGit({ rebaseInProgress: true, conflict: true });
    git.rawStatusPorcelain = vi.fn(async () => ['.gitignore']);
    git.resolveConflictAndContinue = vi.fn(async () => {
      throw new GitServiceError('冲突涉及非应用自有文件', 'CONFLICT_NOT_SELF_RESOLVABLE');
    });
    const { doctor } = doctorWith(git);
    const { ticket } = await doctor.prepare('resolve-conflict-and-continue');
    await expect(doctor.execute(ticket)).rejects.toMatchObject({
      code: 'CONFLICT_NOT_SELF_RESOLVABLE',
    });
  });
});
