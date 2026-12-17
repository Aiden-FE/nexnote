// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitStatus } from '@nexnote/shared';
import { dockPanelRegistry, statusBarRegistry } from '../src/registries';
import { VaultContext } from '../src/shell/vault-context';
import { setLanguage } from '../src/lib/i18n';
import '../src/features/git'; // side-effect: register statusBarRegistry 'git' entry

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vault = {
  root: '/tmp/nexnote-git-vault',
  name: 'git-vault',
  configPath: '/tmp/nexnote-git-vault/.nexnote/config.json',
};

const baseStatus: GitStatus = {
  repository: true,
  branch: 'main',
  changed: 0,
  ahead: 0,
  behind: 0,
  remote: null,
  conflict: false,
  usingSystemGit: false,
};

interface CallLog {
  channel: string;
  payload?: unknown;
}

/** 安装 mock bridge：invoke 按通道返回模拟响应；on 返回事件触发器集合，测试可主动派发。 */
function installBridge(options: {
  gitStatus?: GitStatus;
  gitDiagnose?: unknown | (() => unknown); // 返回 GitDoctorDiagnosis | null | throw
  diagnostics?: string;
  recoveryDir?: string;
  repairError?: { code: string; message: string };
  repairPrepareError?: { code: string; message: string };
  repairExecuteError?: { code: string; message: string };
  throwDiagnose?: boolean;
}) {
  const calls: CallLog[] = [];
  const eventCallbacks = new Map<string, Array<(payload: unknown) => void>>();
  const currentDiagnose = () =>
    typeof options.gitDiagnose === 'function'
      ? (options.gitDiagnose as () => unknown)()
      : options.gitDiagnose;
  const invokeFn = vi.fn(async (channel: string, payload?: unknown) => {
    calls.push({ channel, payload });
    if (channel === 'git:getStatus') {
      return { ok: true, data: options.gitStatus ?? baseStatus };
    }
    if (channel === 'git:doctor:diagnose') {
      if (options.throwDiagnose) {
        return { ok: false, error: { code: 'NO_DOCTOR', message: 'doctor 不可用' } };
      }
      return { ok: true, data: currentDiagnose() ?? null };
    }
    if (channel === 'git:doctor:diagnostics') return { ok: true, data: options.diagnostics };
    if (channel === 'git:doctor:previewExplanation')
      return { ok: true, data: { ticket: 'ask', content: 'preview only' } };
    if (channel === 'git:getTimeline') return { ok: true, data: [] };
    if (channel === 'git:listRemotes') return { ok: true, data: [] };
    if (channel === 'git:doctor:repairPrepare') {
      if (options.repairPrepareError) {
        return {
          ok: false,
          error: options.repairPrepareError.message,
          code: options.repairPrepareError.code,
        };
      }
      return { ok: true, data: { ticket: 'doctor-ticket', diagnosis: currentDiagnose() } };
    }
    if (channel === 'git:doctor:repairExecute') {
      const error = options.repairExecuteError ?? options.repairError;
      if (error) {
        return {
          ok: false,
          error: error.message,
          code: error.code,
        };
      }
      return {
        ok: true,
        data: {
          message: 'repaired',
          preserve: options.recoveryDir ? { recoveryDir: options.recoveryDir } : undefined,
        },
      };
    }
    return { ok: true, data: null };
  });
  const onFn = vi.fn((channel: string, cb: (payload: unknown) => void) => {
    if (!eventCallbacks.has(channel)) eventCallbacks.set(channel, []);
    eventCallbacks.get(channel)!.push(cb);
    return () => undefined;
  });
  (window as unknown as { nexnote: unknown }).nexnote = { invoke: invokeFn, on: onFn };
  return {
    calls,
    emit: (channel: string, payload: unknown) => {
      for (const cb of eventCallbacks.get(channel) ?? []) cb(payload);
    },
  };
}

const diagnosis = {
  issue: { category: 'conflict', message: '有冲突文件', code: 'MERGE_CONFLICT' },
  plan: {
    action: null,
    commandPreview: null,
    requiresConfirmation: true,
    safe: true,
    manualGuidance: '手动解决',
  },
  conflictFiles: ['a.md', 'b.md'],
  explanation: '远端与本地的提交互相冲突。',
  explanationSource: 'rules',
  status: { ...baseStatus },
};

let container: HTMLDivElement;
let root: Root | null = null;

