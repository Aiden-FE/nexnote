import type { SemanticService } from '../semantic/service';
import type { SyncDiagnostics } from '../sync/diagnostics';
import type {
  AppInfo,
  UpdateChannel,
  UpdateCheckResult,
  UpdateInstallResult,
  UpdateSettings,
  UpdateSettingsPatch,
} from '@nexnote/shared';
import type { AppStore } from '../vault/app-store';
import type { SettingsService } from '../settings/settings-service';
import type { VaultCloneController } from '../vault/vault-clone-controller';
import type { VaultOperationsController } from '../vault/vault-operations-controller';
import type { VaultSession } from '../vault/vault-session';
import type { VaultFsService } from '../fs/fs-service';
import type { VaultWatchService } from '../fs/watch-service';
import type { SyncEngine } from '../git/sync-engine';
import type { GitSyncDoctor } from '../git/git-sync-doctor';
import type { WindowManager } from '../window';
import type { AiService } from '../ai/ai-service';
import type { LinkIndexService } from '../indexer/index-service';
import type { ConfidenceService } from '../confidence/confidence-service';
import type { RetrievalService } from '../retrieval/retrieval-service';
import type { PluginService } from '../plugins/plugin-service';
import type { SkillService } from '../skills/skill-service';
import type { AgentGateway } from '../agent/gateway';
import type { BinaryEditorHostManager } from '../binary/binary-editor-host';
import type { NotificationCenter } from '../notifications/notification-center';

/** 注入给所有 IPC handler 的服务集合（全部可替身，便于单测）。 */
export interface IpcServices {
  windows: WindowManager;
  appStore: AppStore;
  vaultSession: VaultSession;
  fs: VaultFsService;
  /** AI 组装层（DEV-009）：密钥仅存在于此层 + 系统钥匙串 */
  ai: AiService;
  agent: AgentGateway;
  git: SyncEngine;
  diagnostics?: SyncDiagnostics;
  /** Git 同步诊断/安全修复（dry-run + 一次性 ticket + 显式确认）。 */
  gitDoctor?: GitSyncDoctor;
  /** 系统目录选择对话框（渲染层无原生能力，统一走主进程） */
  dialogs: {
    pickDirectory(): Promise<string | null>;
    pickFile(filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
  };
  /** 移入系统回收站（fs:delete toTrash=true 时使用） */
  trash(absPath: string): Promise<void>;
  /** 在系统文件管理器中显示文件（fs:revealInFinder） */
  revealItem(absPath: string): Promise<void>;
  /** vault 文件监视（fs:changed 事件源，DEV-003） */
  watch: VaultWatchService;
  /** SQLite 关系索引（DEV-004）。 */
  index: LinkIndexService;
  confidence?: ConfidenceService;
  /** DEV-011 向量召回（可选：未打开 vault/无 embedding 时降级）。 */
  semantic?: SemanticService;
  retrieval?: RetrievalService;
  /** DEV-013 插件沙箱运行时与能力 RPC。 */
  plugins: PluginService;
  /** DEV-014 检索 Skill 系统（多 Skill 合并重排）。 */
  skills?: SkillService;
  /** DEV-016：全局设置唯一真值（AppStore 之外，设置页全部接入）。 */
  settings: SettingsService;
  /** DEV-016：vault 向导操作控制器（create/open/clone），sender/controller scoped，可取消。 */
  vaultOperations: VaultOperationsController;
  /** DEV-016：一次性 clone 授权（sender scoped + TTL + bounded）。 */
  vaultClones: VaultCloneController;
  /** DEV-074：二进制编辑器 WebContentsView 宿主管理（docx/xlsx/mindmap）。 */
  binaryEditors: BinaryEditorHostManager;
  /** 应用级统一通知中心：模块发布 / 最近收件箱 / 已读与删除。 */
  notifications: NotificationCenter;
  appInfo(): AppInfo;
  checkForUpdates(): Promise<UpdateCheckResult>;
  downloadUpdate(): Promise<UpdateCheckResult>;
  installUpdate(): Promise<UpdateInstallResult>;
  setUpdateChannel(channel: UpdateChannel): UpdateCheckResult;
  getUpdateSettings(): UpdateSettings;
  setUpdateSettings(patch: UpdateSettingsPatch): UpdateSettings;
}
