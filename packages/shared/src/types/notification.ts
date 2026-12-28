/**
 * 产品内统一通知契约（主进程通知中心 + 渲染层通知中心）。
 *
 * 通知是应用级信息，不属于某个知识库：保存最近 NOTIFICATION_LIMIT 条，
 * 兼容主进程模块直接发布、渲染层模块经 IPC 发布以及更新流程自动投递。
 */
export const NOTIFICATION_LIMIT = 50;

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error' | 'update';

/** 目前只允许导航到已有设置分区；后续可扩展而不把任意 URL 暴露给通知内容。 */
export type NotificationAction = {
  type: 'open-settings';
  section?: 'general' | 'updates';
};

/** 模块发布通知时提交的内容；id / createdAt / readAt 由通知中心拥有。 */
export interface NotificationDraft {
  /** 发布模块的稳定标识，例如 updates、git、plugins、index。 */
  source: string;
  title: string;
  body: string;
  severity?: NotificationSeverity;
  /** 相同去重键只保留首条通知，避免轮询或重复事件刷屏。 */
  dedupeKey?: string;
  action?: NotificationAction;
}

export interface AppNotification {
  id: string;
  source: string;
  title: string;
  body: string;
  severity: NotificationSeverity;
  createdAt: number;
  readAt: number | null;
  dedupeKey?: string;
  action?: NotificationAction;
}