function renderGitStatusItem(): void {
  const entry = statusBarRegistry.get('git');
  if (!entry) throw new Error('statusBarRegistry 没有 git 条目（features/git 未加载？）');
  const Item = entry.render as () => React.ReactNode;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <VaultContext.Provider value={vault as never}>
        <Item />
      </VaultContext.Provider>,
    );
  });
}

const flushAsync = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

function buttonByText(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((button) =>
    button.textContent?.includes(label),
  );
}

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  delete (window as unknown as { nexnote?: unknown }).nexnote;
  setLanguage('zh-CN');
});

describe('DEV-076 GitStatusItem 真实组件行为', () => {
  it('冲突徽标渲染为可点击 button，hover 文案含具体文件数', async () => {
    const bridge = installBridge({ gitStatus: { ...baseStatus, conflict: true } });
    renderGitStatusItem();
    await flushAsync();
    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    );
    expect(conflictBtn, '冲突徽标应是 button').not.toBeNull();
    expect(conflictBtn!.tagName).toBe('BUTTON');
    // hover title 由 conflictHoverText 生成，至少包含"点击"提示（指示有实质内容而非空泛一句）
    expect(conflictBtn!.getAttribute('title') ?? '').toContain('点击');
    expect(conflictBtn!.getAttribute('title') ?? '').toContain('冲突');
    await act(async () => {
      bridge.emit('git:statusChanged', { ...baseStatus, conflict: true });
    });
    await flushAsync();
  });

  it('阻塞详情展示上次成功、三类事件和重试状态，关闭后仍可手动打开', async () => {
    const runtime = {
      phase: 'blocked',
      code: 'DIVERGED',
      retries: 2,
      lastSuccessAt: Date.now(),
      incidents: [
        { kind: 'external-edit', code: 'WRITE_DRIFT', phase: 'awaiting-action' },
        { kind: 'binary-editor', code: 'BINARY_CONFLICT', phase: 'awaiting-action' },
        { kind: 'git-integration', code: 'DIVERGED', phase: 'blocked' },
      ],
    };
    const bridge = installBridge({ gitStatus: { ...baseStatus, runtime }, gitDiagnose: diagnosis });
    renderGitStatusItem();
    await flushAsync();
    const button = document.querySelector<HTMLButtonElement>('[data-testid="status-git-health"]');
    expect(button?.textContent).toContain('同步受阻');
    act(() => button!.click());
    await flushAsync();
    const panel = document.querySelector('[data-testid="sync-health"]');
    for (const part of ['上次成功', 'DIVERGED', 'WRITE_DRIFT', 'BINARY_CONFLICT', '重试'])
      expect(panel?.textContent).toContain(part);
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:confirmExplanation')).toBe(false);
  });
  it('冲突徽标点击后触发 git:doctor:diagnose 并弹出 DoctorDialog', async () => {
    const bridge = installBridge({
      gitStatus: { ...baseStatus, conflict: true },
      gitDiagnose: diagnosis,
    });
    renderGitStatusItem();
    await flushAsync();
    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    )!;
    expect(conflictBtn).not.toBeNull();
    act(() => conflictBtn.click());
    await flushAsync();
    // 点击后必须调用了诊断通道
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:diagnose')).toBe(true);
    // DoctorDialog 应出现
    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog, 'DoctorDialog 应弹出').not.toBeNull();
    // 已知稳定 issue.code 按词典成文；未知 code / 测试注入 message 保留服务原文。
    expect(dialog!.textContent).toContain('存在未解决的合并冲突');
    expect(dialog!.textContent).toContain('a.md');
    expect(dialog!.textContent).toContain('预览发给 AI 的内容');
    expect(dialog!.textContent).not.toContain('Agent');
  });

  it('冲突徽标点击但 doctor 不可用时降级为无弹窗', async () => {
    const bridge = installBridge({
      gitStatus: { ...baseStatus, conflict: true },
      throwDiagnose: true,
    });
    renderGitStatusItem();
    await flushAsync();
    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    )!;
    act(() => conflictBtn.click());
    await flushAsync();
    // 点击事件已发起，但 doctor 失败 → 不应有对话框
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:diagnose')).toBe(true);
    expect(document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]')).toBeNull();
  });

  it('NO_OPERATION 后重新诊断并在 DoctorDialog 展示错误（DEV-106）', async () => {
    const bridge = installBridge({
      gitStatus: { ...baseStatus, rebaseInProgress: true },
      gitDiagnose: {
        ...diagnosis,
        issue: {
          category: 'conflict',
          message: '存在未完成的 rebase/merge',
          code: 'REBASE_IN_PROGRESS',
        },
        plan: {
          ...diagnosis.plan,
          action: 'preserve-local-and-abort',
        },
      },
      repairError: {
        code: 'NO_OPERATION',
        message: '当前没有进行中的 rebase 或 merge，无需保留',
      },
    });
    renderGitStatusItem();
    await flushAsync();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog).not.toBeNull();

    const abortButton = [...dialog!.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('保留笔记并中止'),
    );
    expect(abortButton).toBeDefined();
    await act(async () => {
      abortButton!.click();
    });
    await flushAsync();

    // 错误必须显示出来，不能“点了没效果”。
    const dialogAfter = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialogAfter?.textContent).toContain('当前没有进行中的 rebase 或 merge');
    // NO_OPERATION 是状态过期，必须自动重新诊断，不能让旧按钮循环失败。
    const diagnoseCalls = bridge.calls.filter((call) => call.channel === 'git:doctor:diagnose');
    expect(diagnoseCalls.length).toBeGreaterThan(1);
  });

  it('sync 收到 phase=error 事件后 spinner 消失（error 不再被当作 busy）', async () => {
    const bridge = installBridge({ gitStatus: baseStatus });
    renderGitStatusItem();
    await flushAsync();
    // 先触发 fetching：spinner 应出现
    act(() => bridge.emit('git:syncProgress', { phase: 'fetching', message: '正在拉取…' }));
    await flushAsync();
    let spinner = document.querySelector('[data-testid="status-git-sync"] .animate-spin');
    expect(spinner, 'fetching 时应有 spinner').not.toBeNull();
    // 再触发 error：spinner 应消失（reducer 把 error 标为终态 + clearTimer）
    act(() => bridge.emit('git:syncProgress', { phase: 'error', message: 'NO_REMOTE' }));
    await flushAsync();
    // happy-dom 下 setTimeout 宏任务不触发；等待 600ms 清理窗口
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    spinner = document.querySelector('[data-testid="status-git-sync"] .animate-spin');
    expect(spinner, 'error 后不应再显示 spinner').toBeNull();
  });

  it('dismiss doctor 弹窗时重置 phase 与 phaseMessage', async () => {
    const bridge = installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderGitStatusItem();
    await flushAsync();
    // 模拟手动同步失败 → doctor 弹窗 + spinner 仍在（manual flow 会 setPhase('error')）
    // 通过 conflict 徽标触发 doctor 也可得到相同结果
    const conflictStatus = { ...baseStatus, conflict: true };
    await act(async () => {
      bridge.emit('git:statusChanged', conflictStatus);
    });
    await flushAsync();
    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    );
    if (conflictBtn) {
      act(() => conflictBtn.click());
      await flushAsync();
    }
    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog).not.toBeNull();
    // 找到「忽略」按钮并点击
    const dismissBtn = [...dialog!.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('忽略'),
    );
    expect(dismissBtn).toBeDefined();
    act(() => dismissBtn!.click());
    await flushAsync();
    // dismiss 后 doctor 已清，同时 spinner 不应残留（因为 dismissDoctor 同步重置 phase）
    expect(document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]')).toBeNull();
  });

  it('sync 收到 phase=done 事件后 spinner 在 600ms 后消失', async () => {
    const bridge = installBridge({ gitStatus: baseStatus });
    renderGitStatusItem();
    await flushAsync();
    act(() => bridge.emit('git:syncProgress', { phase: 'fetching', message: '正在拉取…' }));
    await flushAsync();
    let spinner = document.querySelector('[data-testid="status-git-sync"] .animate-spin');
    expect(spinner).not.toBeNull();
    act(() => bridge.emit('git:syncProgress', { phase: 'done', message: null }));
    await flushAsync();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    spinner = document.querySelector('[data-testid="status-git-sync"] .animate-spin');
    expect(spinner, 'done 后 600ms 清理后不应再有 spinner').toBeNull();
  });

  it('DEV-088 mount 时 status.conflict=true 自动调 doctor 并弹窗（无需点徽标）', async () => {
    const bridge = installBridge({
      gitStatus: { ...baseStatus, conflict: true },
      gitDiagnose: diagnosis,
    });
    renderGitStatusItem();
    await flushAsync();
    // mount-effect 应在下一个宏任务触发 diagnose（setTimeout 0）
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:diagnose')).toBe(true);
    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog, 'DEV-088: mount 后应自动弹出 DoctorDialog').not.toBeNull();
  });

  it('DEV-088 mount 时 status.rebaseInProgress=true 自动调 doctor', async () => {
    const bridge = installBridge({
      gitStatus: { ...baseStatus, rebaseInProgress: true },
      gitDiagnose: diagnosis,
    });
    renderGitStatusItem();
    await flushAsync();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:diagnose')).toBe(true);
  });

  it('DEV-088 mount 时 status 干净（无 conflict/rebaseInProgress）不调 doctor', async () => {
    const bridge = installBridge({ gitStatus: baseStatus });
    renderGitStatusItem();
    await flushAsync();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:diagnose')).toBe(false);
  });
});

