// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppNotification, NotificationDraft } from '@nexnote/shared';
import { NotificationBell } from '../src/features/notifications';
import { setLanguage } from '../src/lib/i18n';
import { useSettingsNav } from '../src/lib/open-settings';
import {
  publishNotification,
  resetNotificationStoreForTests,
  useNotificationStore,
} from '../src/stores/notification-store';
import { useTabStore } from '../src/stores/tab-store';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Listener = (payload: unknown) => void;
let items: AppNotification[] = [];
let listeners = new Map<string, Set<Listener>>();
let sequence = 0;
let now = 1_700_000_000_000;
let container: HTMLDivElement;
let root: Root | null = null;
const invoke = vi.fn();

function emit(channel: string, payload: unknown): void {
  for (const listener of listeners.get(channel) ?? []) listener(payload);
}

function publishThroughBridge(draft: NotificationDraft): AppNotification {
  const notice: AppNotification = {
    ...draft,
    id: `notice-${++sequence}`,
    severity: draft.severity ?? 'info',
    createdAt: ++now,
    readAt: null,
  };
  items = [notice, ...items];
  emit('notifications:changed', { notifications: items });
  return notice;
}

function replace(mutator: (current: AppNotification[]) => AppNotification[]): AppNotification[] {
  items = mutator(items);
  emit('notifications:changed', { notifications: items });
  return items;
}

function installBridge(): void {
  invoke.mockImplementation(async (channel: string, payload?: unknown) => {
    switch (channel) {
      case 'notifications:list':
        return { ok: true, data: items };
      case 'notifications:publish':
        return { ok: true, data: publishThroughBridge(payload as NotificationDraft) };
      case 'notifications:markRead':
        return {
          ok: true,
          data: replace((current) =>
            current.map((notice) =>
              notice.id === (payload as { id: string }).id && notice.readAt === null
                ? { ...notice, readAt: ++now }
                : notice,
            ),
          ),
        };
      case 'notifications:markAllRead':
        return {
          ok: true,
          data: replace((current) =>
            current.map((notice) =>
              notice.readAt === null ? { ...notice, readAt: ++now } : notice,
            ),
          ),
        };
      case 'notifications:dismiss':
        return {
          ok: true,
          data: replace((current) =>
            current.filter((notice) => notice.id !== (payload as { id: string }).id),
          ),
        };
      case 'notifications:clear':
        return { ok: true, data: replace(() => []) };
      default:
        throw new Error(`unexpected invoke ${channel}`);
    }
  });
  (
    window as unknown as {
      nexnote: {
        invoke: typeof invoke;
        on(channel: string, listener: Listener): () => void;
      };
    }
  ).nexnote = {
    invoke,
    on(channel, listener) {
      const bucket = listeners.get(channel) ?? new Set<Listener>();
      bucket.add(listener);
      listeners.set(channel, bucket);
      return () => bucket.delete(listener);
    },
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(async () => {
  items = [];
  listeners = new Map();
  sequence = 0;
  now = 1_700_000_000_000;
  invoke.mockReset();
  installBridge();
  resetNotificationStoreForTests();
  setLanguage('zh-CN');
  useSettingsNav.setState({ activeId: null });
  useTabStore.setState({
    tabs: [{ id: 'welcome', kind: 'welcome', title: '欢迎', createdAt: 1 }],
    activeTabId: 'welcome',
  });
  container = document.createElement('div');
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(<NotificationBell />);
  });
  await flush();
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  resetNotificationStoreForTests();
  container.remove();
  setLanguage('zh-CN');
  delete (window as unknown as { nexnote?: unknown }).nexnote;
});

