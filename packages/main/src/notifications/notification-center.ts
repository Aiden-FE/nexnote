import { randomUUID } from 'node:crypto';
import { NOTIFICATION_LIMIT, type AppNotification, type NotificationDraft } from '@nexnote/shared';
import type { AppStore } from '../vault/app-store';

export interface NotificationCenterOptions {
  now?: () => number;
  nextId?: () => string;
}

function cloneNotification(notice: AppNotification): AppNotification {
  return {
    ...notice,
    ...(notice.action ? { action: { ...notice.action } } : {}),
  };
}

/**
 * 主进程应用通知中心。
 *
 * 产品模块（主进程直接调用，渲染层经 notifications:publish IPC）统一交给这里：
 * - 发布时规范化字段、按去重键避免重复通知、限制最近 NOTIFICATION_LIMIT 条；
 * - 已读 / 删除 / 清空均经同一处持久化并广播，渲染层只镜像权威列表；
 * - onChange 由主进程窗口桥接为 notifications:changed，不依赖某个页面已打开。
 */
export class NotificationCenter {
  private readonly now: () => number;
  private readonly nextId: () => string;

  constructor(
    private readonly store: Pick<AppStore, 'get' | 'setNotifications'>,
    private readonly onChange: (notifications: AppNotification[]) => void = () => undefined,
    options: NotificationCenterOptions = {},
  ) {
    this.now = options.now ?? Date.now;
    this.nextId = options.nextId ?? randomUUID;
  }

  list(): AppNotification[] {
    return this.store.get().notifications.map(cloneNotification);
  }

  publish(draft: NotificationDraft): AppNotification {
    const source = draft.source.trim();
    const title = draft.title.trim();
    const body = draft.body.trim();
    if (!source || !title || !body) {
      throw new Error('Notification source, title and body must be non-empty');
    }
    const dedupeKey = draft.dedupeKey?.trim() || undefined;
    const current = this.store.get().notifications;
    if (dedupeKey) {
      const existing = current.find((notice) => notice.dedupeKey === dedupeKey);
      if (existing) return cloneNotification(existing);
    }
    const notice: AppNotification = {
      id: this.nextId(),
      source,
      title,
      body,
      severity: draft.severity ?? 'info',
      createdAt: this.now(),
      readAt: null,
      ...(dedupeKey ? { dedupeKey } : {}),
      ...(draft.action ? { action: { ...draft.action } } : {}),
    };
    this.commit([notice, ...current].slice(0, NOTIFICATION_LIMIT));
    return cloneNotification(notice);
  }

  markRead(id: string): AppNotification[] {
    if (!this.hasUnread(id)) return this.list();
    const readAt = this.now();
    this.commit(
      this.store
        .get()
        .notifications.map((notice) =>
          notice.id === id && notice.readAt === null ? { ...notice, readAt } : notice,
        ),
    );
    return this.list();
  }

  markAllRead(): AppNotification[] {
    const current = this.store.get().notifications;
    if (!current.some((notice) => notice.readAt === null)) return this.list();
    const readAt = this.now();
    this.commit(current.map((notice) => (notice.readAt === null ? { ...notice, readAt } : notice)));
    return this.list();
  }

  dismiss(id: string): AppNotification[] {
    const current = this.store.get().notifications;
    if (!current.some((notice) => notice.id === id)) return this.list();
    this.commit(current.filter((notice) => notice.id !== id));
    return this.list();
  }

  clear(): AppNotification[] {
    if (this.store.get().notifications.length > 0) this.commit([]);
    return [];
  }

  private hasUnread(id: string): boolean {
    return this.store
      .get()
      .notifications.some((notice) => notice.id === id && notice.readAt === null);
  }

  private commit(next: AppNotification[]): void {
    this.store.setNotifications(next);
    this.onChange(this.list());
  }
}
