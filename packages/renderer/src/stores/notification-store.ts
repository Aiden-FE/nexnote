import { create } from 'zustand';
import type { AppNotification, NotificationDraft } from '@nexnote/shared';
import { invoke, onEvent } from '../lib/ipc';

interface NotificationState {
  notifications: AppNotification[];
  hydrated: boolean;
  panelOpen: boolean;
  /** 仅本次运行中待展示的右下角浮层；持久化的收件箱始终保存在 notifications。 */
  toastIds: string[];
  error: string | null;
  /** 拉取主进程权威收件箱；已有实时事件时不让迟到的响应覆盖更新。 */
  hydrate(): Promise<void>;
  /** 通知中心事件/操作返回值镜像到本地，不自行创造通知。 */
  replaceNotifications(notifications: AppNotification[]): void;
  /** 收到主进程推送：识别本次新增的通知并安排浮层。 */
  receiveNotifications(notifications: AppNotification[]): void;
  publish(draft: NotificationDraft): Promise<AppNotification | null>;
  markRead(id: string): Promise<void>;
  markAllRead(): Promise<void>;
  dismiss(id: string): Promise<void>;
  clearAll(): Promise<void>;
  setPanelOpen(open: boolean): void;
  togglePanel(): void;
  dismissToast(id: string): void;
}

function withToasts(ids: string[], additions: AppNotification[]): string[] {
  const next = [...ids];
  for (const notice of additions) {
    if (!next.includes(notice.id)) next.push(notice.id);
  }
  return next;
}

export const useNotificationStore = create<NotificationState>((set, get) => ({
  notifications: [],
  hydrated: false,
  panelOpen: false,
  toastIds: [],
  error: null,

  async hydrate() {
    try {
      const listed = await invoke('notifications:list');
      const notifications = Array.isArray(listed) ? listed : [];
      if (!get().hydrated) {
        set({
          notifications,
          hydrated: true,
          error: null,
          // 应用启动时错过的未读更新仍应在右下角提示；普通未读只显示在铃铛徽标。
          toastIds: notifications
            .filter((notice) => notice.readAt === null && notice.severity === 'update')
            .map((notice) => notice.id),
        });
      }
    } catch (e) {
      if (!get().hydrated) {
        set({ hydrated: true, error: e instanceof Error ? e.message : String(e) });
      }
    }
  },

  replaceNotifications(notifications) {
    set({
      notifications: Array.isArray(notifications) ? notifications : [],
      hydrated: true,
      error: null,
    });
  },

  receiveNotifications(notifications) {
    const received = Array.isArray(notifications) ? notifications : [];
    const before = new Set(get().notifications.map((notice) => notice.id));
    const incoming = received.filter((notice) => !before.has(notice.id) && notice.readAt === null);
    set((state) => ({
      notifications: received,
      hydrated: true,
      error: null,
      toastIds: state.panelOpen ? state.toastIds : withToasts(state.toastIds, incoming),
    }));
  },

  async publish(draft) {
    try {
      const notice = await invoke('notifications:publish', draft);
      if (!get().notifications.some((item) => item.id === notice.id)) {
        get().receiveNotifications([notice, ...get().notifications]);
      }
      return notice;
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
      return null;
    }
  },

  async markRead(id) {
    try {
      get().replaceNotifications(await invoke('notifications:markRead', { id }));
      set((state) => ({ toastIds: state.toastIds.filter((toastId) => toastId !== id) }));
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  async markAllRead() {
    try {
      get().replaceNotifications(await invoke('notifications:markAllRead'));
      set({ toastIds: [] });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  async dismiss(id) {
    try {
      get().replaceNotifications(await invoke('notifications:dismiss', { id }));
      set((state) => ({ toastIds: state.toastIds.filter((toastId) => toastId !== id) }));
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  async clearAll() {
    try {
      get().replaceNotifications(await invoke('notifications:clear'));
      set({ toastIds: [] });
    } catch (e) {
      set({ error: e instanceof Error ? e.message : String(e) });
    }
  },

  setPanelOpen(open) {
    set({ panelOpen: open, ...(open ? { toastIds: [] } : {}) });
  },

  togglePanel() {
    get().setPanelOpen(!get().panelOpen);
  },

  dismissToast(id) {
    set((state) => ({ toastIds: state.toastIds.filter((toastId) => toastId !== id) }));
  },
}));

/** 供任意渲染层模块发布必要通知的统一入口；失败返回 null，不打断模块主流程。 */
export function publishNotification(draft: NotificationDraft): Promise<AppNotification | null> {
  return useNotificationStore.getState().publish(draft);
}

let eventsBound = false;

/** 进程内绑定一次通知中心推送，并恢复最近收件箱。 */
export function bindNotificationEvents(): void {
  if (eventsBound) return;
  eventsBound = true;
  onEvent('notifications:changed', ({ notifications }) => {
    useNotificationStore.getState().receiveNotifications(notifications);
  });
  void useNotificationStore.getState().hydrate();
}

/** 测试隔离：移除事件绑定标记并恢复空收件箱。 */
export function resetNotificationStoreForTests(): void {
  eventsBound = false;
  useNotificationStore.setState({
    notifications: [],
    hydrated: false,
    panelOpen: false,
    toastIds: [],
    error: null,
  });
}
