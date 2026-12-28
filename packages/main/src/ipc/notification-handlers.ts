import { ok } from '@nexnote/shared';
import type { NotificationDraft } from '@nexnote/shared';
import type { IpcRegistrar } from './registrar';

/** 统一通知中心 IPC：所有写入经主进程校验、去重、持久化并广播。 */
export function registerNotificationHandlers(registrar: IpcRegistrar): void {
  registrar.register('notifications:list', async (_payload, services) =>
    ok(services.notifications.list()),
  );
  registrar.register('notifications:publish', async (draft: NotificationDraft, services) =>
    ok(services.notifications.publish(draft)),
  );
  registrar.register('notifications:markRead', async ({ id }, services) =>
    ok(services.notifications.markRead(id)),
  );
  registrar.register('notifications:markAllRead', async (_payload, services) =>
    ok(services.notifications.markAllRead()),
  );
  registrar.register('notifications:dismiss', async ({ id }, services) =>
    ok(services.notifications.dismiss(id)),
  );
  registrar.register('notifications:clear', async (_payload, services) =>
    ok(services.notifications.clear()),
  );
}
