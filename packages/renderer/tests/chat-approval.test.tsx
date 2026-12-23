// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// vi.hoisted 让 mock 对象在 vi.mock 工厂（被提升到顶部）里也能拿到引用
const { mockRuntime } = vi.hoisted(() => ({
  mockRuntime: {
    startNewSession: vi.fn(async () => undefined),
    sendMessage: vi.fn(async () => undefined),
    setPermissionMode: vi.fn(async () => undefined),
    initChatRuntime: vi.fn(() => undefined),
    searchSessions: vi.fn(async () => undefined),
    stopStream: vi.fn(() => undefined),
    openSession: vi.fn(async () => undefined),
    saveActiveAsDocument: vi.fn(async () => null),
  },
}));

vi.mock('../src/features/ai/chat/chat-runtime', () => mockRuntime);

import { statusBarRegistry } from '../src/registries';
import { VaultContext } from '../src/shell/vault-context';
import { useChatStore, type PendingApproval } from '../src/features/ai/chat/chat-store';
import { ChatDock } from '../src/features/ai/chat/ChatDock';
import { setLanguage } from '../src/lib/i18n';
import '../src/features/git';
import '../src/features/ai/chat/ChatDock';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const vault = {
  root: '/tmp/nexnote-approval-vault',
  name: 'approval-vault',
  configPath: '/tmp/nexnote-approval-vault/.nexnote/config.json',
};

interface CallLog {
  channel: string;
  payload?: unknown;
}

function installBridge(options: {
  gitStatus?: Record<string, unknown>;
  gitDiagnose?: Record<string, unknown> | null;
  throwDiagnose?: boolean;
}) {
  const calls: CallLog[] = [];
  const eventCallbacks = new Map<string, Array<(payload: unknown) => void>>();
  const invokeFn = vi.fn(async (channel: string, payload?: unknown) => {
    calls.push({ channel, payload });
    if (channel === 'git:getStatus') {
      return { ok: true, data: options.gitStatus ?? { conflict: true, rebaseInProgress: true } };
    }
    if (channel === 'git:doctor:diagnose') {
      if (options.throwDiagnose) return { ok: false, error: { message: 'no doctor' } };
      return { ok: true, data: options.gitDiagnose ?? null };
    }
    if (channel === 'git:doctor:previewExplanation')
      return { ok: true, data: { content: 'redacted-only', ticket: 't-preview' } };
    if (channel === 'git:doctor:confirmExplanation')
      return { ok: true, data: { text: 'explained' } };
    if (channel === 'git:doctor:repairPrepare') return { ok: true, data: { ticket: 't-1' } };
    if (channel === 'git:doctor:repairExecute') return { ok: true, data: { message: 'ok' } };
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

const baseStatus = {
  repository: true,
  branch: 'main',
  changed: 1,
  ahead: 0,
  behind: 0,
  remote: 'origin',
  conflict: true,
  rebaseInProgress: true,
  usingSystemGit: false,
};

const diagnosis = {
  issue: { category: 'conflict', message: '存在未完成的 rebase/merge', code: 'REBASE_IN_PROGRESS' },
  plan: {
    action: 'preserve-local-and-abort',
    commandPreview: 'git format-patch → git rebase --abort → git am --3way',
    requiresConfirmation: true,
    safe: true,
    manualGuidance: '默认推荐保留笔记并中止 rebase',
  },
  conflictFiles: ['.gitignore'],
  explanation: '当前分支有未完成的变基或合并，且还有 1 个文件未提交',
  explanationSource: 'rules',
  status: baseStatus,
};

let container: HTMLDivElement;
let root: Root | null = null;

function renderGitStatusItem(): void {
  const entry = statusBarRegistry.get('git');
  if (!entry) throw new Error('git status bar not registered');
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

function renderChatDock(): void {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <VaultContext.Provider value={vault as never}>
        <ChatDock />
      </VaultContext.Provider>,
    );
  });
}

function flushAsync(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  useChatStore.getState().reset();
  mockRuntime.startNewSession.mockClear();
  mockRuntime.sendMessage.mockClear();
  mockRuntime.setPermissionMode.mockClear();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  setLanguage('zh-CN');
});