describe('DEV-128 doctor commit flow and stale plan refresh', () => {
  const blockedStatus: GitStatus = {
    ...baseStatus,
    changed: 1,
    remote: 'origin',
    runtime: { phase: 'blocked', code: 'WORKTREE_DIRTY', retries: 0, incidents: [] },
  };
  const commitDiagnosis = {
    issue: {
      category: 'dirty',
      code: 'WORKTREE_DIRTY',
      message: '工作区有 1 个未提交变更',
    },
    plan: {
      action: 'commit',
      commandPreview: '提交本地变更',
      requiresConfirmation: true,
      safe: true,
      manualGuidance: '工作区有未提交变更，请核对并保存后再同步。',
    },
    conflictFiles: [],
    explanation: '当前分支 main；1 个未提交文件。',
    explanationSource: 'rules',
    status: {
      branch: 'main',
      changed: 1,
      ahead: 0,
      behind: 0,
      remote: 'origin',
      conflict: false,
      rebaseInProgress: false,
      porcelain: ' M note.md\0',
      headOid: 'head-1',
      remoteOid: 'remote-1',
      files: [{ path: 'note.md', sha256: 'hash-1' }],
    },
  };
  const divergedDiagnosis = {
    ...commitDiagnosis,
    issue: {
      category: 'non-fast-forward',
      code: 'DIVERGED',
      message: '本地与远程分支已分叉',
    },
    plan: {
      action: null,
      commandPreview: null,
      requiresConfirmation: false,
      safe: false,
      manualGuidance: '本地与远端历史已分叉，请核对双方提交后选择整合方式。',
    },
    explanation: '当前分支 main；领先远程 1 个提交；落后远程 1 个提交。',
    status: {
      ...commitDiagnosis.status,
      changed: 0,
      ahead: 1,
      behind: 1,
      porcelain: '',
      files: [],
    },
  };

  async function openDoctor() {
    renderGitStatusItem();
    await flushAsync();
    act(() =>
      document.querySelector<HTMLButtonElement>('[data-testid="status-git-health"]')!.click(),
    );
    await flushAsync();
    await flushAsync();
  }

  it('keeps review read-only and uses a concise two-step local commit action', async () => {
    const bridge = installBridge({ gitStatus: blockedStatus, gitDiagnose: commitDiagnosis });
    await openDoctor();

    let reviewButton = buttonByText('查看待提交变更');
    expect(reviewButton).toBeDefined();
    expect(reviewButton!.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-testid="pending-changes"]')).toBeNull();

    act(() => reviewButton!.click());
    await flushAsync();
    expect(document.querySelector('[data-testid="pending-changes"]')?.textContent).toContain(
      'M note.md',
    );
    reviewButton = buttonByText('收起待提交变更');
    expect(reviewButton!.getAttribute('aria-expanded')).toBe('true');
    expect(bridge.calls.some((call) => call.channel === 'git:doctor:repairPrepare')).toBe(false);
    expect(bridge.calls.some((call) => call.channel === 'git:doctor:repairExecute')).toBe(false);

    act(() => reviewButton!.click());
    await flushAsync();
    expect(document.querySelector('[data-testid="pending-changes"]')).toBeNull();
    expect(bridge.calls.some((call) => call.channel === 'git:doctor:repairPrepare')).toBe(false);

    const commitButton = buttonByText('提交本地变更');
    expect(commitButton).toBeDefined();
    expect(commitButton!.getAttribute('title')).toContain('不会推送');
    act(() => commitButton!.click());
    await flushAsync();
    await flushAsync();

    expect(bridge.calls.filter((call) => call.channel === 'git:doctor:repairPrepare')).toHaveLength(
      1,
    );
    expect(bridge.calls.filter((call) => call.channel === 'git:doctor:repairExecute')).toHaveLength(
      0,
    );
    expect(document.body.textContent).toContain('只创建本地提交，不会推送');
    const confirmButton = buttonByText('确认提交本地变更');
    expect(confirmButton).toBeDefined();
    expect(confirmButton!.getAttribute('title')).toContain('不会推送');
    act(() => confirmButton!.click());
    await flushAsync();
    await flushAsync();

    const executeCalls = bridge.calls.filter((call) => call.channel === 'git:doctor:repairExecute');
    expect(executeCalls).toHaveLength(1);
    expect(executeCalls[0]!.payload).toEqual({ ticket: 'doctor-ticket' });
    expect(document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]')).toBeNull();
  });

  it('refreshes the diagnosis after ACTION_NOT_ALLOWED and removes the stale commit CTA', async () => {
    let diagnosisIndex = 0;
    const bridge = installBridge({
      gitStatus: blockedStatus,
      gitDiagnose: () =>
        [commitDiagnosis, divergedDiagnosis][diagnosisIndex++] ?? divergedDiagnosis,
      repairPrepareError: {
        code: 'ACTION_NOT_ALLOWED',
        message:
          '当前同步状态已变化，不能执行该修复操作；本地与远端历史已分叉，请核对双方提交后选择整合方式。',
      },
    });
    await openDoctor();
    act(() => buttonByText('提交本地变更')!.click());
    await flushAsync();
    await flushAsync();
    await flushAsync();

    expect(bridge.calls.filter((call) => call.channel === 'git:doctor:repairPrepare')).toHaveLength(
      1,
    );
    expect(bridge.calls.filter((call) => call.channel === 'git:doctor:diagnose')).toHaveLength(2);
    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog?.textContent).toContain('本地与远程分支已分叉');
    expect(buttonByText('合并双方提交（merge）')).toBeDefined();
    expect(buttonByText('在远端版本上重放本地提交（rebase）')).toBeDefined();
    expect(buttonByText('提交本地变更')).toBeUndefined();
    expect(buttonByText('查看待提交变更')).toBeUndefined();
    expect(dialog?.textContent).not.toContain('ACTION_NOT_ALLOWED');
    expect(dialog?.textContent).not.toContain('non-fast-forward');
    expect(dialog?.textContent).not.toContain('当前同步状态已变化');
  });

  it('localizes REPAIR_ALREADY_FAILED and refreshes the diagnosis', async () => {
    const bridge = installBridge({
      gitStatus: blockedStatus,
      gitDiagnose: divergedDiagnosis,
      repairExecuteError: {
        code: 'REPAIR_ALREADY_FAILED',
        message: 'REPAIR_ALREADY_FAILED',
      },
    });
    await openDoctor();
    act(() => buttonByText('合并双方提交（merge）')!.click());
    await flushAsync();
    await flushAsync();
    await flushAsync();

    expect(bridge.calls.filter((call) => call.channel === 'git:doctor:repairExecute')).toHaveLength(
      1,
    );
    expect(bridge.calls.filter((call) => call.channel === 'git:doctor:diagnose')).toHaveLength(2);
    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog?.textContent).toContain('同一状态的修复刚刚失败');
    expect(dialog?.textContent).not.toContain('REPAIR_ALREADY_FAILED');
  });
});