describe('统一通知中心 UI', () => {
  it('铃铛打开最近通知面板；空态可读，关闭与 Escape 都将焦点还给铃铛', async () => {
    const bell = container.querySelector<HTMLButtonElement>('[data-testid="notifications-toggle"]');
    expect(bell).not.toBeNull();
    expect(bell?.getAttribute('aria-label')).toBe('打开通知');
    expect(bell?.getAttribute('aria-expanded')).toBe('false');

    await act(async () => bell?.click());
    const panel = container.querySelector<HTMLElement>('[data-testid="notification-panel"]');
    expect(panel?.getAttribute('role')).toBe('dialog');
    expect(panel?.getAttribute('aria-label')).toBe('通知');
    expect(document.activeElement).toBe(panel);
    expect(container.querySelector('[data-testid="notification-empty"]')?.textContent).toContain(
      '暂无通知',
    );
    expect(bell?.getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="notification-close"]')?.click();
    });
    expect(container.querySelector('[data-testid="notification-panel"]')).toBeNull();
    expect(document.activeElement).toBe(bell);

    await act(async () => bell?.click());
    expect(container.querySelector('[data-testid="notification-panel"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="notification-panel"]')).toBeNull();
    expect(document.activeElement).toBe(bell);
  });

  it('仅更新到达时显示右下角浮层；查看更新会记已读并打开更新设置，通知仍留在收件箱', async () => {
    const update: AppNotification = {
      id: 'update-1',
      source: 'updates',
      severity: 'update',
      title: '发现新版本 0.0.44',
      body: '新版本已发布，前往更新设置查看并选择何时更新。',
      createdAt: ++now,
      readAt: null,
      dedupeKey: 'updates:available:0.0.44',
      action: { type: 'open-settings', section: 'updates' },
    };
    await act(async () => {
      items = [update];
      emit('notifications:changed', { notifications: items });
    });

    const bell = container.querySelector<HTMLButtonElement>(
      '[data-testid="notifications-toggle"]',
    )!;
    expect(bell.getAttribute('aria-label')).toContain('1 条未读通知');
    const toast = container.querySelector<HTMLElement>('[data-testid="notification-toast"]');
    expect(toast?.getAttribute('role')).toBe('status');
    expect(toast?.getAttribute('data-severity')).toBe('update');
    expect(toast?.textContent).toContain('发现新版本 0.0.44');
    expect(
      container.querySelector('[data-testid="notification-toast-action"]')?.textContent,
    ).toContain('查看更新');

    await act(async () => {
      toast?.querySelector<HTMLButtonElement>('.nx-notification-toast-main')?.click();
      await Promise.resolve();
    });
    await flush();
    expect(useNotificationStore.getState().notifications[0]?.readAt).not.toBeNull();
    expect(useSettingsNav.getState().activeId).toBe('updates');
    expect(
      useTabStore.getState().tabs.find((tab) => tab.id === useTabStore.getState().activeTabId)
        ?.kind,
    ).toBe('settings');
    expect(container.querySelector('[data-testid="notification-toast"]')).toBeNull();
    expect(bell.getAttribute('aria-label')).toBe('打开通知');

    await act(async () => bell.click());
    const row = container.querySelector<HTMLElement>('[data-testid="notification-item"]');
    expect(row?.getAttribute('data-unread')).toBe('false');
    expect(row?.textContent).toContain('发现新版本 0.0.44');
    expect(row?.textContent).toContain('应用更新');
    await act(async () => {
      row?.querySelector<HTMLButtonElement>('[data-testid="notification-dismiss"]')?.click();
      await Promise.resolve();
    });
    await flush();
    expect(container.querySelector('[data-testid="notification-item"]')).toBeNull();
    expect(container.querySelector('[data-testid="notification-empty"]')).not.toBeNull();
  });

  it('产品模块统一发布：不同来源进入同一收件箱，全部已读与清空同步更新徽标', async () => {
    await act(async () => {
      await publishNotification({
        source: 'git',
        severity: 'warning',
        title: '同步需要处理',
        body: '请查看本地冲突。',
      });
    });
    await act(async () => {
      await publishNotification({
        source: 'plugins',
        title: 'Plugin ready',
        body: 'The plugin can now be used.',
      });
    });
    const bell = container.querySelector<HTMLButtonElement>(
      '[data-testid="notifications-toggle"]',
    )!;
    expect(bell.getAttribute('aria-label')).toContain('2 条未读通知');
    expect(container.querySelectorAll('[data-testid="notification-toast"]')).toHaveLength(2);
    expect(useNotificationStore.getState().notifications.map((notice) => notice.source)).toEqual([
      'plugins',
      'git',
    ]);

    await act(async () => bell.click());
    expect(container.querySelectorAll('[data-testid="notification-item"]')).toHaveLength(2);
    expect(container.querySelector('[data-testid="notification-panel"]')?.textContent).toContain(
      'Git 同步',
    );
    expect(container.querySelector('[data-testid="notification-panel"]')?.textContent).toContain(
      '插件',
    );
    expect(container.querySelectorAll('[data-testid="notification-toast"]')).toHaveLength(0);

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="notification-mark-all"]')?.click();
      await Promise.resolve();
    });
    await flush();
    expect(
      useNotificationStore.getState().notifications.every((notice) => notice.readAt !== null),
    ).toBe(true);
    expect(bell.getAttribute('aria-label')).toBe('打开通知');
    expect(container.querySelector('[data-testid="notification-mark-all"]')).toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="notification-clear"]')?.click();
      await Promise.resolve();
    });
    await flush();
    expect(useNotificationStore.getState().notifications).toEqual([]);
    expect(container.querySelector('[data-testid="notification-empty"]')).not.toBeNull();
  });

  it('启动时恢复的未读更新仍会出现在右下角；普通未读只点亮铃铛徽标', async () => {
    act(() => root?.unmount());
    root = null;
    resetNotificationStoreForTests();
    items = [
      {
        id: 'persisted-update',
        source: 'updates',
        severity: 'update',
        title: '发现新版本 0.0.45',
        body: '新版本已准备就绪。',
        createdAt: ++now,
        readAt: null,
      },
      {
        id: 'persisted-info',
        source: 'git',
        severity: 'info',
        title: '同步完成',
        body: '没有待推送的提交。',
        createdAt: ++now,
        readAt: null,
      },
    ];
    await act(async () => {
      root = createRoot(container);
      root.render(<NotificationBell />);
    });
    await flush();
    const toasts = container.querySelectorAll<HTMLElement>('[data-testid="notification-toast"]');
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.textContent).toContain('发现新版本 0.0.45');
    expect(
      container.querySelector('[data-testid="notifications-toggle"]')?.getAttribute('aria-label'),
    ).toContain('2 条未读通知');
  });
});