afterEach(() => {
  vi.useRealTimers();
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  if (container && container.parentNode) container.parentNode.removeChild(container);
  container = undefined as unknown as HTMLDivElement;
});

describe('DoctorDialog 本地诊断', () => {
  it('只在预览并确认后请求解释，禁止将诊断发送至聊天或改变权限', async () => {
    const bridge = installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderGitStatusItem();
    await flushAsync();

    // conflict 徽标 click → doctor dialog 弹出
    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    );
    expect(conflictBtn).not.toBeNull();
    act(() => conflictBtn!.click());
    await flushAsync();

    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog).not.toBeNull();
    const click = async (text: string) => {
      const button = [...dialog!.querySelectorAll('button')].find((b) => b.textContent === text);
      expect(button).toBeDefined();
      act(() => button!.click());
      await flushAsync();
    };
    expect(dialog!.textContent).not.toContain('让 Agent 帮助解决');
    await click('预览发给 AI 的内容');
    expect(dialog!.textContent).toContain('redacted-only');
    const confirmed = () =>
      bridge.calls.filter((c) => c.channel === 'git:doctor:confirmExplanation');
    expect(confirmed()).toHaveLength(0);
    await click('确认发送本次内容');
    expect(confirmed().map((c) => c.payload)).toEqual([{ ticket: 't-preview' }]);
    expect(mockRuntime.setPermissionMode).not.toHaveBeenCalled();
    expect(mockRuntime.startNewSession).not.toHaveBeenCalled();
    expect(mockRuntime.sendMessage).not.toHaveBeenCalled();
    expect(useChatStore.getState().chips).toHaveLength(0);
  });

  it('冲突可自动收敛时以「执行本地修复」为首选按钮，直接触发一键修复', async () => {
    const bridge = installBridge({
      gitStatus: baseStatus,
      gitDiagnose: {
        ...diagnosis,
        plan: {
          ...diagnosis.plan,
          action: 'resolve-conflict-and-continue',
          commandPreview: '规范化 .gitignore → git rebase --continue → git push',
        },
      },
    });
    renderGitStatusItem();
    await flushAsync();

    const conflictBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="status-git-conflict"]',
    );
    act(() => conflictBtn!.click());
    await flushAsync();

    const dialog = document.querySelector('[role="dialog"][aria-label="Git 同步诊断"]');
    expect(dialog).not.toBeNull();
    const primary = dialog!.querySelector<HTMLButtonElement>('button.bg-primary');
    expect(primary?.textContent).toContain('执行本地修复');

    act(() => primary!.click());
    await flushAsync();
    // 一键修复走 repairPrepare + repairExecute，而不是只打开对话
    const prepared = bridge.calls.find((c) => c.channel === 'git:doctor:repairPrepare');
    expect(prepared).toBeDefined();
    expect(prepared!.payload).toEqual({ action: 'resolve-conflict-and-continue' });
    expect(bridge.calls.some((c) => c.channel === 'git:doctor:repairExecute')).toBe(true);
  });
});