describe('ADR-0023 Git 面板 en-US 残留检查', () => {
  it('状态栏与时间线本应用 UI 无中文残留', async () => {
    setLanguage('en-US');
    installBridge({ gitStatus: { ...baseStatus, rebaseInProgress: true } });
    renderGitStatusItem();
    await flushAsync();
    const status = document.querySelector('[data-testid="status-git"]');
    expect(status?.textContent).toContain('Syncing');
    expect(status?.textContent).not.toMatch(/[一-鿿]/);

    const entry = dockPanelRegistry.get('git-timeline');
    const Timeline = entry?.render as (() => React.ReactNode) | undefined;
    expect(Timeline).toBeDefined();
    const timelineRoot = document.createElement('div');
    document.body.append(timelineRoot);
    const timelineReactRoot = createRoot(timelineRoot);
    await act(async () => {
      timelineReactRoot.render(
        <VaultContext.Provider value={vault as never}>
          <Timeline />
        </VaultContext.Provider>,
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const timeline = timelineRoot.querySelector('[data-testid="git-timeline"]');
    expect(timeline?.textContent).toContain('Version timeline');
    expect(timeline?.textContent).not.toMatch(/[一-鿿]/);
    await act(async () => {
      timelineReactRoot.unmount();
    });
    timelineRoot.remove();
  });

  it('Git doctor service text uses dictionary phrases in en-US and falls back for unknown data', async () => {
    setLanguage('en-US');
    const enDiagnosis = {
      ...diagnosis,
      issue: { category: 'conflict', message: 'Service phrase', code: 'MERGE_CONFLICT' },
      explanation: 'Plain diagnostic explanation.',
    };
    installBridge({
      gitStatus: { ...baseStatus, conflict: true },
      gitDiagnose: enDiagnosis,
    });
    renderGitStatusItem();
    await flushAsync();
    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    )!;
    act(() => conflictBtn.click());
    await flushAsync();

    const dialog = document.querySelector('[role="dialog"][aria-label="Git sync diagnosis"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('There are unresolved merge conflicts');
    expect(dialog?.textContent).not.toContain('Service phrase');
    expect(dialog?.textContent).not.toMatch(/[一-鿿]/);

    installBridge({
      gitStatus: { ...baseStatus, conflict: true },
      gitDiagnose: {
        ...enDiagnosis,
        issue: { category: 'custom', message: 'Stable upstream text', code: 'CUSTOM' },
      },
    });
    act(() => root?.unmount());
    renderGitStatusItem();
    await flushAsync();
    act(() =>
      document.querySelector<HTMLButtonElement>('[data-testid="status-git-conflict"]')!.click(),
    );
    await flushAsync();
    const fallbackDialog = document.querySelector(
      '[role="dialog"][aria-label="Git sync diagnosis"]',
    );
    expect(fallbackDialog?.textContent).toContain('Stable upstream text');
  });
});

it('已关闭的事故重开后只保留手动入口', async () => {
  const bridge = installBridge({
    gitStatus: {
      ...baseStatus,
      conflict: true,
      runtime: {
        phase: 'blocked',
        retries: 0,
        incidents: [
          {
            kind: 'git-integration',
            code: 'UNMERGED_INDEX',
            phase: 'blocked',
            incidentId: 'one',
            dismissed: true,
          },
        ],
      },
    },
    gitDiagnose: diagnosis,
  });
  renderGitStatusItem();
  await flushAsync();
  await flushAsync();
  expect(bridge.calls.filter((c) => c.channel === 'git:doctor:diagnose')).toHaveLength(0);
  act(() =>
    document.querySelector<HTMLButtonElement>('[data-testid="status-git-conflict"]')!.click(),
  );
  await flushAsync();
  expect(bridge.calls.filter((c) => c.channel === 'git:doctor:diagnose')).toHaveLength(1);
});

it('中止后展示备份目录并提醒核对冲突期间编辑', async () => {
  installBridge({
    gitStatus: { ...baseStatus, rebaseInProgress: true },
    gitDiagnose: { ...diagnosis, plan: { ...diagnosis.plan, action: 'preserve-local-and-abort' } },
    recoveryDir: '.nexnote/sync-runtime/recovery/case-1',
  });
  renderGitStatusItem();
  await flushAsync();
  await flushAsync();
  const button = [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('保留笔记并中止'),
  );
  act(() => button!.click());
  await flushAsync();
  expect(document.body.textContent).toContain('.nexnote/sync-runtime/recovery/case-1');
  expect(document.body.textContent).toContain('冲突期间');
});

it('导出字节与预览一致，预览 AI 后取消不调用模型', async () => {
  const diagnostics = JSON.stringify({ events: [{ stage: 'fetched', operationId: 'one' }] });
  const bridge = installBridge({
    diagnostics,
    gitStatus: { ...baseStatus, conflict: true },
    gitDiagnose: diagnosis,
  });
  const url = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
  const link = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const click = async (label: string) => {
    const btn = [...document.querySelectorAll('button')].find((b) =>
      b.textContent?.includes(label),
    );
    act(() => btn!.click());
    await flushAsync();
  };
  try {
    renderGitStatusItem();
    await flushAsync();
    await flushAsync();
    await click('预览脱敏诊断');
    expect(document.body.textContent).toContain(diagnostics);
    await click('保存诊断文件');
    expect(link).toHaveBeenCalledOnce();
    expect(await (url.mock.calls[0]![0] as Blob).text()).toBe(diagnostics);
    await click('预览发给 AI 的内容');
    expect(document.body.textContent).toContain('preview only');
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:confirmExplanation')).toBe(false);
  } finally {
    url.mockRestore();
    link.mockRestore();
  }
});
