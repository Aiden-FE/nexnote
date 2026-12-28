import type { AppChannelMap } from './channels/app';
import { APP_CHANNELS } from './channels/app';
import type { VaultChannelMap } from './channels/vault';
import { VAULT_CHANNELS } from './channels/vault';
import type { FsChannelMap } from './channels/fs';
import { FS_CHANNELS } from './channels/fs';
import type { EditorChannelMap } from './channels/editor';
import { EDITOR_CHANNELS } from './channels/editor';
import type { GitChannelMap } from './channels/git';
import { GIT_CHANNELS } from './channels/git';
import type { AiChannelMap } from './channels/ai';
import { AI_CHANNELS } from './channels/ai';
import type { AgentChannelMap } from './channels/agent';
import { AGENT_CHANNELS } from './channels/agent';
import type { ChatChannelMap } from './channels/chat';
import { CHAT_CHANNELS } from './channels/chat';
import type { PluginsChannelMap } from './channels/plugins';
import { PLUGINS_CHANNELS } from './channels/plugins';
import type { SkillsChannelMap } from './channels/skills';
import { SKILLS_CHANNELS } from './channels/skills';
import type { IndexChannelMap } from './channels/index';
import { INDEX_CHANNELS } from './channels/index';
import type { SettingsChannelMap } from './channels/settings';
import { SETTINGS_CHANNELS } from './channels/settings';
import type { DocxChannelMap } from './channels/docx';
import { DOCX_CHANNELS } from './channels/docx';
import type { BinaryChannelMap } from './channels/binary';
import { BINARY_CHANNELS } from './channels/binary';
import type { PrintChannelMap } from './channels/print';
import { PRINT_CHANNELS } from './channels/print';
import type { NotificationChannelMap } from './channels/notifications';
import { NOTIFICATION_CHANNELS } from './channels/notifications';

/**
 * 全量 IPC 契约：主进程 handler 与渲染层 client 共用的单一事实来源。
 * 新通道的接入方式（后续 18 张票）：在对应命名空间文件中把 channel 字符串
 * 加进 CHANNELS 常量数组 + 在 ChannelMap interface 中声明 request/response 类型，
 * 主进程即会获得编译期强制实现，渲染层 client 获得类型推导。
 */
export interface IpcContract
  extends
    AppChannelMap,
    VaultChannelMap,
    FsChannelMap,
    EditorChannelMap,
    GitChannelMap,
    AiChannelMap,
    AgentChannelMap,
    ChatChannelMap,
    PluginsChannelMap,
    SkillsChannelMap,
    IndexChannelMap,
    SettingsChannelMap,
    DocxChannelMap,
    BinaryChannelMap,
    PrintChannelMap,
    NotificationChannelMap {}

/** 运行时已知的全部通道名（preload 侧做白名单校验用）。 */
export const IPC_CHANNELS: readonly string[] = [
  ...APP_CHANNELS,
  ...VAULT_CHANNELS,
  ...FS_CHANNELS,
  ...EDITOR_CHANNELS,
  ...GIT_CHANNELS,
  ...AI_CHANNELS,
  ...AGENT_CHANNELS,
  ...CHAT_CHANNELS,
  ...PLUGINS_CHANNELS,
  ...SKILLS_CHANNELS,
  ...INDEX_CHANNELS,
  ...SETTINGS_CHANNELS,
  ...DOCX_CHANNELS,
  ...BINARY_CHANNELS,
  ...PRINT_CHANNELS,
  ...NOTIFICATION_CHANNELS,
];

export type IpcChannel = keyof IpcContract & string;

export type ChannelRequest<C extends IpcChannel> = IpcContract[C]['request'];

export type ChannelResponse<C extends IpcChannel> = IpcContract[C]['response'];

export function isIpcChannel(value: string): value is IpcChannel {
  return IPC_CHANNELS.includes(value);
}
