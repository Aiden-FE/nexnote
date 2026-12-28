import { LocalInference } from './semantic/process';
import { SemanticService } from './semantic/service';
import { knowledgeTools } from './semantic/tools';
import { app, net, powerMonitor, dialog, ipcMain, safeStorage, session, shell } from 'electron';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { AppStore } from './vault/app-store';
import { VaultSession } from './vault/vault-session';
import { VaultCoordinator } from './sync/coordinator';
import { SyncDiagnostics } from './sync/diagnostics';
import { createHash } from 'node:crypto';
import { VaultFsService } from './fs/fs-service';
import { AppWriteTracker } from './fs/app-write-tracker';
import { VaultWatchService } from './fs/watch-service';
import { MetadataStore } from './document/metadata-store';
import { LinkIndexService } from './indexer/index-service';
import { WindowManager } from './window';
import { registerAllIpcHandlers } from './ipc';
import {
  checkForUpdates,
  downloadUpdate,
  initAutoUpdater,
  installUpdate,
  setUpdateChannel as runtimeSetUpdateChannel,
  setUpdaterNetworkHooks,
} from './updater';
import { SmokeController } from './smoke';
import { AiStore } from './ai/ai-store';
import { AiService } from './ai/ai-service';
import { RetrievalService } from './retrieval/retrieval-service';
import { createSecretVault } from './ai/secret-store';
import { SyncEngine } from './git/sync-engine';
import { GitSyncDoctor } from './git/git-sync-doctor';
import { ConfidenceService } from './confidence/confidence-service';
import { PluginService } from './plugins/plugin-service';
import { SkillService } from './skills/skill-service';
import { SettingsService } from './settings/settings-service';
import { extractUpdateSettings, syncUpdaterSettings } from './settings/update-settings-sync';
import { deriveAiProxyBypass } from './settings/network-proxy';
import { createNetworkRuntime } from './settings/network-runtime';
import { getCurrentLanguage, setCurrentLanguage } from '@nexnote/shared';
import { tCurrent } from '@nexnote/shared';
import { VaultOperationsController } from './vault/vault-operations-controller';
import { VaultCloneController } from './vault/vault-clone-controller';
import { BUILTIN_PLUGIN_MANIFESTS } from './plugins/builtin/builtin-manifests';
import { AgentGateway } from './agent/gateway';
import { readVaultSettings } from './vault/vault-manager';
import { ToolRegistry } from './agent/tool-registry';
import { createDocumentTools } from './agent/builtin-tools';
import { BinaryEditorHostManager } from './binary/binary-editor-host';
import { NotificationCenter } from './notifications/notification-center';
import { updateNotificationDraft } from './notifications/update-notices';

const isSmokeMode = process.env.NEXNOTE_SMOKE === '1';

function log(...args: unknown[]): void {
  console.log('[main]', ...args);
}

// 冒烟模式：隔离 userData，保证每次运行都是干净首启动（走向导）
if (isSmokeMode) {
  const smokeUserData = join(tmpdir(), `nexnote-smoke-${Date.now()}`);
  // The single-instance lock is created before SmokeController.init() runs on Windows.
  mkdirSync(smokeUserData, { recursive: true });
  app.setPath('userData', smokeUserData);
  log('smoke mode: userData isolated at', smokeUserData);
}

// ── 单实例锁 ─────────────────────────────────────────────
if (process.env.NEXNOTE_CHECK_SEMANTIC === '1') {
  void app
    .whenReady()
    .then(async () => {
      const { verifySemantic } = await import('./semantic/smoke');
      await verifySemantic();
      log('Semantic offline retrieval passed');
      app.exit(0);
    })
    .catch((error) => {
      log(error);
      app.exit(1);
    });
} else if (!app.requestSingleInstanceLock()) {
  log('another instance is running, quitting');
  app.quit();
} else {
  void app.whenReady().then(bootstrap);
}

let windows: WindowManager | null = null;

