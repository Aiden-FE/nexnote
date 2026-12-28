import { tCurrent, type NotificationDraft, type UpdateCheckResult } from '@nexnote/shared';

export type UpdateStatusNotificationInput = Pick<UpdateCheckResult, 'status' | 'version'>;

/**
 * 更新器事件 → 统一通知。只把“有新版本可用 / 已下载可安装”视为需要用户知道的更新；
 * checking / up-to-date 等后台状态继续只走原有设置页状态事件，不打扰用户。
 */
export function updateNotificationDraft(
  status: UpdateStatusNotificationInput,
): NotificationDraft | null {
  if (!status.version) return null;
  if (status.status === 'available') {
    return {
      source: 'updates',
      severity: 'update',
      title: tCurrent('notifications.update.available.title', { version: status.version }),
      body: tCurrent('notifications.update.available.body', { version: status.version }),
      dedupeKey: `updates:available:${status.version}`,
      action: { type: 'open-settings', section: 'updates' },
    };
  }
  if (status.status === 'downloaded') {
    return {
      source: 'updates',
      severity: 'update',
      title: tCurrent('notifications.update.downloaded.title', { version: status.version }),
      body: tCurrent('notifications.update.downloaded.body', { version: status.version }),
      dedupeKey: `updates:downloaded:${status.version}`,
      action: { type: 'open-settings', section: 'updates' },
    };
  }
  return null;
}
