import { useEffect, useRef } from 'react';
import {
  Bell,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Info,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { AppNotification, NotificationSeverity } from '@nexnote/shared';
import { statusBarRegistry } from '../../registries';
import { useLanguage, useI18n } from '../../lib/i18n';
import { openSettings } from '../../lib/open-settings';
import { bindNotificationEvents, useNotificationStore } from '../../stores/notification-store';

const SEVERITY_ICONS: Record<NotificationSeverity, typeof Info> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleAlert,
  update: Sparkles,
};

function sourceLabel(source: string, t: (key: string) => string): string {
  const key = `notifications.source.${source}`;
  const translated = t(key);
  return translated === key ? source : translated;
}

function formatNoticeTime(timestamp: number, language: string): string {
  try {
    return new Intl.DateTimeFormat(language, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toLocaleString();
  }
}

function actionLabel(notice: AppNotification, t: (key: string) => string): string {
  return notice.action?.section === 'updates'
    ? t('notifications.viewUpdate')
    : t('sidebar.openSettings');
}

/** 通知铃铛 + 最近通知面板 + 右下角 toast；全产品共用同一通知 store。 */
export function NotificationBell() {
  const t = useI18n();
  const language = useLanguage();
  const notifications = useNotificationStore((s) => s.notifications);
  const panelOpen = useNotificationStore((s) => s.panelOpen);
  const toastIds = useNotificationStore((s) => s.toastIds);
  const setPanelOpen = useNotificationStore((s) => s.setPanelOpen);
  const togglePanel = useNotificationStore((s) => s.togglePanel);
  const markRead = useNotificationStore((s) => s.markRead);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const dismiss = useNotificationStore((s) => s.dismiss);
  const clearAll = useNotificationStore((s) => s.clearAll);
  const dismissToast = useNotificationStore((s) => s.dismissToast);
  const rootRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    bindNotificationEvents();
  }, []);

  useEffect(() => {
    if (!panelOpen) return;
    panelRef.current?.focus();
    const handlePointer = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setPanelOpen(false);
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPanelOpen(false);
      bellRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointer, true);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handlePointer, true);
      window.removeEventListener('keydown', handleKey);
    };
  }, [panelOpen, setPanelOpen]);

  const unread = notifications.reduce(
    (count, notice) => count + (notice.readAt === null ? 1 : 0),
    0,
  );
  const toasts = toastIds
    .map((id) => notifications.find((notice) => notice.id === id))
    .filter((notice): notice is AppNotification => !!notice);

  // 一般通知短暂停留后收起为未读；更新通知保留在右下角，直到查看、关闭或打开通知中心。
  const expiringIds = toasts
    .filter((notice) => notice.severity !== 'update')
    .map((notice) => notice.id);
  const expiringKey = expiringIds.join(',');
  useEffect(() => {
    if (!expiringKey) return;
    const timer = window.setTimeout(() => {
      for (const id of expiringKey.split(',')) dismissToast(id);
    }, 6_000);
    return () => window.clearTimeout(timer);
  }, [expiringKey, dismissToast]);

  const openNotice = (notice: AppNotification): void => {
    if (notice.readAt === null) void markRead(notice.id);
    dismissToast(notice.id);
    if (notice.action?.type === 'open-settings') {
      setPanelOpen(false);
      openSettings(notice.action.section);
    }
  };

  const closeToast = (notice: AppNotification): void => {
    if (notice.readAt === null) void markRead(notice.id);
    dismissToast(notice.id);
  };

  return (
    <div className="nx-notification-anchor" ref={rootRef}>
      <button
        ref={bellRef}
        type="button"
        data-testid="notifications-toggle"
        className="nx-notification-bell"
        aria-label={
          unread > 0
            ? `${t('notifications.open')} · ${t('notifications.unreadCount', { count: unread })}`
            : t('notifications.open')
        }
        title={t('notifications.title')}
        aria-haspopup="dialog"
        aria-expanded={panelOpen}
        aria-controls="nx-notification-panel"
        onClick={togglePanel}
      >
        <Bell className="size-3.5" aria-hidden="true" />
        {unread > 0 && (
          <span className="nx-notification-count" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {panelOpen && (
        <section
          ref={panelRef}
          id="nx-notification-panel"
          data-testid="notification-panel"
          role="dialog"
          aria-label={t('notifications.title')}
          tabIndex={-1}
          className="nx-notification-panel"
        >
          <header className="nx-notification-panel-head">
            <div className="nx-notification-panel-title">
              <Bell className="size-3.5" aria-hidden="true" />
              <h2>{t('notifications.title')}</h2>
              {unread > 0 && <span>{unread}</span>}
            </div>
            <div className="nx-notification-panel-actions">
              {unread > 0 && (
                <button
                  type="button"
                  data-testid="notification-mark-all"
                  title={t('notifications.markAllRead')}
                  aria-label={t('notifications.markAllRead')}
                  onClick={() => void markAllRead()}
                >
                  <CheckCheck className="size-3.5" aria-hidden="true" />
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  data-testid="notification-clear"
                  title={t('notifications.clear')}
                  aria-label={t('notifications.clear')}
                  onClick={() => void clearAll()}
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                data-testid="notification-close"
                title={t('notifications.close')}
                aria-label={t('notifications.close')}
                onClick={() => {
                  setPanelOpen(false);
                  bellRef.current?.focus();
                }}
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </header>
          {notifications.length === 0 ? (
            <div className="nx-notification-empty" data-testid="notification-empty">
              <span className="nx-notification-empty-icon">
                <Bell className="size-5" aria-hidden="true" />
              </span>
              <p>{t('notifications.emptyTitle')}</p>
              <span>{t('notifications.emptyBody')}</span>
            </div>
          ) : (
            <ul className="nx-notification-list" data-testid="notification-list">
              {notifications.map((notice) => {
                const Icon = SEVERITY_ICONS[notice.severity];
                const isUnread = notice.readAt === null;
                return (
                  <li
                    key={notice.id}
                    className="nx-notification-item"
                    data-testid="notification-item"
                    data-unread={isUnread ? 'true' : 'false'}
                    data-severity={notice.severity}
                  >
                    <button
                      type="button"
                      className="nx-notification-item-main"
                      onClick={() => openNotice(notice)}
                    >
                      <span className="nx-notification-item-icon" data-severity={notice.severity}>
                        <Icon className="size-3.5" aria-hidden="true" />
                      </span>
                      <span className="nx-notification-item-copy">
                        <span className="nx-notification-item-title">
                          {isUnread && <i aria-hidden="true" />}
                          {notice.title}
                        </span>
                        <span className="nx-notification-item-body">{notice.body}</span>
                        <span className="nx-notification-item-meta">
                          <span>{sourceLabel(notice.source, t)}</span>
                          <time dateTime={new Date(notice.createdAt).toISOString()}>
                            {formatNoticeTime(notice.createdAt, language)}
                          </time>
                        </span>
                        {notice.action && (
                          <span className="nx-notification-item-action">
                            {actionLabel(notice, t)} →
                          </span>
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="nx-notification-item-dismiss"
                      data-testid="notification-dismiss"
                      title={t('notifications.dismiss')}
                      aria-label={t('notifications.dismiss')}
                      onClick={() => void dismiss(notice.id)}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {!panelOpen && toasts.length > 0 && (
        <div className="nx-notification-toasts" aria-live="polite" aria-atomic="false">
          {toasts.map((notice) => {
            const Icon = SEVERITY_ICONS[notice.severity];
            return (
              <div
                key={notice.id}
                className="nx-notification-toast"
                data-testid="notification-toast"
                data-severity={notice.severity}
                role="status"
              >
                <span className="nx-notification-toast-icon">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <button
                  type="button"
                  className="nx-notification-toast-main"
                  onClick={() => openNotice(notice)}
                >
                  <strong>{notice.title}</strong>
                  <span>{notice.body}</span>
                  {notice.action && (
                    <em data-testid="notification-toast-action">{actionLabel(notice, t)} →</em>
                  )}
                </button>
                <button
                  type="button"
                  className="nx-notification-toast-close"
                  aria-label={t('notifications.dismiss')}
                  title={t('notifications.dismiss')}
                  onClick={() => closeToast(notice)}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

statusBarRegistry.register({ id: 'notifications', align: 'right', render: NotificationBell });