async function bootstrap(): Promise<void> {
  const appStore = new AppStore(join(app.getPath('userData'), 'nexnote-app.json'));
  windows = new WindowManager({
    getAppStore: () => appStore,
    devTools: !!process.env.NEXNOTE_DEVTOOLS,
  });
  // 应用级通知中心：所有模块共用；更新器的可用 / 已下载状态也只在这里成为用户通知。
  const notifications = new NotificationCenter(appStore, (items) =>
    windows?.sendToMainWindow('notifications:changed', { notifications: items }),
  );
  const networkRuntime = createNetworkRuntime({
    appSession: session.defaultSession,
    // electron-updater 6.8.9 creates this exact non-persistent partition internally.
    updatesSession: session.fromPartition('electron-updater', { cache: false }),
    systemSession: session.fromPartition('nexnote-system-proxy', { cache: false }),
  });
  setUpdaterNetworkHooks({
    beforeRequest: () => networkRuntime.ensureApplied(),
    proxyCredentials: () => networkRuntime.proxyCredentials('updates'),
  });
  app.on('login', (event, _webContents, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return;
    const credentials = networkRuntime.proxyCredentials('app');
    if (!credentials?.username) return;
    event.preventDefault();
    callback(credentials.username, credentials.password ?? '');
  });
  let initializingRoot: string | null | undefined;
  const diagnostics = new SyncDiagnostics(join(app.getPath('userData'), 'sync'));
  const vaultSession = new VaultSession({
    appStore,
    windows,
    preflight: (root: string): Promise<{ preserve: boolean }> =>
      git.preflight(root, app.hasSingleInstanceLock()),
    resumeWrites: async (root: string): Promise<void> => {
      await git.resumeCommit(root);
      await git.resumeMigration(root);
      await git.resumeTransfer(root);
      await fs.writes.resume(root);
      if (root !== vaultSession.getCurrent()?.root) await git.resumePush(root);
    },
    coordinator: new VaultCoordinator({
      stateDir: join(app.getPath('userData'), 'sync'),
      observe({ root, ...event }) {
        diagnostics.record(root, event);
      },
    }),
    freezeInput: () => {
      const win = windows?.getMainWindow();
      const enabled = win?.isEnabled();
      if (enabled) win?.setEnabled(false);
      return () => {
        if (enabled && win && !win.isDestroyed()) win.setEnabled(true);
      };
    },
    flushEditors: async () => {
      const win = windows?.getMainWindow();
      if (win) {
        await win.webContents.executeJavaScript(`
          (async () => {
            const saves = [];
            window.dispatchEvent(new CustomEvent('nexnote:save', {
              detail: { waitUntil: save => saves.push(save) }
            }));
            await Promise.all(saves);
          })()
        `);
      }
      await binaryEditors.flushAll();
      await git.flushPendingAutoCommit(tCurrent('git.service.autoSummaryBeforeExit'));
    },
    onChanged: async (vault) => {
      const root = vault?.root ?? null;
      initializingRoot = root;
      try {
        git.setRoot(root);
        index.setRoot(root);
        semantic.sync();
        await watch.sync();
        if (root) {
          diagnostics.rotate(root);
          const settings = await readVaultSettings(root);
          git.setDebounceMs(settings.git.autoCommitIntervalMs);
          git.setCommitIdentity({
            name: settings.git.commitUserName,
            email: settings.git.commitUserEmail,
          });
          git.configureAutoSync(settings.git.autoSyncIntervalSec, settings.git.syncStrategy, true);
          // Queue behind initialization without waiting on our own lease.
          void git
            .recheckBlocked()
            .catch(() => diagnostics.record(root, { stage: 'verify-recovery', code: 'BLOCKED' }));
        }
      } finally {
        initializingRoot = undefined;
      }
    },
  });
  let confidenceService: ConfidenceService | null = null;
  let retrievalService: RetrievalService | null = null;
  const index = new LinkIndexService(
    (status) => windows?.sendToMainWindow('index:statusChanged', status),
    (paths) => {
      if (confidenceService) void confidenceService.refresh(paths === null ? undefined : paths);
      semantic.sync(paths);
    },
  );
  // 文件监视（DEV-003）：事件同时驱动树刷新与 DEV-004 的防抖单文件索引。
  // 应用写入登记（DEV-020）：fs 服务写盘落盘点登记，watcher 事件据此标记 origin:'app'。
  const appWrites = new AppWriteTracker();
  const watch = new VaultWatchService({
    getRoot: () =>
      initializingRoot !== undefined ? initializingRoot : (vaultSession.getCurrent()?.root ?? null),
    getFormat: async (relPath) => {
      const root = vaultSession.getCurrent()?.root;
      if (!root) return undefined;
      const value = await new MetadataStore(root).read(relPath).catch(() => null);
      return value?.format === 'markdown' || value?.format === 'native-block'
        ? value.format
        : undefined;
    },
    isRecentAppWrite: (absPath) => appWrites.matches(absPath),
    emit: (event) => {
      windows?.sendToMainWindow('fs:changed', event);
      if (!event.origin && (event.kind === 'add' || event.kind === 'change'))
        git.scheduler.trigger('external');
      const root = vaultSession.getCurrent()?.root ?? null;
      if (event.kind === 'add' || event.kind === 'change' || event.kind === 'unlink') {
        index.scheduleUpdate(event.path, root);
      } else if (event.kind === 'addDir' || event.kind === 'unlinkDir') {
        // Directory operations can produce a storm of descendant mutations; coalesce one atomic rebuild.
        index.scheduleRebuild(root);
      }
    },
    onError: (e) => log('watch error:', e),
  });
  const git = new SyncEngine({
    diagnostics,
    onSchedule: (root, state) => {
      diagnostics.record(root, { ...state, stage: 'schedule' });
    },
    coordinator: vaultSession.coordinator,
    useSystemGit: appStore.getUseSystemGit(),
    allowSystemGitFallback: !app.isPackaged,
    defaultDebounceMs: appStore.getAutoCommitDebounceMs(),
  });
  git.setNetworkProxyResolver((remoteUrl) => networkRuntime.resolveGitProxy(remoteUrl));
  const fs = new VaultFsService(
    () => vaultSession.getCurrent()?.root ?? null,
    appWrites,
    git,
    vaultSession.coordinator,
    () => vaultSession.generation,
  );
  const confidence = new ConfidenceService(
    index,
    git,
    (paths) => windows?.sendToMainWindow('index:confidenceChanged', { paths }),
    (error) => log('confidence error:', error),
    (absPath, expected, id) => appWrites.record(absPath, expected, id),
  );
  confidenceService = confidence;
  // AI credentials live in the native OS credential manager; safeStorage is migration-only.
  const secrets = await createSecretVault();
  const aiStore = new AiStore(join(app.getPath('userData'), 'nexnote-ai.json'), secrets, {
    safeStorage,
  });
  const winRef = windows;
  const ai = new AiService({
    store: aiStore,
    sendEvent: (channel, payload) => winRef.sendToMainWindow(channel, payload),
    resolveProxyUrl: (targetUrl) => networkRuntime.resolveAiProxyUrl(targetUrl),
    getProxyBypass: () => deriveAiProxyBypass(settings.get().network),
  });

  const gitDoctor = new GitSyncDoctor({
    git,
    ai,
    getRoot: () => vaultSession.getCurrent()?.root ?? null,
  });

  const inference = new LocalInference();
  const semantic = new SemanticService(
    index,
    ai,
    (texts, query) => inference.embed(texts, query),
    app.getPath('userData'),
  );
  app.on('will-quit', () => {
    semantic.close();
    inference.shutdown();
  });
  retrievalService = new RetrievalService({
    index,
    semantic,
    onStatus: (status) => winRef.sendToMainWindow('ai:retrievalStatus', { status }),
  });

  // DEV-013 插件沙箱运行时：staging/状态存于 userData（vault 之外），宿主版本用于 minAppVersion 判定。
  const plugins = new PluginService({
    stateFile: join(app.getPath('userData'), 'nexnote-plugins.json'),
    pluginsRoot: join(app.getPath('userData'), 'plugins'),
    hostVersion: app.getVersion(),
  });
  // DEV-015：随包内置示范插件（Mermaid/KaTeX）预置激活（可禁用、不可卸载）。
  plugins.seedBuiltins(BUILTIN_PLUGIN_MANIFESTS);

  // DEV-014 检索 Skill 系统：内置三阶段检索 + 插件参数化 Skill，多 Skill 合并重排。
  const skills = new SkillService({
    stateFile: join(app.getPath('userData'), 'nexnote-skills.json'),
    retrieve: (options) => retrievalService.retrieve(options),
    plugins,
  });
  const tools = new ToolRegistry([
    ...createDocumentTools({
      document: {
        read: (path) => fs.readTextFile(path),
        write: (path, content) => fs.writeTextFile(path, content, true),
        capture: () => fs.capture(),
        writeTransaction: (writes, session) =>
          fs.mutate(async (tx) => {
            const plan = writes.map((w) => ({
              path: w.path,
              base: createHash('sha256').update(w.baseText).digest('hex'),
              bytes: Buffer.from(w.content),
            }));
            await fs.writes.apply(tx, plan);
            git.scheduleAutoCommit(tCurrent('git.service.autoSummarySavePage'));
          }, session),
      },
    }),
    ...knowledgeTools(index, retrievalService, semantic),
  ]);
  const agent = new AgentGateway({
    knowledgeAccess: () => semantic.access,
    ai,
    tools,
    skills,
    sendEvent: (channel, payload) => winRef.sendToMainWindow(channel, payload),
  });

  // DEV-016：全局设置单一权威（替代 AppStore 中的零散字段 + localStorage 主题）。
  // smoke 模式固定 zh-CN：266 项打包断言按中文 UI 文案编写，而 ADR-0023 阶段①
  // 让无设置文件的首启动按系统语言初始化——英文系统的 CI runner 会让 UI 变英文，
  // 全部断言等待超时（v0.0.35 首次 tag 流水线 smoke 两连超时的根因）。
  const settings = new SettingsService(
    join(app.getPath('userData'), 'nexnote-settings.json'),
    isSmokeMode ? 'zh-CN' : undefined,
  );
  // ADR-0023 stage 3：主进程 native menu/dialog 与渲染层共享同一当前语言权威。
  setCurrentLanguage(settings.get().appearance.language);
  await networkRuntime.apply(settings.get().network).catch((error) => {
    log('network proxy apply failed:', error);
  });
  const applyGlobalSettings = (global: ReturnType<SettingsService['get']>): void => {
    const useSystemGit = global.git.useSystemGit;
    git.setUseSystemGit(useSystemGit);
    if (appStore.getUseSystemGit() !== useSystemGit) {
      appStore.setUseSystemGit(useSystemGit);
    }
  };
  applyGlobalSettings(settings.get());
  let previousNetwork = settings.get().network;
  // DEV-016：updater 设置以 SettingsService.updates 为唯一权威，
  // 启动时同步到 updater 运行态 + AppStore 镜像；onChange 持续 diff-apply。
  const updaterSettings = extractUpdateSettings(settings);
  if (!isSmokeMode) syncUpdaterSettings(settings, appStore);
  settings.onChange((global) => {
    const languageChanged = getCurrentLanguage() !== global.appearance.language;
    const networkChanged = JSON.stringify(previousNetwork) !== JSON.stringify(global.network);
    previousNetwork = global.network;
    setCurrentLanguage(global.appearance.language);
    if (languageChanged) windows?.buildApplicationMenu();
    if (languageChanged) binaryEditors.applyLanguage(global.appearance.language);
    applyGlobalSettings(global);
    if (networkChanged) {
      void networkRuntime
        .apply(global.network)
        .catch((error) => log('network proxy apply failed:', error));
    }
    void (async () => {
      const root = vaultSession.getCurrent()?.root;
      const vault = root ? await readVaultSettings(root) : null;
      windows?.sendToMainWindow('settings:changed', { global, vault });
      if (root) {
        try {
          windows?.sendToMainWindow('git:statusChanged', await git.status());
        } catch {
          // 设置持久化已成功；Git 状态可在下一次常规刷新时恢复。
        }
      }
    })();
  });
  const wake = (reason: 'resume' | 'online') => {
    void networkRuntime
      .apply(settings.get().network)
      .catch((error) => log('network proxy apply failed:', error));
    if (git.scheduler.state.phase === 'blocked') void git.recheckBlocked().catch(() => undefined);
    else git.scheduler.trigger(reason);
  };
  powerMonitor.on('resume', () => wake('resume'));
  let online = net.isOnline();
  const networkTimer = setInterval(() => {
    const next = net.isOnline();
    if (next && !online) wake('online');
    online = next;
  }, 5000);
  networkTimer.unref();
  app.once('will-quit', () => {
    clearInterval(networkTimer);
    setUpdaterNetworkHooks(null);
  });

  // DEV-016：向导操作取消控制器（sender scoped AbortController）。
  const vaultOperations = new VaultOperationsController();

  // DEV-016：一次性 clone 授权（sender 绑定 + TTL + bounded）。
  const vaultClones = new VaultCloneController();

  // DEV-016：sender 生命周期回收。webContents 销毁时同步释放其 token/operation，
  // 防止关闭向导窗口后 AbortController / 令牌泄露。
  app.on('web-contents-created', (_event, contents) => {
    contents.on('destroyed', () => {
      vaultOperations.disposeSender(contents.id);
      vaultClones.disposeSender(contents.id);
    });
  });

  // DEV-018：自动更新。配置以 SettingsService.updates 为单一权威（DEV-016）；
  // syncUpdaterSettings 已将其同步到 updater 运行态，initAutoUpdater 据此初始化。
  // Smoke 模式隔离外部生产 feed：端测输出必须只取决于被测应用，不受启动时
  // 自动更新网络状况影响；正式用户路径仍完整使用 SettingsService 配置。
  initAutoUpdater(
    log,
    (status) => {
      windows?.sendToMainWindow('app:updateStatus', status);
      const draft = updateNotificationDraft(status);
      if (draft) notifications.publish(draft);
    },
    {
      channel: updaterSettings.channel,
      autoDownload: isSmokeMode ? false : updaterSettings.autoDownload,
      checkOnLaunch: isSmokeMode ? false : updaterSettings.checkOnLaunch,
    },
  );

  const binaryEditors = new BinaryEditorHostManager();
  registerAllIpcHandlers(ipcMain, {
    windows,
    appStore,
    notifications,
    vaultSession,
    fs,
    ai,
    agent,
    git,
    gitDoctor,
    diagnostics,
    binaryEditors,
    dialogs: {
      async pickDirectory() {
        const win = windows?.getMainWindow() ?? null;
        const options: Electron.OpenDialogOptions = {
          title: tCurrent('app.dialog.pickDirectory'),
          properties: ['openDirectory', 'createDirectory'],
        };
        const result = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options);
        return result.canceled ? null : (result.filePaths[0] ?? null);
      },
      async pickFile(filters) {
        const win = windows?.getMainWindow() ?? null;
        const options: Electron.OpenDialogOptions = {
          title: tCurrent('app.dialog.pickFile'),
          properties: ['openFile'],
          ...(filters ? { filters } : {}),
        };
        const result = win
          ? await dialog.showOpenDialog(win, options)
          : await dialog.showOpenDialog(options);
        return result.canceled ? null : (result.filePaths[0] ?? null);
      },
    },
    async trash(absPath) {
      await shell.trashItem(absPath);
    },
    async revealItem(absPath) {
      shell.showItemInFolder(absPath);
    },
    watch,
    index,
    confidence,
    semantic,
    retrieval: retrievalService,
    plugins,
    skills,
    settings,
    vaultOperations,
    vaultClones,
    appInfo() {
      return {
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        isPackaged: app.isPackaged,
        electronVersion: process.versions.electron ?? 'unknown',
      };
    },
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    setUpdateChannel(channel) {
      // 单一权威：SettingsService.updates。onChange 中 diff-apply 到 updater 并镜像 AppStore。
      const before = extractUpdateSettings(settings).channel;
      settings.update({ updates: { channel } });
      const after = extractUpdateSettings(settings).channel;
      // channel 切换成功与否由 SettingsService 规范化结果决定
      if (after !== before) {
        // 触发 updater 运行态切换 + channel-switched 状态事件
        runtimeSetUpdateChannel(after);
      }
      return {
        status: (after === channel ? 'channel-switched' : 'error') as 'channel-switched' | 'error',
        message:
          after === channel
            ? tCurrent('updates.channelSwitched', { channel })
            : tCurrent('updates.channelUnsupported', { channel }),
        channel: after,
      };
    },
    getUpdateSettings() {
      // 单一权威：SettingsService.updates
      return extractUpdateSettings(settings);
    },
    setUpdateSettings(patch) {
      // 单一权威：SettingsService.updates。onChange diff-apply 到 updater/AppStore。
      settings.update({ updates: patch });
      return extractUpdateSettings(settings);
    },
  });

  // 单实例：第二个实例启动时聚焦既有窗口（未来：解析 argv 文件路径直接打开，DEV-019）
  app.on('second-instance', () => windows?.focusMain());

  if (isSmokeMode) {
    const smoke = new SmokeController({
      windows,
      // Packaged resources/ASAR are read-only; smoke evidence must use writable temp storage.
      outputDir:
        process.env.NEXNOTE_SMOKE_OUTPUT_DIR ??
        process.env.NEXNOTE_SMOKE_DIR ??
        join(app.getPath('temp'), `nexnote-smoke-results-${Date.now()}`),
    });
    void smoke.init();
  }

  const mainWindow = windows.createMainWindow();
  // DEV-096：原生应用菜单（macOS 系统菜单栏），取代渲染层 FileMenuBar。
  windows.buildApplicationMenu();
  try {
    windows.createTray();
  } catch (error) {
    log('Could not create the Windows tray icon', error);
  }
  // DEV-074：二进制编辑器宿主挂到主窗口（WebContentsView 子视图满铺内容区）。
  binaryEditors.attach(mainWindow);
  // Explicit Quit must resume after asynchronous editor saves and vault draining.
  let quitRequested = false;
  app.on('before-quit', () => {
    quitRequested = true;
  });
  function protectClose(win: Electron.BrowserWindow) {
    let closing = false;
    win.on('close', (event) => {
      event.preventDefault();
      if (closing || (!quitRequested && windows?.hideMainToTray(win))) return;
      closing = true;
      void vaultSession
        .prepareExit(async () => {
          binaryEditors.destroyAll();
          win.destroy();
        })
        .then(() => {
          if (quitRequested) app.quit();
        })
        .catch((error: unknown) => {
          closing = false;
          quitRequested = false;
          log('Save failed; keeping the window open', error);
          if (!win.isDestroyed()) {
            windows?.focusMain();
            void dialog.showMessageBox(win, {
              type: 'error',
              title: tCurrent('app.dialog.binaryFlush.title'),
              message: tCurrent('app.dialog.binaryFlush.message'),
              detail: error instanceof Error ? error.message : String(error),
              buttons: [tCurrent('app.dialog.binaryFlush.button')],
            });
          }
        });
    });
  }
  protectClose(mainWindow);
  app.on('activate', () => {
    if (!windows?.getMainWindow()) {
      const win = windows?.createMainWindow();
      if (win) {
        binaryEditors.attach(win);
        protectClose(win);
      }
    }
  });
  app.on('window-all-closed', () => {
    if (!quitRequested && process.platform !== 'darwin') app.quit();
  });
}

app.on('web-contents-created', (_event, contents) => {
  // 兜底：任何 webContents 都不允许被导航去未知 origin（与窗口层校验双保险）
  contents.on('will-attach-webview', (event) => event.preventDefault());
});