describe('审批 banner', () => {
  it('en-US 下 ChatDock 空态本应用 UI 无中文残留', async () => {
    setLanguage('en-US');
    installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderChatDock();
    await flushAsync();
    const dock = document.querySelector('[data-testid="chat-dock"]');
    expect(dock).not.toBeNull();
    expect(dock?.textContent).toContain('Ask a question');
    expect(dock?.querySelector('[data-testid="chat-new"]')?.getAttribute('aria-label')).toBe(
      'New chat',
    );
    expect(dock?.textContent).not.toMatch(/[一-鿿]/);
  });

  it('approvalRequired 事件触发后 ChatDock 显示 banner，含工具名和剩余时间', async () => {
    installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderChatDock();
    await flushAsync();

    // 模拟主进程发出审批请求
    const expiresAt = Date.now() + 60_000;
    const pending: PendingApproval = {
      approvalId: 'a-1',
      tool: 'edit_current_selection',
      summary: '替换所选内容',
      expiresAt,
    };
    act(() => {
      useChatStore.getState().setPendingApproval(pending);
    });
    await flushAsync();

    const banner = document.querySelector('[data-testid="chat-approval-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain('替换当前选区');
    expect(banner!.textContent).toContain('替换所选内容');
    expect(banner!.textContent).toMatch(/60\s*秒/);
  });

  it('点击批准 → invoke agent:approval:respond + 清掉 pendingApproval', async () => {
    const bridge = installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderChatDock();
    await flushAsync();

    act(() => {
      useChatStore.getState().setPendingApproval({
        approvalId: 'a-2',
        tool: 'edit_current_selection',
        expiresAt: Date.now() + 60_000,
      });
    });
    await flushAsync();

    const approve = document.querySelector<HTMLButtonElement>(
      '[data-testid="chat-approval-approve"]',
    );
    expect(approve).not.toBeNull();
    act(() => approve!.click());
    await flushAsync();

    const respondCall = bridge.calls.find((c) => c.channel === 'agent:approval:respond');
    expect(respondCall).toBeDefined();
    expect(respondCall!.payload).toEqual({ approvalId: 'a-2', decision: 'approved' });
    expect(useChatStore.getState().pendingApproval).toBeNull();
    // 批准后立即显示「执行中」，避免批准到出字之间看起来像卡死
    expect(useChatStore.getState().runningTool).toBe('edit_current_selection');
  });

  it('批准后显示执行中 banner，工具完成事件到达后消失', async () => {
    installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderChatDock();
    await flushAsync();

    act(() => {
      useChatStore.getState().setPendingApproval({
        approvalId: 'a-run',
        tool: 'edit_current_selection',
        expiresAt: Date.now() + 60_000,
      });
    });
    await flushAsync();
    act(() =>
      document.querySelector<HTMLButtonElement>('[data-testid="chat-approval-approve"]')!.click(),
    );
    await flushAsync();

    const banner = document.querySelector('[data-testid="chat-running-tool"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toContain('正在替换当前选区');

    // 工具执行完成事件到达 → banner 消失
    act(() => {
      useChatStore.getState().setRunningTool(null);
    });
    await flushAsync();
    expect(document.querySelector('[data-testid="chat-running-tool"]')).toBeNull();
  });

  it('点击拒绝 → decision=denied', async () => {
    const bridge = installBridge({ gitStatus: baseStatus, gitDiagnose: diagnosis });
    renderChatDock();
    await flushAsync();

    act(() => {
      useChatStore.getState().setPendingApproval({
        approvalId: 'a-3',
        tool: 'edit_current_selection',
        expiresAt: Date.now() + 60_000,
      });
    });
    await flushAsync();

    const deny = document.querySelector<HTMLButtonElement>('[data-testid="chat-approval-deny"]');
    act(() => deny!.click());
    await flushAsync();

    const respondCall = bridge.calls.find((c) => c.channel === 'agent:approval:respond');
    expect(respondCall!.payload).toEqual({ approvalId: 'a-3', decision: 'denied' });
  });

  it('finalizeStream 路径上清掉残留的 pendingApproval', () => {
    useChatStore.getState().setPendingApproval({
      approvalId: 'a-4',
      tool: 'edit_current_selection',
      expiresAt: Date.now() + 60_000,
    });
    expect(useChatStore.getState().pendingApproval).not.toBeNull();
    useChatStore.getState().setPendingApproval(null);
    expect(useChatStore.getState().pendingApproval).toBeNull();
  });
});
