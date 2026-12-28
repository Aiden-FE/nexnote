import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import {
  NOTIFICATION_LIMIT,
  type AppNotification,
  type NotificationAction,
  type NotificationSeverity,
  type RecentVaultEntry,
  type UpdateChannel,
} from '@nexnote/shared';

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

export interface AppStoreData {
  version: 1;
  lastVaultPath: string | null;
  recentVaults: RecentVaultEntry[];
  windowBounds: WindowBounds | null;
  updateChannel: UpdateChannel | null;
  /** Git binary preference; persisted in app userData rather than a vault. */
  useSystemGit: boolean;
  /** 自动提交防抖（毫秒），持久化到应用 userData；受 DEBOUNCE_RANGE_MS 约束。 */
  autoCommitDebounceMs: number;
  updateAutoDownload: boolean;
  updateCheckOnLaunch: boolean;
  /** 产品统一通知中心的最近收件箱；应用级，不随知识库切换。 */
  notifications: AppNotification[];
}

export const MAX_RECENT_VAULTS = 10;
export const DEFAULT_AUTO_COMMIT_DEBOUNCE_MS = 30_000;
export const AUTO_COMMIT_DEBOUNCE_RANGE_MS = { min: 500, max: 10 * 60_000 };

function coerceDebounceMs(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_AUTO_COMMIT_DEBOUNCE_MS;
  return Math.min(
    AUTO_COMMIT_DEBOUNCE_RANGE_MS.max,
    Math.max(AUTO_COMMIT_DEBOUNCE_RANGE_MS.min, Math.round(raw)),
  );
}

const NOTIFICATION_SEVERITIES: readonly NotificationSeverity[] = [
  'info',
  'success',
  'warning',
  'error',
  'update',
];

function coerceNotificationAction(raw: unknown): NotificationAction | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const action = raw as Record<string, unknown>;
  if (action.type !== 'open-settings') return undefined;
  if (action.section === undefined) return { type: 'open-settings' };
  if (action.section === 'general' || action.section === 'updates') {
    return { type: 'open-settings', section: action.section };
  }
  return undefined;
}

function coerceNotifications(raw: unknown): AppNotification[] {
  if (!Array.isArray(raw)) return [];
  const result: AppNotification[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const notice = item as Record<string, unknown>;
    if (
      typeof notice.id !== 'string' ||
      typeof notice.source !== 'string' ||
      typeof notice.title !== 'string' ||
      typeof notice.body !== 'string' ||
      typeof notice.createdAt !== 'number' ||
      !Number.isFinite(notice.createdAt) ||
      !NOTIFICATION_SEVERITIES.includes(notice.severity as NotificationSeverity) ||
      (notice.readAt !== null &&
        (typeof notice.readAt !== 'number' || !Number.isFinite(notice.readAt)))
    ) {
      continue;
    }
    const action = coerceNotificationAction(notice.action);
    result.push({
      id: notice.id,
      source: notice.source,
      title: notice.title,
      body: notice.body,
      severity: notice.severity as NotificationSeverity,
      createdAt: notice.createdAt,
      readAt: notice.readAt,
      ...(typeof notice.dedupeKey === 'string' ? { dedupeKey: notice.dedupeKey } : {}),
      ...(action ? { action } : {}),
    });
    if (result.length >= NOTIFICATION_LIMIT) break;
  }
  return result;
}

function defaults(): AppStoreData {
  return {
    version: 1,
    lastVaultPath: null,
    recentVaults: [],
    windowBounds: null,
    updateChannel: null,
    useSystemGit: false,
    autoCommitDebounceMs: DEFAULT_AUTO_COMMIT_DEBOUNCE_MS,
    updateAutoDownload: true,
    updateCheckOnLaunch: true,
    notifications: [],
  };
}

