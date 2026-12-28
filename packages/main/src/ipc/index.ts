import type { IpcMainLike } from './registrar';
import { createIpcRegistrar } from './registrar';
import type { IpcServices } from './services';
import { registerAppHandlers, registerNamespacePingHandlers } from './app-handlers';
import { registerGitHandlers } from './git-handlers';
import { registerVaultHandlers } from './vault-handlers';
import { registerFsHandlers } from './fs-handlers';
import { registerAiHandlers } from './ai-handlers';
import { registerAgentHandlers } from './agent-handlers';
import { registerChatHandlers } from './chat-handlers';
import { registerIndexHandlers } from './index-handlers';
import { registerPluginHandlers } from './plugin-handlers';
import { registerSkillHandlers } from './skill-handlers';
import { registerSettingsHandlers } from './settings-handlers';
import { registerDocxHandlers } from './docx-handlers';
import { registerBinaryHandlers } from './binary-handlers';
import { registerPrintHandlers } from './print-handlers';
import { registerNotificationHandlers } from './notification-handlers';

/** 注册全部命名空间 handler。新增命名空间 = 新增文件 + 在这里追加一行。 */
export function registerAllIpcHandlers(ipcMain: IpcMainLike, services: IpcServices) {
  // Auto-commit completes outside an IPC request; bridge service transitions once.
  services.git.onStatusChanged((status) =>
    services.windows.sendToMainWindow('git:statusChanged', status),
  );
  // DEV-076：sync 阶段的进度事件（含自动同步触发的那次）也要广播到主窗口，
  // 让 UI 显示阶段文案并在 done/error 终态收尾 spinner。
  services.git.onSyncProgress((event) =>
    services.windows.sendToMainWindow('git:syncProgress', event),
  );
  const registrar = createIpcRegistrar(ipcMain, services);
  registerAppHandlers(registrar);
  registerVaultHandlers(registrar);
  registerFsHandlers(registrar);
  registerAiHandlers(registrar, services.ai);
  registerAgentHandlers(registrar, services.agent);
  registerChatHandlers(registrar);
  registerGitHandlers(registrar);
  registerIndexHandlers(registrar);
  registerPluginHandlers(registrar);
  registerSkillHandlers(registrar);
  registerSettingsHandlers(registrar);
  registerDocxHandlers(registrar);
  registerBinaryHandlers(registrar);
  registerPrintHandlers(registrar);
  registerNotificationHandlers(registrar);
  registerNamespacePingHandlers(registrar);
  return registrar;
}

export { createIpcRegistrar } from './registrar';
export type { IpcRegistrar, IpcHandler, IpcMainLike } from './registrar';
export type { IpcServices } from './services';
