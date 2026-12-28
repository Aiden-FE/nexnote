import type { Result } from '../result';
import type { AppNotification, NotificationDraft } from '../../types/notification';

/** 应用内统一通知中心：所有产品模块共用的发布、已读与最近通知查询渠道。 */
export const NOTIFICATION_CHANNELS = [
  'notifications:list',
  'notifications:publish',
  'notifications:markRead',
  'notifications:markAllRead',
  'notifications:dismiss',
  'notifications:clear',
] as const;

export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export interface NotificationChannelMap {
  /** 最近通知，新的在前；启动后用于恢复通知中心。 */
  'notifications:list': { request: void; response: Result<AppNotification[]> };
  /** 任一模块发布通知；主进程负责持久化并向窗口广播。 */
  'notifications:publish': {
    request: NotificationDraft;
    response: Result<AppNotification>;
  };
  'notifications:markRead': {
    request: { id: string };
    response: Result<AppNotification[]>;
  };
  'notifications:markAllRead': { request: void; response: Result<AppNotification[]> };
  'notifications:dismiss': {
    request: { id: string };
    response: Result<AppNotification[]>;
  };
  'notifications:clear': { request: void; response: Result<AppNotification[]> };
}