function coerce(raw: unknown): AppStoreData {
  const base = defaults();
  if (typeof raw !== 'object' || raw === null) return base;
  const data = raw as Partial<AppStoreData>;
  const recent = Array.isArray(data.recentVaults)
    ? data.recentVaults.filter(
        (e): e is RecentVaultEntry =>
          typeof e === 'object' && e !== null && typeof e.path === 'string',
      )
    : [];
  return {
    version: 1,
    lastVaultPath: typeof data.lastVaultPath === 'string' ? data.lastVaultPath : null,
    recentVaults: recent.slice(0, MAX_RECENT_VAULTS),
    windowBounds:
      typeof data.windowBounds === 'object' && data.windowBounds !== null
        ? data.windowBounds
        : null,
    updateChannel:
      data.updateChannel === 'stable' ||
      data.updateChannel === 'beta' ||
      data.updateChannel === 'alpha'
        ? data.updateChannel
        : null,
    useSystemGit: data.useSystemGit === true,
    autoCommitDebounceMs: coerceDebounceMs(data.autoCommitDebounceMs),
    updateAutoDownload: data.updateAutoDownload !== false,
    updateCheckOnLaunch: data.updateCheckOnLaunch !== false,
    notifications: coerceNotifications(data.notifications),
  };
}

/**
 * 应用级持久化存储（userData/nexnote-app.json）：最近 vault 列表、上次 vault、窗口边界。
 * 损坏时回退默认值（不抛错——这些全是可丢的派生状态）。
 */
export class AppStore {
  private data: AppStoreData;

  constructor(private readonly filePath: string) {
    this.data = this.load();
  }

  private load(): AppStoreData {
    try {
      return coerce(JSON.parse(readFileSync(this.filePath, 'utf8')));
    } catch {
      return defaults();
    }
  }

  get(): Readonly<AppStoreData> {
    return this.data;
  }

  /** 原子持久化（tmp + rename）。 */
  private persist(): void {
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
    renameSync(tmp, this.filePath);
  }

  setLastVault(root: string | null): void {
    this.data.lastVaultPath = root;
    this.persist();
  }

  touchRecent(root: string): void {
    const entry: RecentVaultEntry = {
      path: root,
      name: path.basename(root),
      lastOpenedAt: Date.now(),
    };
    this.data.recentVaults = [
      entry,
      ...this.data.recentVaults.filter((e) => e.path !== root),
    ].slice(0, MAX_RECENT_VAULTS);
    this.persist();
  }

  removeRecent(root: string): void {
    this.data.recentVaults = this.data.recentVaults.filter((e) => e.path !== root);
    this.persist();
  }

  /** 过滤仍存在于磁盘上的最近 vault（启动时调用）。 */
  existingRecents(): RecentVaultEntry[] {
    return this.data.recentVaults.filter((e) => existsSync(e.path));
  }

  setWindowBounds(bounds: WindowBounds): void {
    this.data.windowBounds = bounds;
    this.persist();
  }

  setUpdateChannel(channel: UpdateChannel): void {
    this.data.updateChannel = channel;
    this.persist();
  }

  getUpdateAutoDownload(): boolean {
    return this.data.updateAutoDownload;
  }

  setUpdateAutoDownload(enabled: boolean): void {
    this.data.updateAutoDownload = enabled === true;
    this.persist();
  }

  getUpdateCheckOnLaunch(): boolean {
    return this.data.updateCheckOnLaunch;
  }

  setUpdateCheckOnLaunch(enabled: boolean): void {
    this.data.updateCheckOnLaunch = enabled === true;
    this.persist();
  }

  /** 通知中心是唯一写入者；AppStore 只负责原子保存最近 N 条。 */
  setNotifications(notifications: AppNotification[]): void {
    this.data.notifications = notifications.slice(0, NOTIFICATION_LIMIT);
    this.persist();
  }

  getUseSystemGit(): boolean {
    return this.data.useSystemGit;
  }

  setUseSystemGit(enabled: boolean): void {
    this.data.useSystemGit = enabled === true;
    this.persist();
  }

  getAutoCommitDebounceMs(): number {
    return this.data.autoCommitDebounceMs;
  }

  setAutoCommitDebounceMs(milliseconds: number): void {
    this.data.autoCommitDebounceMs = coerceDebounceMs(milliseconds);
    this.persist();
  }
}
