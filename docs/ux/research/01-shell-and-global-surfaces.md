# 01 桌面壳层与全局入口盘点

> 范围：Electron 桌面端 Shell、全局入口、状态与可达性。  
> 证据口径：当前工作树中的一手源码、共享类型/契约、构建配置、品牌规范与对应实现工单；不包含实机操作、屏幕阅读器测试或设计取舍。  
> 研究基线：开始时 `HEAD` 为 `084fda78eab0d4833c14c6326baa4a638e7b99dc`（CodeGraph 不存在）。本文只记录现有事实，不做设计决策。

## 1. 启动状态、首次配置与 OS 壳层

### 1.1 启动状态机

启动流程是渲染层三态状态机，状态在 `App` 内维护，源码见 `packages/renderer/src/App.tsx:20`、`packages/renderer/src/App.tsx:31`、`packages/renderer/src/App.tsx:64`：

```text
loading
  -> invoke("vault:getState")
       -> mode = ready      -> WorkspaceView
       -> mode = onboarding -> OnboardingWizard
  -> invoke 抛错            -> console.error + OnboardingWizard(recent = [])
```

- `loading` 只渲染一行 `app.startup.loading` 文本，没有阶段进度、超时说明或重试按钮：`packages/renderer/src/App.tsx:64`、`packages/renderer/src/App.tsx:65`。
- `vault:getState` 失败时渲染层吞掉错误并构造空最近列表进入 onboarding，因此“启动 IPC/恢复失败”和“首次使用”在界面上不可区分：`packages/renderer/src/App.tsx:38`、`packages/renderer/src/App.tsx:39`。
- 全局快捷键运行时、页面跳转注入以及 4 个全局层在 `App` 顶层无条件挂载，并未限制为 `phase === ready`，因此加载与 onboarding 阶段同样可以触发 `Mod+K`、搜索、翻译等入口：`packages/renderer/src/App.tsx:58`、`packages/renderer/src/App.tsx:59`、`packages/renderer/src/App.tsx:69`、`packages/renderer/src/App.tsx:73`、`packages/renderer/src/App.tsx:74`、`packages/renderer/src/App.tsx:75`、`packages/renderer/src/App.tsx:76`。

主进程启动时只尝试恢复上次 vault。若上次目录失效则清除记录；若恢复出的 vault 不是 Git 仓库则关闭并回到 onboarding；若存在当前 vault 则固定返回 `showWelcome: false`：`packages/main/src/ipc/vault-handlers.ts:67`、`packages/main/src/vault/vault-session.ts:124`、`packages/main/src/ipc/vault-handlers.ts:101`、`packages/main/src/ipc/vault-handlers.ts:108`。

### 1.2 “启动时”设置与实际流程错位

- 常规设置页暴露三选一：恢复上次知识库、显示欢迎页、打开特定知识库，并持久化 `startup.behavior` 与 `startup.specificVaultPath`：`packages/renderer/src/features/settings/index.tsx:287`、`packages/renderer/src/features/settings/index.tsx:294`、`packages/shared/src/types/settings.ts:54`。
- 设置服务只负责保存和校验这两个字段；在 `packages/main/src`、`packages/renderer/src`、`packages/shared/src` 中未发现启动路径消费 `startup.behavior` 或 `specificVaultPath`：`packages/main/src/settings/settings-service.ts:490`、`packages/main/src/ipc/vault-handlers.ts:72`。
- `VaultStartupState` 虽包含 `showWelcome`：`packages/shared/src/types/vault.ts:105`，主进程固定返回 `false`：`packages/main/src/ipc/vault-handlers.ts:108`，渲染层也只读取 `mode` 和 `vault/recent`：`packages/renderer/src/App.tsx:31`。
- 渲染层的 tab store 在模块初始化时无条件创建唯一初始 `welcome` tab：`packages/renderer/src/stores/tab-store.ts:123`、`packages/renderer/src/stores/tab-store.ts:126`。是否显示欢迎页当前不受 `showWelcome` 或启动设置控制。

### 1.3 Onboarding、Clone 与欢迎 Tab

- Onboarding 的 `choose` 一步提供新建 vault、打开本地目录、克隆远程仓库三个选项卡；存在最近记录时展示最多 5 项，可点击打开或移除：`packages/renderer/src/onboarding/OnboardingWizard.tsx:223`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:229`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:243`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:257`。
- 打开本地目录先执行 `vault:inspect`；已有 Git 仓库直接打开，否则进入内联确认区，只有确认后才带 `initGit: true` 打开：`packages/renderer/src/onboarding/OnboardingWizard.tsx:58`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:97`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:201`。
- 新建流程包含名称、父目录、是否初始化 Git；克隆流程包含远端 URL、目标目录、预检查 token 和实际克隆：`packages/renderer/src/onboarding/OnboardingWizard.tsx:111`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:348`、`packages/renderer/src/onboarding/CloneRemoteStep.tsx:41`、`packages/renderer/src/onboarding/CloneRemoteStep.tsx:49`。
- Onboarding 顶部没有使用 `BrandMark`，而是渲染一个带字母 `N` 的主题色方块：`packages/renderer/src/onboarding/OnboardingWizard.tsx:151`。
- 工作区内的默认 `welcome` tab 使用 `BrandMark`，提供“入门文档（打开外部文档）”“打开命令面板”“切换主题”“展开/收起 Dock”和三张能力说明卡：`packages/renderer/src/pages/WelcomePage.tsx:43`、`packages/renderer/src/pages/WelcomePage.tsx:62`、`packages/renderer/src/pages/WelcomePage.tsx:64`、`packages/renderer/src/pages/WelcomePage.tsx:74`、`packages/renderer/src/pages/WelcomePage.tsx:84`、`packages/renderer/src/pages/WelcomePage.tsx:92`。其中 `data-testid="welcome-start-tour"` 的按钮实际打开产品文档，而不是启动 Guided Tour：`packages/renderer/src/pages/WelcomePage.tsx:62`、`packages/renderer/src/pages/WelcomePage.tsx:64`。

### 1.4 主窗口、原生菜单与托盘

- 主窗口默认 `1360 x 860`，最小 `960 x 600`，窗口标题为 `NexNote`；保存的 bounds 会校验最小尺寸和可见显示区重叠：`packages/main/src/window.ts:29`、`packages/main/src/window.ts:31`、`packages/main/src/window.ts:46`、`packages/main/src/window.ts:92`、`packages/main/src/window.ts:101`。
- `BrowserWindow` 没有设置 `frame: false` 或自定义 `titleBarStyle`，沿用 Electron/OS 原生标题栏与窗口按钮：`packages/main/src/window.ts:92`。关闭前保存普通 bounds 与最大化状态：`packages/main/src/window.ts:119`。
- 原生应用菜单模板包含 File（新建块页、新建 Markdown、新建 XLSX/XMind、导入 DOCX/XLSX/XMind、打印）、Edit、View、Window：`packages/main/src/window-menu.ts:16`、`packages/main/src/window-menu.ts:21`、`packages/main/src/window-menu.ts:26`、`packages/main/src/window-menu.ts:31`、`packages/main/src/window-menu.ts:40`、`packages/main/src/window-menu.ts:55`、`packages/main/src/window-menu.ts:85`。菜单动作通过 `menu:action` 发给工作区执行：`packages/main/src/window.ts:257`、`packages/renderer/src/shell/WorkspaceView.tsx:56`。
- Windows 隐藏常驻菜单栏但保留原生菜单 accelerator：`packages/main/src/window.ts:112`、`packages/main/src/window.ts:255`。Windows 的 tab bar 左端提供一个文件图标按钮，调用 `app:showFileMenu` 弹出 File 子菜单：`packages/renderer/src/split/SplitView.tsx:55`、`packages/renderer/src/split/SplitView.tsx:61`、`packages/main/src/window.ts:246`。macOS 使用系统菜单栏；Linux 未执行 Windows 的隐藏调用。
- 托盘仅在 Windows 创建，图标打包时来自 `tray.ico`，开发时来自 `build/icon.ico`；单击托盘聚焦主窗，右键菜单为“显示 / 退出”：`packages/main/src/window.ts:178`、`packages/main/src/window.ts:181`、`packages/main/src/window.ts:186`、`packages/main/src/window.ts:188`、`packages/main/src/window.ts:205`。图标资源映射见 `electron-builder.yml:101`、`electron-builder.yml:103`。
- 主窗 `close` 在非显式退出且托盘存在时转为隐藏，不销毁窗口；显式退出走 `before-quit`，随后通过 `VaultSession.prepareExit` 保存/冲刷编辑器再销毁窗口：`packages/main/src/index.ts:544`、`packages/main/src/index.ts:547`、`packages/main/src/index.ts:551`、`packages/main/src/index.ts:554`。退出冲刷失败会保持窗口并弹出原生错误对话框：`packages/main/src/index.ts:567`。
- macOS 风格行为由 `activate` 重建不存在的主窗；非 macOS 且显式退出时 `window-all-closed` 再调用 `app.quit()`：`packages/main/src/index.ts:579`、`packages/main/src/index.ts:588`。

## 2. 工作区三栏与持久化布局

工作区结构固定为“左侧栏 + 中央单个 tab 栈 + 右侧 Dock + 底部状态栏”，左右分隔线可拖拽；中央没有并排 Editor Group：`packages/renderer/src/shell/WorkspaceView.tsx:69`、`packages/renderer/src/shell/WorkspaceView.tsx:72`、`packages/renderer/src/shell/WorkspaceView.tsx:74`、`packages/renderer/src/shell/WorkspaceView.tsx:80`、`packages/renderer/src/shell/WorkspaceView.tsx:82`、`packages/renderer/src/split/SplitView.tsx:99`。

- Sidebar 默认宽 `260`，可调范围 `180-480`；折叠态是 `w-11`（44px）图标栏：`packages/renderer/src/stores/ui-store.ts:6`、`packages/renderer/src/stores/ui-store.ts:7`、`packages/renderer/src/stores/ui-store.ts:60`、`packages/renderer/src/shell/Sidebar.tsx:39`。
- Dock 默认隐藏、默认宽 `320`，可调范围 `240-560`；`toggleDock` 只切换可见性，`setActiveDockPanel` 会同时打开 Dock：`packages/renderer/src/stores/ui-store.ts:8`、`packages/renderer/src/stores/ui-store.ts:9`、`packages/renderer/src/stores/ui-store.ts:64`、`packages/renderer/src/stores/ui-store.ts:66`、`packages/renderer/src/stores/ui-store.ts:98`。
- 布局持久化字段包括 `sidebarWidth`、`sidebarCollapsed`、`activeSidebarPanelId`、`dockVisible`、`dockWidth`、页面树折叠目录/显示开关、`guideCompleted` 和 `tabOrder`，变更后 600ms 防抖写入 vault 配置：`packages/renderer/src/shell/layout-persistence.ts:21`、`packages/renderer/src/shell/layout-persistence.ts:48`、`packages/renderer/src/shell/layout-persistence.ts:65`、`packages/shared/src/types/vault.ts:44`。
- `activeDockPanelId` 不在 `VaultLayout` 中，也不在 restore/collect 中：`packages/shared/src/types/vault.ts:44`、`packages/renderer/src/shell/layout-persistence.ts:25`、`packages/renderer/src/shell/layout-persistence.ts:54`。重新启动后 `activeDockPanelId` 回到 `null`，Dock 用注册表首项兜底：`packages/renderer/src/stores/ui-store.ts:67`、`packages/renderer/src/shell/DockHost.tsx:28`。
- tab 会话本身不持久化，只保存稳定身份的 `tabOrder` 供当前会话重排/切换 vault 时恢复顺序：`packages/shared/src/types/vault.ts:61`、`packages/renderer/src/shell/layout-persistence.ts:32`、`packages/renderer/src/shell/layout-persistence.ts:60`。
- 侧栏和 Dock 的 Resizer 都没有传 `onKeyAdjust`，因此没有 `tabIndex`、`aria-valuemin/max` 或键盘调整逻辑；仅支持拖拽和双击折叠：`packages/renderer/src/shell/Resizer.tsx:48`、`packages/renderer/src/shell/Resizer.tsx:63`、`packages/renderer/src/shell/Resizer.tsx:65`、`packages/renderer/src/shell/Sidebar.tsx:150`、`packages/renderer/src/shell/DockHost.tsx:33`。

## 3. 左侧栏：全部内置与插件面板

面板由 `sidebarPanelRegistry` 驱动。`features/bootstrap.ts` 先导入页面树、标签、回链，再导入图面板；第三方 `views` 在 `PluginHost` 挂载后动态注册：`packages/renderer/src/features/bootstrap.ts:6`、`packages/renderer/src/features/bootstrap.ts:20`、`packages/renderer/src/features/plugins/PluginHost.tsx:104`。

### 3.1 内置面板

| ID | 入口与内部操作 | 可达状态 | 与其他模块的关系 | 键盘与无障碍现状 |
| --- | --- | --- | --- | --- |
| `pages` 页面树 | 侧栏首个页签；支持本地查询、新建块页/Markdown/XLSX/XMind、新建目录、仅看页面/全部文件、显示扩展名、刷新、拖拽移动/导入、右键新建/重命名/删除/定位：`packages/renderer/src/features/sidebar/page-tree/index.tsx:48`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:285`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:308`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:320`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:342` | loading、error、empty、no matches、tag filtered、ready；操作错误另见 4 秒后消失的底部错误条：`packages/renderer/src/features/sidebar/page-tree/index.tsx:85`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:402` | 点击打开文档 tab；外部文件拖入导入；标签面板可把 `tagFilter` 写入页面树：`packages/renderer/src/features/sidebar/tags/index.tsx:94` | 搜索框只有 placeholder；树行是 `div`，没有 `role=treeitem`/`tabIndex`/键盘打开；目录 chevron 为 `tabIndex={-1}`；新建下拉菜单支持方向键/Enter/Esc：`packages/renderer/src/features/sidebar/page-tree/index.tsx:285`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:458`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:488`、`packages/renderer/src/features/sidebar/page-tree/NewNoteMenu.tsx:108` |
| `tags` 标签 | 侧栏页签；展开嵌套标签、点击标签应用过滤：`packages/renderer/src/features/sidebar/tags/index.tsx:19`、`packages/renderer/src/features/sidebar/tags/index.tsx:166`、`packages/renderer/src/features/sidebar/tags/index.tsx:182` | index ready 或 fallback legacy scanning；空态、索引失败、legacy 扫描失败：`packages/renderer/src/features/sidebar/tags/index.tsx:46`、`packages/renderer/src/features/sidebar/tags/index.tsx:112`、`packages/renderer/src/features/sidebar/tags/index.tsx:115` | 点击标签同时调用页面树 `setTagFilter` 与全局 `showTagSearch`，打开 Tag Search 结果覆盖层；再次点击同一标签只清除页面树过滤：`packages/renderer/src/features/sidebar/tags/index.tsx:82`、`packages/renderer/src/features/sidebar/tags/index.tsx:94`、`packages/renderer/src/features/sidebar/tags/index.tsx:95` | 标签与展开按钮为原生 `button`，有文本/`aria-label`；未设置 tree 语义：`packages/renderer/src/features/sidebar/tags/index.tsx:166`、`packages/renderer/src/features/sidebar/tags/index.tsx:182` |
| `backlinks` 反向链接 | 侧栏页签；随当前激活页面加载入链；其它面板图标处显示数量 badge：`packages/renderer/src/features/sidebar/backlinks/index.tsx:14`、`packages/renderer/src/features/sidebar/backlinks/index.tsx:20`、`packages/renderer/src/features/sidebar/backlinks/index.tsx:31` | loading、error、empty、ready；非页面 tab 清空当前反链：`packages/renderer/src/features/sidebar/backlinks/index.tsx:34`、`packages/renderer/src/features/sidebar/backlinks/index.tsx:65` | 点击来源条目经 `openDocumentTab` 打开页面：`packages/renderer/src/features/sidebar/backlinks/index.tsx:68` | 条目的 `button` + 标题/摘要可用键盘聚焦；badge 非交互文本：`packages/renderer/src/features/sidebar/backlinks/index.tsx:93` |
| `graph` 局部图谱 | 侧栏页签；1/2 跳切换；以当前页面为中心，若无页面 tab 则显示空态：`packages/renderer/src/features/graph/LocalGraphPanel.tsx:19`、`packages/renderer/src/features/graph/LocalGraphPanel.tsx:70`、`packages/renderer/src/features/graph/LocalGraphPanel.tsx:100` | graph status idle/stale/loading/error/ready；空中心态：`packages/renderer/src/features/graph/LocalGraphPanel.tsx:39`、`packages/renderer/src/features/graph/LocalGraphPanel.tsx:100` | 点击节点经 `openDocumentTab` 打开页面：`packages/renderer/src/features/graph/LocalGraphPanel.tsx:88` | 自写包装层只有点击处理；节点可视 DOM 是普通 `div`，未见 `role/tabIndex/键盘打开`；React Flow 自身键盘语义未在本票审计：`packages/renderer/src/features/graph/LocalGraphPanel.tsx:80`、`packages/renderer/src/features/graph/GraphPageNode.tsx:9` |
| `plugin-view:*` 插件视图 | `PluginHost` 把 `kind=views` 且 placement 非 `main/settings` 的贡献注册成侧栏页签：`packages/renderer/src/features/plugins/extension-points.ts:162`、`packages/renderer/src/features/plugins/PluginHost.tsx:104` | 插件不存在时渲染空；插件存在时渲染可见 `PluginSandboxFrame`；权限请求可覆盖出全局 permission dialog：`packages/renderer/src/features/plugins/PluginHost.tsx:111` | 只提供侧栏视图 iframe，没有 dock/statusbar 的插件扩展注册；插件另有 command/block 与编辑器右键菜单贡献：`packages/renderer/src/features/plugins/extension-points.ts:9`、`packages/renderer/src/features/plugins/extension-points.ts:11`、`packages/renderer/src/features/plugins/extension-points.ts:12` | 统一使用 `Puzzle` 图标；iframe 有 `title=plugin-<id>` 和 `sandbox="allow-scripts"`，内部可访问性取决于插件：`packages/renderer/src/features/plugins/PluginHost.tsx:110`、`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:229`、`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:233` |

### 3.2 侧栏壳层控制

- 展开态顶部一行包含收起按钮与面板按钮；每个面板按钮只有图标，但有 `title` 与 `aria-label`，并带 `aria-pressed`：`packages/renderer/src/shell/Sidebar.tsx:78`、`packages/renderer/src/shell/Sidebar.tsx:89`、`packages/renderer/src/shell/Sidebar.tsx:97`、`packages/renderer/src/shell/Sidebar.tsx:98`。
- 折叠态顶部为展开按钮，下面是图标按钮列表；折叠态按钮没有 `aria-label`、`aria-pressed`，点击任一图标会调用 `setActiveSidebarPanel` 并自动展开：`packages/renderer/src/shell/Sidebar.tsx:34`、`packages/renderer/src/shell/Sidebar.tsx:51`、`packages/renderer/src/shell/Sidebar.tsx:56`、`packages/renderer/src/stores/ui-store.ts:86`。
- 底部固定提供设置按钮与切换 vault 按钮；切换 vault 实际调用 `vault:close`：`packages/renderer/src/shell/Sidebar.tsx:128`、`packages/renderer/src/shell/Sidebar.tsx:138`。
- 当前面板失效或未设置时回退到注册顺序第一项，但 `activeSidebarPanelId` 本身不回写：`packages/renderer/src/shell/Sidebar.tsx:31`。

## 4. 中央 Tab、Tab Strip 与二进制宿主

### 4.1 Tab 类型

`TabKind` 共 6 种：`welcome | page | xlsx | mindmap | graph | settings`：`packages/renderer/src/stores/tab-store.ts:12`。中央渲染按 kind 分发：`packages/renderer/src/split/SplitView.tsx:30`。

| 类型 | 入口 | 状态/内容 | 跳转与重复关系 |
| --- | --- | --- | --- |
| `welcome` | 仅由 `initialTabs()` 无条件创建：`packages/renderer/src/stores/tab-store.ts:123` | 欢迎页、外部入门文档、命令面板、主题、Dock 开关：`packages/renderer/src/pages/WelcomePage.tsx:43` | 未发现命令或注册表入口重新创建 `welcome` tab；关闭后需重新启动渲染进程才回到初始 tab |
| `page` | 新建 tab 按钮、页面树、搜索、回链、图谱、AI 来源、编辑器内链接等经 `openDocumentTab`/`openPageTab`：`packages/renderer/src/tabs/TabStrip.tsx:284`、`packages/renderer/src/lib/open-document.ts:27`、`packages/renderer/src/stores/tab-store.ts:169` | `native-block` 永久块编辑；`markdown` 使用 `source/split/preview` 三视图且不挂 TipTap；同 `pagePath` 复用已有 tab：`packages/renderer/src/lib/open-document.ts:46`、`packages/renderer/src/lib/open-document.ts:67`、`packages/renderer/src/stores/tab-store.ts:170` | Markdown 的分栏是该 tab 内部布局，不是新的 Editor Group：`packages/renderer/src/split/SplitView.tsx:99` |
| `xlsx` / `mindmap` | 页面树新建菜单、原生 File 菜单、命令面板导入/创建、打开已有文件：`packages/renderer/src/features/sidebar/page-tree/NewNoteMenu.tsx:24`、`packages/main/src/window-menu.ts:31`、`packages/renderer/src/features/commands/builtin.ts:263`、`packages/renderer/src/lib/open-document.ts:40` | 内容在独立 `WebContentsView`；默认并发上限 3，超过时按 `createdAt` 最早“近似 LRU”关闭：`packages/renderer/src/stores/tab-store.ts:185`、`packages/renderer/src/stores/tab-store.ts:194`、`packages/renderer/src/stores/tab-store.ts:197` | 同 kind + path 复用；`maxConcurrentTabs` 来自 vault 设置：`packages/renderer/src/lib/open-document.ts:13` |
| `graph` | 命令面板 `view.graph`：`packages/renderer/src/features/commands/builtin.ts:191` | 全局图谱，可按标签、目录、孤立点筛选；节点点击打开页面：`packages/renderer/src/features/graph/GlobalGraphView.tsx:19`、`packages/renderer/src/features/graph/GlobalGraphView.tsx:71`、`packages/renderer/src/features/graph/GlobalGraphView.tsx:157` | `openWorkspaceTab('graph', ...)` 每次追加新 tab，没有按 kind 去重：`packages/renderer/src/features/commands/builtin.ts:198`、`packages/renderer/src/stores/tab-store.ts:163` |
| `settings` | 侧栏底部按钮、命令面板 `app.settings`/`Mod+,`、AI/语义设置等跨模块跳转：`packages/renderer/src/shell/Sidebar.tsx:128`、`packages/renderer/src/features/commands/builtin.ts:253`、`packages/renderer/src/lib/open-settings.ts:20` | 分区注册表驱动，现有 `general/editor/git/network/shortcuts/about/semantic/ai/plugins/skills/updates`：`packages/renderer/src/features/bootstrap.ts:12`、`packages/renderer/src/features/ai/index.tsx:28`、`packages/renderer/src/features/plugins/index.tsx:5`、`packages/renderer/src/features/skills/index.tsx:6`、`packages/renderer/src/features/settings/update-section.tsx:13` | `openSettings` 会复用已有 settings tab，并把请求分区写入 `useSettingsNav.activeId`；离开再返回时 `page` 记录来源页但不恢复标签：`packages/renderer/src/lib/open-settings.ts:20`、`packages/renderer/src/lib/open-settings.ts:23`、`packages/renderer/src/lib/open-settings.ts:25`、`packages/renderer/src/lib/open-settings.ts:27` |

### 4.2 Tab Strip

- 单行可横向滚动 tab strip，高 `h-9`；使用 `role="tablist"`，每个 tab 使用 `role="tab"` 与 `aria-selected`：`packages/renderer/src/tabs/TabStrip.tsx:170`、`packages/renderer/src/tabs/TabStrip.tsx:180`、`packages/renderer/src/tabs/TabStrip.tsx:198`、`packages/renderer/src/tabs/TabStrip.tsx:199`。
- 所有 tab 都是 `tabIndex={0}`，没有 roving tabindex、Home/End/左右方向键或 `aria-controls`；Enter/Space 仅激活当前 tab：`packages/renderer/src/tabs/TabStrip.tsx:200`、`packages/renderer/src/tabs/TabStrip.tsx:214`。
- 支持拖拽排序、中键关闭、DOM 右键菜单；活动 tab 为 xlsx/mindmap 时切换为 Electron 原生标签菜单，以避开 WebContentsView 遮挡：`packages/renderer/src/tabs/TabStrip.tsx:59`、`packages/renderer/src/tabs/TabStrip.tsx:109`、`packages/renderer/src/tabs/TabStrip.tsx:126`、`packages/renderer/src/tabs/TabStrip.tsx:128`。
- 每个 tab 的关闭按钮是 `hidden ... group-hover:block`，只有鼠标悬停所在 tab 时才进入可见/可 Tab 状态；键盘焦点不会显示该按钮：`packages/renderer/src/tabs/TabStrip.tsx:233`、`packages/renderer/src/tabs/TabStrip.tsx:239`。
- 右键菜单文案给“关闭”标了 `⌘W`，但默认快捷键表没有 `tab.close`：`packages/renderer/src/tabs/TabStrip.tsx:145`、`packages/shared/src/types/settings.ts:148`。
- 新增 `+` 按钮创建一个无 `pagePath` 的 `page` tab：`packages/renderer/src/tabs/TabStrip.tsx:280`、`packages/renderer/src/tabs/TabStrip.tsx:284`。

### 4.3 原生 WebContentsView 与 DOM 层的边界

- xlsx/mindmap 的编辑内容运行在独立 `WebContentsView` 中，渲染层只保留占位；主进程在活动 tab 时把 child view 添加到窗口 `contentView`，其余宿主 detach：`packages/renderer/src/pages/BinaryTabView.tsx:25`、`packages/renderer/src/pages/BinaryTabView.tsx:87`、`packages/main/src/binary/binary-editor-host.ts:80`、`packages/main/src/binary/binary-editor-host.ts:88`、`packages/main/src/binary/binary-editor-host.ts:90`。
- 源码明确说明 `WebContentsView` “悬浮在”占位之上：`packages/renderer/src/pages/BinaryTabView.tsx:28`；tab 右键菜单的源码注释也明确说明活动 tab 为 XLSX/XMind 时改走原生菜单，因为原生 menu 可以覆盖 `WebContentsView` 而不把它移出窗口：`packages/renderer/src/tabs/TabStrip.tsx:126`。
- Command Palette、Search、AI wizard、Translation、Writing Assistant、Guided Tour、Plugin permission dialog 都是主 renderer 的 `fixed` DOM 层（`z-50` 至 `z-[70]`），未见它们与活动 `WebContentsView` 做暂停、摘除或原生覆盖协调：`packages/renderer/src/palette/CommandPalette.tsx:149`、`packages/renderer/src/features/search/index.tsx:59`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:292`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:191`、`packages/renderer/src/tour/GuidedTour.tsx:159`、`packages/renderer/src/features/plugins/PluginHost.tsx:131`。

## 5. 右侧 Dock 机制与面板

Dock 头部由一个下拉框选择面板（面板数大于 1 时）并带收起按钮；约 `min-h-9`，内容区 `p-3`：`packages/renderer/src/shell/DockHost.tsx:42`、`packages/renderer/src/shell/DockHost.tsx:46`、`packages/renderer/src/shell/DockHost.tsx:50`、`packages/renderer/src/shell/DockHost.tsx:69`、`packages/renderer/src/shell/DockHost.tsx:85`。收起后尝试把焦点移到主区的 `open-ai-dock` 按钮：`packages/renderer/src/shell/DockHost.tsx:72`、`packages/renderer/src/split/SplitView.tsx:80`、`packages/renderer/src/split/SplitView.tsx:85`。

| 面板 ID | 入口/触发 | 状态 | 关系与重复入口 |
| --- | --- | --- | --- |
| `ai-chat` AI 对话 | `Mod+J`/命令 `ai.toggleChat`、选区“询问 AI”、Welcome 的 Dock 开关、已打开 Dock 的下拉框：`packages/renderer/src/features/ai/chat/ai-dock-command.ts:18`、`packages/renderer/src/features/ai/chat/ask-ai.ts:19`、`packages/renderer/src/pages/WelcomePage.tsx:92` | 未配置：欢迎空态 + “配置”按钮跳 `settings('ai')`；已配置：完整 ChatDock；对话中可有 streaming、cancelled/failed、工具 running、审批 pending 等状态：`packages/renderer/src/features/ai/AiDockPanel.tsx:34`、`packages/renderer/src/features/ai/AiDockPanel.tsx:53`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:434`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:570` | ChatDock 内部又提供历史会话搜索、权限模式、Skill 选择、导出为文档、更多菜单中的 AI 设置、检索来源跳转等：`packages/renderer/src/features/ai/chat/ChatDock.tsx:170`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:277`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:318`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:430` |
| `git-timeline` Git 时间线 | 仅在 Dock 已可见后通过下拉框选择；未见命令或按钮直接 `setActiveDockPanel('git-timeline')`：`packages/renderer/src/features/git/index.tsx:38`、`packages/renderer/src/shell/DockHost.tsx:53` | 100 条提交时间线、自动提交分组、手工提交、远程地址设置、按文件过滤、恢复版本预览：`packages/renderer/src/features/git/index.tsx:395`、`packages/renderer/src/features/git/index.tsx:418`、`packages/renderer/src/features/git/index.tsx:440`、`packages/renderer/src/features/git/index.tsx:475` | 与状态栏 Git 项、Git Doctor 同属 Git 域；状态栏冲突/健康项直接打开 Doctor，不直接打开此 Dock 面板：`packages/renderer/src/features/git/index.tsx:293`、`packages/renderer/src/features/git/index.tsx:324` |
| `document-properties` 文档属性（只读） | 仅在 Dock 已可见后通过下拉框选择；由当前编辑器写入 `documentPropertiesStore`：`packages/renderer/src/features/frontmatter/registry.tsx:10`、`packages/renderer/src/features/frontmatter/document-properties-store.ts:23` | 无当前文档时显示空态；有文档时展示路径、标题、派生格式、别名、自定义字段、置信度、入/出链、字数/块数、时间、定位按钮：`packages/renderer/src/features/frontmatter/registry.tsx:19`、`packages/renderer/src/features/frontmatter/PropertiesPanel.tsx:62` | 编辑器工具栏另有可编辑的 `DocumentPropertiesPopover`，内部是 `FrontmatterPanel` 表格/YAML 编辑：`packages/renderer/src/editor/EditorView.tsx:1263`、`packages/renderer/src/features/frontmatter/DocumentPropertiesPopover.tsx:87`、`packages/renderer/src/features/frontmatter/FrontmatterPanel.tsx:44`。两处入口不互相跳转或联动打开 |

补充事实：

- Dock 容器始终带 `data-tour="ai-dock"`，即使当前激活的是 Git 或属性面板；Guided Tour 的 `ai-dock` 步只执行 `setDockVisible(true)`，不切换 `activeDockPanelId`：`packages/renderer/src/shell/DockHost.tsx:42`、`packages/renderer/src/tour/GuidedTour.tsx:99`、`packages/renderer/src/tour/GuidedTour.tsx:102`。
- 除 AI 面板外，`setActiveDockPanel('<id>')` 在应用源码中没有其它调用点；唯一通用面板选择入口是 Dock 头部的 `<select>`：`packages/renderer/src/features/ai/chat/ai-dock-command.ts:40`、`packages/renderer/src/features/ai/chat/ask-ai.ts:19`、`packages/renderer/src/shell/DockHost.tsx:53`。
- `view.toggleDock` 与 `ai.toggleChat` 是两个独立命令：前者只翻转 Dock 可见性，后者会选中 `ai-chat` 并处理输入焦点：`packages/renderer/src/features/commands/builtin.ts:210`、`packages/renderer/src/features/commands/builtin.ts:218`、`packages/renderer/src/features/ai/chat/ai-dock-command.ts:18`。

## 6. 状态栏与 Git 全局诊断层

状态栏 `footer` 高 `28px`，按 `align=left/right` 渲染注册表条目：`packages/renderer/src/shell/StatusBar.tsx:8`、`packages/renderer/src/shell/StatusBar.tsx:15`、`packages/renderer/src/shell/StatusBar.tsx:21`。

| 对齐 | 条目 | 状态与交互 |
| --- | --- | --- |
| 左 | `vault` | 非交互，显示知识库图标、名称，title 为根路径：`packages/renderer/src/features/statusbar/index.tsx:19`、`packages/renderer/src/features/statusbar/index.tsx:21` |
| 左 | `index` | idle 时隐藏；scanning 显示已索引/总数；ready 显示页数；error 显示错误，title 附错误文本与 `Link Index · mode`：`packages/renderer/src/features/statusbar/index-status.tsx:10`、`packages/renderer/src/features/statusbar/index-status.tsx:15` |
| 左 | `git` | loading 占位 `Git…`；显示分支、runtime health（可点击诊断）、冲突（可点击诊断）、rebase、变更数、ahead/behind、同步按钮与短暂进度：`packages/renderer/src/features/git/index.tsx:209`、`packages/renderer/src/features/git/index.tsx:293`、`packages/renderer/src/features/git/index.tsx:309`、`packages/renderer/src/features/git/index.tsx:324`、`packages/renderer/src/features/git/index.tsx:356` |
| 右 | `theme` | 一键在 light/dark 间切换，文字是当前 resolved 主题，使用独立 `useThemeStore`：`packages/renderer/src/features/statusbar/index.tsx:31`、`packages/renderer/src/features/statusbar/index.tsx:39` |
| 右 | `version` | 获取 app info 后显示 `v<version>`，title 包含 Electron/platform/arch，非交互：`packages/renderer/src/features/statusbar/index.tsx:48`、`packages/renderer/src/features/statusbar/index.tsx:55` |

- Git 诊断 `DoctorDialog` 固定在左下角（`z-20`、宽 80），有同步健康、事件时间线、修复/提交确认分支：`packages/renderer/src/features/git/index.tsx:686`、`packages/renderer/src/features/git/index.tsx:772`、`packages/renderer/src/features/git/index.tsx:774`。恢复记录通知固定在右下角（`z-50`）：`packages/renderer/src/features/git/index.tsx:364`。
- 状态栏没有统一的通知中心或 toast 通道；错误分别落在状态栏、tab 行内、Git 浮层、插件设置或仅 `console.error`：`packages/renderer/src/tabs/TabStrip.tsx:248`、`packages/renderer/src/features/git/index.tsx:367`、`packages/renderer/src/features/plugins/PluginHost.tsx:42`。

## 7. 全局覆盖层与扩展宿主

### 7.1 Command Palette

- 触发：默认快捷键 `Mod+K` 经 `ShortcutRuntime` 调用 `app.palette`；Welcome 按钮、命令面板自身的 `app.palette` 命令也可打开：`packages/shared/src/types/settings.ts:149`、`packages/renderer/src/features/commands/builtin.ts:287`、`packages/renderer/src/pages/WelcomePage.tsx:74`。另有一个会 toggle 的 `useCommandPaletteHotkey`，但全仓没有挂载调用：`packages/renderer/src/palette/CommandPalette.tsx:13`。
- 内容：聚合 `commandRegistry` 的内置命令、标签命令、AI 命令、插件动态命令/插入块命令，以及 `index:jumpTo` 返回的页面结果（120ms 防抖、limit 8）：`packages/renderer/src/palette/CommandPalette.tsx:83`、`packages/renderer/src/features/search/index.tsx:317`、`packages/renderer/src/features/search/index.tsx:330`、`packages/renderer/src/features/plugins/PluginHost.tsx:63`、`packages/renderer/src/features/plugins/PluginHost.tsx:83`。
- 结果顺序：有查询词时页面跳转在前、命令在后；无查询词时只列命令：`packages/renderer/src/palette/CommandPalette.tsx:104`。执行前先关闭面板，再运行命令；错误仅写 console：`packages/renderer/src/palette/CommandPalette.tsx:123`。
- 状态与键盘：打开后聚焦输入框；支持 Esc、上下方向键、Enter；鼠标悬停改 active index；无 loading 态、无最近使用项：`packages/renderer/src/palette/CommandPalette.tsx:113`、`packages/renderer/src/palette/CommandPalette.tsx:129`、`packages/renderer/src/palette/CommandPalette.tsx:132`、`packages/renderer/src/palette/CommandPalette.tsx:135`、`packages/renderer/src/palette/CommandPalette.tsx:140`。
- 无障碍：外层是普通 `div`，输入框是普通 input，结果是普通 buttons；没有 `role=dialog/combobox/listbox/option`、`aria-activedescendant`、焦点陷阱或关闭后的焦点恢复：`packages/renderer/src/palette/CommandPalette.tsx:148`、`packages/renderer/src/palette/CommandPalette.tsx:161`、`packages/renderer/src/palette/CommandPalette.tsx:183`。
- 职责重叠：`view.graph` 与 `app.palette` 都显示快捷键 `⌘K`，但默认运行时绑定只属于 `app.palette`：`packages/renderer/src/features/commands/builtin.ts:192`、`packages/renderer/src/features/commands/builtin.ts:196`、`packages/renderer/src/features/commands/builtin.ts:288`、`packages/renderer/src/features/commands/builtin.ts:292`、`packages/shared/src/types/settings.ts:149`。

### 7.2 全局搜索与 Tag Search

- 触发：默认 `Mod+Shift+F` 调用 `search.open`，该命令只执行 `setSearchOpen(true)`；标签面板点击标签调用 `showTagSearch(tag, paths)` 进入同一覆盖层的 tag route：`packages/shared/src/types/settings.ts:151`、`packages/renderer/src/features/search/commands.ts:6`、`packages/renderer/src/stores/ui-store.ts:132`。存在一个会 toggle 的 `useSearchHotkey`，但没有挂载：`packages/renderer/src/features/search/index.tsx:16`、`packages/renderer/src/features/search/index.tsx:22`。
- 全量搜索状态：all/关键词/向量/标签四种 mode；输入 120ms 防抖；“all/vector”并行调用 FTS 与 `index:semanticSearch`，语义结果按 path 去重：`packages/renderer/src/features/search/index.tsx:139`、`packages/renderer/src/features/search/index.tsx:149`、`packages/renderer/src/features/search/index.tsx:157`、`packages/renderer/src/features/search/index.tsx:242`。
- 错误处理：词法搜索 catch 为空数组，语义搜索 catch 仅忽略且 finally 移除 pending；界面不区分“无结果”和“检索失败”：`packages/renderer/src/features/search/index.tsx:149`、`packages/renderer/src/features/search/index.tsx:157`、`packages/renderer/src/features/search/index.tsx:180`、`packages/renderer/src/features/search/index.tsx:273`。
- 关系：点击全量结果先关闭 SearchPanel，再经 `openMatch` 打开文档并定位片段；点击标签结果直接 `openDocumentTab` 并关闭：`packages/renderer/src/features/search/index.tsx:51`、`packages/renderer/src/features/search/index.tsx:186`、`packages/renderer/src/features/search/index.tsx:213`。
- 键盘：全量搜索输入框支持 Esc、Enter、上下方向键；tag 结果视图没有输入框或 Esc 处理，只能点击命中项或点击遮罩关闭：`packages/renderer/src/features/search/index.tsx:49`、`packages/renderer/src/features/search/index.tsx:213`、`packages/renderer/src/features/search/index.tsx:219`。
- 无障碍：无 dialog/listbox 语义；mode 按钮有 `aria-pressed`，pending 文本有 `role=status`，选中项只通过 class 表现：`packages/renderer/src/features/search/index.tsx:59`、`packages/renderer/src/features/search/index.tsx:242`、`packages/renderer/src/features/search/index.tsx:263`、`packages/renderer/src/features/search/index.tsx:284`。

### 7.3 AI 配置引导与 AI Dock 空态

- 自动触发：应用每会话只在 vault 首次变为 ready 时评估一次；条件为已有 AI 状态、`needsOnboarding` 为真、`setupPromptDismissed` 为假，随后打开 portal 到 body 的 modal：`packages/renderer/src/features/ai/index.tsx:75`、`packages/renderer/src/features/ai/index.tsx:78`、`packages/renderer/src/features/ai/index.tsx:85`、`packages/renderer/src/features/ai/index.tsx:88`、`packages/renderer/src/features/ai/index.tsx:96`、`packages/renderer/src/features/ai/ai-config.ts:49`。
- Wizard 是 4 步：`provider -> connection -> test -> model`；关闭/跳过/完成都持久化 dismissed 位：`packages/renderer/src/features/ai/AiSetupWizard.tsx:66`、`packages/renderer/src/features/ai/ai-config.ts:88`、`packages/renderer/src/features/ai/ai-config.ts:91`。
- 完成配置后先关闭 wizard，再 `openSettings('ai')` 落到设置页 AI 分区：`packages/renderer/src/features/ai/AiSetupWizard.tsx:250`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:252`。
- 其它入口：命令面板“AI 供应商设置”`ai.settings`；AI Dock 空态“配置”跳 `settings('ai')`；设置 AI 页新增/编辑 profile 调用 `showWizard()`：`packages/renderer/src/features/ai/index.tsx:53`、`packages/renderer/src/features/ai/AiDockPanel.tsx:53`、`packages/renderer/src/features/ai/AiSettingsSection.tsx:242`、`packages/renderer/src/features/ai/AiSettingsSection.tsx:307`。
- 可达状态：未配置时 Dock 空态与设置入口不因用户曾跳过首启 prompt 而消失；`needsOnboarding` 仍为真：`packages/renderer/src/features/ai/ai-config.ts:44`、`packages/renderer/src/features/ai/AiDockPanel.tsx:21`。
- 无障碍：wizard 有 `role=dialog` 与 `aria-modal=true`，但组件内没有 Escape 监听、焦点陷阱、初始焦点或关闭后的焦点恢复：`packages/renderer/src/features/ai/AiSetupWizard.tsx:288`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:289`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:290`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:303`。

### 7.4 翻译层、选区浮层与工作台

翻译有三个互不写回正文的只读/临时模式：选区结果、全文临时视图、独立输入工作台；定义见 `packages/renderer/src/features/ai/translation/actions.ts:9`、`packages/renderer/src/features/ai/translation/actions.ts:10`、`packages/renderer/src/features/ai/translation/actions.ts:11`。

| 模式 | 触发 | 状态与关系 | 键盘/无障碍 |
| --- | --- | --- | --- |
| 选区翻译 | 编辑器选区 AI 下拉中的 `translate:selection`（块编辑与源码模式共用）：`packages/renderer/src/features/ai/writing/kernel-options.ts:28`、`packages/renderer/src/editor/EditorView.tsx:611`、`packages/renderer/src/editor/source/SourceModeView.tsx:692` | `draft/streaming/done/cancelled/error`；fixed 选区旁浮层；可切目标语言、复制、重试/开始、停止、关闭；Markdown preview-only 时隐藏：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:282`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:284` | 无 `dialog` 角色、无焦点管理/Escape；仅关闭按钮 `aria-label`：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:58`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:282` |
| 全文翻译 | 块/源码编辑器工具栏 `translate:document`：`packages/renderer/src/editor/toolbar/entries.tsx:237`、`packages/renderer/src/editor/EditorView.tsx:1190`、`packages/renderer/src/editor/source/SourceModeView.tsx:1073` | 全屏遮罩 + 860px 临时只读 view；同样可重试/停止/复制/关闭；preview-only 时隐藏：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:300`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:302` | `role=dialog` 但未写 `aria-modal`；无 Escape/焦点陷阱/恢复：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:308` |
| 翻译工作台 | 命令面板 `ai.translation.workbench`；选区 AI 下拉 `translate:workbench` 会带入选区文本：`packages/renderer/src/features/ai/index.tsx:45`、`packages/renderer/src/editor/EditorView.tsx:618`、`packages/renderer/src/editor/source/SourceModeView.tsx:699` | 全局、与编辑器解耦的输入/输出双栏；自动聚焦 textarea；支持目标语言、字符上限、`Mod/Ctrl+Enter` 提交、停止、复制；vault 变化时关闭：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:180`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:221`、`packages/renderer/src/App.tsx:47` | `role=dialog`/`aria-modal=true`，自动聚焦输入框；无 Escape、焦点陷阱或遮罩关闭：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:195`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:196`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:188` |

### 7.5 写作助手与选区 AI 菜单

- 6 个写作动作：改写、润色、缩写（replace）与扩写、查漏补缺、补充论据（append）；每项有 `Mod+Alt+<key>` 提示：`packages/renderer/src/features/ai/writing/actions.ts:25`、`packages/renderer/src/features/ai/writing/actions.ts:31`、`packages/renderer/src/features/ai/writing/actions.ts:51`、`packages/renderer/src/features/ai/writing/actions.ts:66`。
- 入口：选区浮动工具栏 AI 下拉、选区/整块右键 AI 子菜单、斜杠菜单中的 6 个动作；块编辑与源码模式共用动作集：`packages/renderer/src/features/ai/writing/kernel-options.ts:14`、`packages/renderer/src/features/ai/writing/kernel-options.ts:47`、`packages/renderer/src/features/ai/writing/kernel-options.ts:64`、`packages/renderer/src/editor/EditorView.tsx:603`、`packages/renderer/src/editor/source/SourceModeView.tsx:682`。选区快捷键由 bubble 内核分发：`packages/kernel/src/extensions/selection-bubble-roving.ts:85`、`packages/kernel/src/extensions/selection-bubble.ts:163`。
- 同一 AI 下拉还包含“询问 AI”“翻译选区”“翻译工作台”：`packages/renderer/src/features/ai/writing/kernel-options.ts:28`、`packages/renderer/src/features/ai/writing/kernel-options.ts:32`、`packages/renderer/src/features/ai/writing/kernel-options.ts:36`、`packages/renderer/src/features/ai/writing/kernel-options.ts:40`。选择“询问 AI”会把选区写入 chat queue 并打开 `ai-chat`：`packages/renderer/src/features/ai/chat/ask-ai.ts:12`、`packages/renderer/src/features/ai/chat/ask-ai.ts:19`。
- `/ai` 生成入口通过浏览器原生 `window.prompt` 获取指令；其余 slash 动作直接进入写作 controller：`packages/renderer/src/features/ai/writing/kernel-options.ts:64`、`packages/renderer/src/features/ai/writing/kernel-options.ts:80`。
- 结果浮层 `WritingAssistantLayer` 固定在选区坐标，展示流式 diff；状态包含 streaming、cancelled、error、truncated、hasContent；可停止、拒绝、接受：`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:16`、`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:43`、`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:141`、`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:148`、`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:157`。仅在非 preview-only 时挂载：`packages/renderer/src/shell/WorkspaceView.tsx:83`。
- 无障碍：浮层没有 `role=dialog/status`、没有 Escape 监听或焦点转移；关闭按钮是一个可用按钮但会 reject 当前会话：`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:43`、`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:81`、`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:84`。

### 7.6 Guided Tour

- 自动触发：vault layout 合并后若 `guideCompleted` 为假则打开 tour；完成或跳过后写 `guideCompleted=true` 并随 layout 持久化：`packages/renderer/src/shell/layout-persistence.ts:34`、`packages/renderer/src/shell/layout-persistence.ts:35`、`packages/renderer/src/stores/ui-store.ts:120`、`packages/renderer/src/stores/ui-store.ts:123`。
- 手动入口：设置 General 的“重播引导”按钮调用 `setTourOpen(true)`：`packages/renderer/src/features/settings/index.tsx:325`、`packages/renderer/src/features/settings/index.tsx:326`。Welcome 按钮不进入此 tour：`packages/renderer/src/pages/WelcomePage.tsx:62`。
- 5 步目标：`page-tree`、`editor`、`ai-dock`、`git-timeline`、`settings`：`packages/renderer/src/tour/tour-steps.ts:26`、`packages/renderer/src/tour/tour-steps.ts:28`、`packages/renderer/src/tour/tour-steps.ts:34`、`packages/renderer/src/tour/tour-steps.ts:40`、`packages/renderer/src/tour/tour-steps.ts:49`、`packages/renderer/src/tour/tour-steps.ts:55`。
- 目标缺失时每 500ms 重测并退化为居中卡片；进入 `ai-dock` 步时若 Dock 隐藏会临时打开，离开时仅在用户未手动改变的情况下恢复：`packages/renderer/src/tour/GuidedTour.tsx:71`、`packages/renderer/src/tour/GuidedTour.tsx:99`、`packages/renderer/src/tour/GuidedTour.tsx:102`、`packages/renderer/src/tour/GuidedTour.tsx:108`。
- `git-timeline` 选择器同时存在于状态栏 Git 项和 Dock 的 GitTimeline 节点；`querySelector` 命中哪个取决于 Dock 当前是否显示及选中面板：`packages/renderer/src/features/git/index.tsx:212`、`packages/renderer/src/features/git/index.tsx:293`、`packages/renderer/src/tour/GuidedTour.tsx:38`。
- 键盘与无障碍：`role=dialog`、`aria-modal=true`；全局 keydown 支持 Esc 跳过、右/Enter 下一步、左上一步；遮罩点击也结束 tour；但未把焦点移入卡片或限制焦点：`packages/renderer/src/tour/GuidedTour.tsx:115`、`packages/renderer/src/tour/GuidedTour.tsx:118`、`packages/renderer/src/tour/GuidedTour.tsx:156`、`packages/renderer/src/tour/GuidedTour.tsx:157`、`packages/renderer/src/tour/GuidedTour.tsx:164`。

### 7.7 PluginHost、沙箱帧与权限弹窗

- `PluginHost` 在工作区挂载时拉取 `plugins:list`、`plugins:listCommands`、`plugins:listContributions`，并监听 `plugins:changed` 刷新；初始化失败只 `console.error`：`packages/renderer/src/features/plugins/PluginHost.tsx:21`、`packages/renderer/src/features/plugins/PluginHost.tsx:29`、`packages/renderer/src/features/plugins/PluginHost.tsx:40`、`packages/renderer/src/features/plugins/PluginHost.tsx:42`。
- 四类贡献：commands -> 命令面板 + slash；menus -> 编辑器右键 AI/插件子菜单；views -> 侧栏 iframe；blockTypes -> 命令面板插入块 + 编辑器 node/slash：`packages/renderer/src/features/plugins/extension-points.ts:9`、`packages/renderer/src/features/plugins/extension-points.ts:10`、`packages/renderer/src/features/plugins/extension-points.ts:11`、`packages/renderer/src/features/plugins/extension-points.ts:12`。
- 非内置 active 插件无论是否被用户选中面板，都在隐藏 host 中挂一个沙箱帧用于命令生命周期；视图面板再挂可见 iframe：`packages/renderer/src/features/plugins/PluginHost.tsx:119`、`packages/renderer/src/features/plugins/PluginHost.tsx:124`、`packages/renderer/src/features/plugins/PluginHost.tsx:111`。
- 沙箱帧 `sandbox="allow-scripts"`，通过一次性 `sessionId + token`、MessageChannel、心跳/watchdog、RPC 和 permission retry 交互；崩溃上报主进程：`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:40`、`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:85`、`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:144`、`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:166`、`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:233`。
- 权限请求由 `PluginHost` 渲染 `fixed inset-0 z-[70]` 遮罩，按钮为拒绝、允许、总是允许：`packages/renderer/src/features/plugins/PluginHost.tsx:131`、`packages/renderer/src/features/plugins/PluginHost.tsx:148`、`packages/renderer/src/features/plugins/PluginHost.tsx:159`、`packages/renderer/src/features/plugins/PluginHost.tsx:167`。该弹窗没有 `role=dialog`、`aria-modal`、Escape、焦点陷阱或初始焦点处理：`packages/renderer/src/features/plugins/PluginHost.tsx:131`、`packages/renderer/src/features/plugins/PluginHost.tsx:132`。
- 插件安装、开关、权限撤销、审计日志在 Settings -> Plugins 页面，而非全局浮层：`packages/renderer/src/features/plugins/index.tsx:5`、`packages/renderer/src/features/plugins/PluginsSettingsPage.tsx:69`。

### 7.8 启动加载、错误提示与弹窗风格

- 启动加载只有居中文本；启动异常转 onboarding；没有 React ErrorBoundary、`componentDidCatch`、`did-fail-load`、`render-process-gone` 或 `unresponsive` 处理（对 `packages/renderer/src` 与 `packages/main/src` 全量检索为空）：`packages/renderer/src/main.tsx:8`、`packages/renderer/src/App.tsx:38`、`packages/renderer/src/App.tsx:64`。
- 离散错误反馈位置包括：onboarding 内联错误、页面树 4 秒错误条、tab strip 二进制关闭错误/docx notice、ChatDock 错误/未完成状态、Settings 搜索错误、Git Doctor/恢复通知、插件设置错误；没有统一 toast/live-region 基础设施：`packages/renderer/src/onboarding/OnboardingWizard.tsx:173`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:85`、`packages/renderer/src/tabs/TabStrip.tsx:248`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:476`、`packages/renderer/src/pages/SettingsPage.tsx:142`、`packages/renderer/src/features/git/index.tsx:367`、`packages/renderer/src/features/plugins/PluginsSettingsPage.tsx:100`。
- 原生系统级确认/错误弹窗包括：退出前二进制/退出冲刷失败对话框，以及 `/ai` 斜杠生成的原生 `window.prompt`：`packages/main/src/index.ts:567`、`packages/renderer/src/features/ai/writing/kernel-options.ts:80`。

## 8. 键盘与无障碍现状汇总

### 8.1 实际全局快捷键

`useShortcutRuntime` 把 `DEFAULT_SHORTCUTS` 与用户覆盖绑定到 `window`，也允许注册表新增命令动态加入：`packages/renderer/src/shortcuts/use-shortcut-runtime.ts:13`、`packages/renderer/src/shortcuts/use-shortcut-runtime.ts:18`、`packages/renderer/src/shortcuts/use-shortcut-runtime.ts:24`。默认绑定为 `Mod+K`、`Mod+J`、`Mod+Shift+F`、`Mod+S`、`Mod+E`、`Mod+Shift+E`、`Mod+T`、`Ctrl+Tab`、`Ctrl+Shift+Tab`、`Mod+,`、`Mod+Alt+T`、`Mod+Shift+[`、`Mod+Shift+]`、`Mod+P`：`packages/shared/src/types/settings.ts:148`。

- `ShortcutRuntime.handleKey` 调用 `isEditableTarget` 后没有任何分支或 return，因此代码注释所说“输入框内仅全局命令”并未实现；已注册快捷键在 input/textarea/contenteditable 中仍会触发，除非更内层先 `preventDefault`：`packages/renderer/src/shortcuts/shortcut-runtime.ts:107`、`packages/renderer/src/shortcuts/shortcut-runtime.ts:109`、`packages/renderer/src/shortcuts/shortcut-runtime.ts:114`。
- command 定义中的 `shortcut` 是显示元数据，与 `DEFAULT_SHORTCUTS` 是两套数据；例如 `view.graph` 显示 `⌘K`，实际未绑定；`tab.close` 无 `shortcut`，但 tab 菜单显示 `⌘W`：`packages/renderer/src/features/commands/builtin.ts:196`、`packages/renderer/src/features/commands/builtin.ts:292`、`packages/renderer/src/tabs/TabStrip.tsx:145`。
- 面板/搜索真正会 toggle 的 `useCommandPaletteHotkey` 与 `useSearchHotkey` 都未挂载；实际命令仅 `setOpen(true)` / `setSearchOpen(true)`：`packages/renderer/src/palette/CommandPalette.tsx:13`、`packages/renderer/src/features/search/index.tsx:16`、`packages/renderer/src/features/commands/builtin.ts:296`、`packages/renderer/src/features/search/commands.ts:12`。

### 8.2 覆盖层键盘/焦点矩阵

| 层 | Esc | 焦点进入/陷阱/恢复 | 语义 | 其它 |
| --- | --- | --- | --- | --- |
| Command Palette | 有 | 打开聚焦输入框；无陷阱/恢复 | 无 dialog/listbox | 方向键/Enter 有：`packages/renderer/src/palette/CommandPalette.tsx:129`、`packages/renderer/src/palette/CommandPalette.tsx:132` |
| 全量 Search | 有 | 打开聚焦输入框；无陷阱/恢复 | 无 dialog/listbox | `aria-pressed`、pending status：`packages/renderer/src/features/search/index.tsx:213`、`packages/renderer/src/features/search/index.tsx:242` |
| Tag Search | 无 | 无自动焦点 | 无 dialog/listbox | 仅点击遮罩/命中：`packages/renderer/src/features/search/index.tsx:59` |
| AI Setup Wizard | 无 | 无自动焦点/陷阱/恢复 | dialog + aria-modal | 焦点需 Tab 进入：`packages/renderer/src/features/ai/AiSetupWizard.tsx:288` |
| Translation Workbench | 无 | textarea 自动聚焦；无陷阱/恢复 | dialog + aria-modal | `Mod/Ctrl+Enter` 提交：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:195`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:221` |
| Translation Document | 无 | 无焦点管理 | dialog，无 aria-modal | `packages/renderer/src/features/ai/translation/TranslationLayer.tsx:308` |
| Writing Assistant | 无 | 无自动焦点/陷阱 | 无 role | 按钮可 Tab，但浮层不抢焦点：`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:43` |
| Guided Tour | 有（跳过） | 无自动焦点/陷阱 | dialog + aria-modal | 右/Enter、左：`packages/renderer/src/tour/GuidedTour.tsx:115`、`packages/renderer/src/tour/GuidedTour.tsx:118` |
| Plugin Permission | 无 | 无自动焦点/陷阱 | 无 role | 只能点按钮：`packages/renderer/src/features/plugins/PluginHost.tsx:131` |
| Git Doctor | 同组件未发现 Esc | 无焦点管理 | dialog，无 aria-modal | 固定在左下角：`packages/renderer/src/features/git/index.tsx:772` |
| DockPopover | 有，并回焦 trigger | 打开聚焦首项；无全域陷阱 | popover 为普通 div | 上下键循环条目：`packages/renderer/src/features/ai/chat/DockPopover.tsx:101`、`packages/renderer/src/features/ai/chat/DockPopover.tsx:116` |

层级并未由统一 overlay manager 排序，而是分散为 Git Doctor `z-20`、DockPopover `z-40`、多种 modal/search/palette `z-50`、Tour `z-60`、Plugin Permission `z-70`：`packages/renderer/src/features/git/index.tsx:774`、`packages/renderer/src/features/ai/chat/DockPopover.tsx:11`、`packages/renderer/src/palette/CommandPalette.tsx:149`、`packages/renderer/src/tour/GuidedTour.tsx:159`、`packages/renderer/src/features/plugins/PluginHost.tsx:131`。

## 9. 当前视觉基础

### 9.1 `globals.css` 令牌

- 主题以 Tailwind v4 `@custom-variant dark (&:is(.dark *))` 切暗色，`:root` / `.dark` 定义中性 oklch 的 shadcn 令牌，主色本身就是中性灰阶而不是品牌靛蓝：`packages/renderer/src/globals.css:3`、`packages/renderer/src/globals.css:6`、`packages/renderer/src/globals.css:13`、`packages/renderer/src/globals.css:32`、`packages/renderer/src/globals.css:39`。

| 令牌组 | Light `:root` | Dark `.dark` |
| --- | --- | --- |
| background / foreground | `oklch(1 0 0)` / `oklch(0.145 0 0)` | `oklch(0.145 0 0)` / `oklch(0.985 0 0)`：`packages/renderer/src/globals.css:7`、`packages/renderer/src/globals.css:33` |
| card / popover | 均为 `oklch(1 0 0)` | 均为 `oklch(0.205 0 0)`：`packages/renderer/src/globals.css:9`、`packages/renderer/src/globals.css:11`、`packages/renderer/src/globals.css:35`、`packages/renderer/src/globals.css:37` |
| primary / primary-foreground | `0.205 0 0` / `0.985 0 0` | `0.922 0 0` / `0.205 0 0`：`packages/renderer/src/globals.css:13`、`packages/renderer/src/globals.css:39` |
| secondary / muted / accent | `0.97 0 0` | `0.269 0 0`：`packages/renderer/src/globals.css:15`、`packages/renderer/src/globals.css:17`、`packages/renderer/src/globals.css:19`、`packages/renderer/src/globals.css:41` |
| muted-foreground | `0.556 0 0` | `0.708 0 0`：`packages/renderer/src/globals.css:18`、`packages/renderer/src/globals.css:44` |
| destructive | `oklch(0.577 0.245 27.325)` | `oklch(0.704 0.191 22.216)`：`packages/renderer/src/globals.css:21`、`packages/renderer/src/globals.css:47` |
| border / input / ring | `0.922 0 0` / `0.922 0 0` / `0.708 0 0` | 白色 10% / 白色 15% / `0.556 0 0`：`packages/renderer/src/globals.css:23`、`packages/renderer/src/globals.css:24`、`packages/renderer/src/globals.css:25`、`packages/renderer/src/globals.css:49`、`packages/renderer/src/globals.css:50`、`packages/renderer/src/globals.css:51` |
| sidebar | `0.985` / `0.145` / `0.922` / `0.95` | `0.185` / `0.985` / 白色 10% / `0.25`：`packages/renderer/src/globals.css:26`、`packages/renderer/src/globals.css:52` |

- 编辑器桥接令牌：正文默认 `--editor-font-family: var(--font-sans)`、`16px`、行高 `1.75`、内容宽 `46rem`；选区与链接另有 light/dark 值：`packages/renderer/src/globals.css:60`、`packages/renderer/src/globals.css:61`、`packages/renderer/src/globals.css:62`、`packages/renderer/src/globals.css:63`、`packages/renderer/src/globals.css:66`、`packages/renderer/src/globals.css:71`。
- ProseMirror 内容在宿主列内消费这些令牌；外层编辑容器为 `max-w-[var(--editor-content-width)] px-10 py-10`：`packages/renderer/src/globals.css:157`、`packages/renderer/src/editor/EditorView.tsx:1289`。Markdown 预览默认同宽，preview-only 时可改为占满可用宽：`packages/renderer/src/editor/source/LivePreview.tsx:197`。

### 9.2 字体、密度与控件尺度

- 系统无衬线栈为 `system-ui, -apple-system, 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`；等宽栈为系统 mono：`packages/renderer/src/globals.css:99`、`packages/renderer/src/globals.css:102`。未在 renderer 引入品牌 Manrope 作为应用 UI 字体。
- 默认全局设置为 UI 字体 `14px`、编辑器字体 `16px`，UI 字体默认系统无衬线，编辑器字体默认 mono：`packages/shared/src/types/settings.ts:178`、`packages/shared/src/types/settings.ts:180`、`packages/shared/src/types/settings.ts:182`。
- 壳层关键高度：tab strip `36px`、状态栏 `28px`、侧栏/Dock 头部 `min-h-9`（36px）；侧栏内容 padding `2.5`、Dock 内容 padding `3`、编辑器页边距 `px-10 py-10`：`packages/renderer/src/tabs/TabStrip.tsx:180`、`packages/renderer/src/shell/StatusBar.tsx:15`、`packages/renderer/src/shell/Sidebar.tsx:78`、`packages/renderer/src/shell/DockHost.tsx:46`、`packages/renderer/src/shell/Sidebar.tsx:116`、`packages/renderer/src/shell/DockHost.tsx:85`、`packages/renderer/src/editor/EditorView.tsx:1289`。
- 文本尺度混用 Tailwind 相对类与硬编码 px。对 `packages/renderer/src/**/*.tsx` 静态统计到 `text-[Npx]` 共 158 处，其中 9px 4、10px 65、11px 75、12px 5、13px 9；因此把根元素 `fontSize` 设为 UI 字号时，这些硬编码 px 文本不随其缩放：`packages/renderer/src/hooks/use-settings-effects.ts:81`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:471`、`packages/renderer/src/shell/DockHost.tsx:46`、`packages/renderer/src/features/ai/chat/ChatDock.tsx:99`。
- 大型 modal 面板普遍使用 `rounded-xl` + `shadow-2xl`（Palette、Search、AI wizard、Translation workbench、Plugin permission），而主工作区独立视图与 Dock/Sidebar 使用扁平边框布局；这是源码中的并存尺度，不是统一组件层：`packages/renderer/src/palette/CommandPalette.tsx:155`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:294`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:198`、`packages/renderer/src/features/plugins/PluginHost.tsx:134`。

### 9.3 明暗主题与字体设置的实际连接

- ThemeProvider 只订阅 `useThemeStore`，通过 `root.classList.toggle('dark', resolved === 'dark')` 切换 CSS 主题；该 store 以 localStorage `nexnote:theme-preference` 为初始与写入源：`packages/renderer/src/theme/ThemeProvider.tsx:9`、`packages/renderer/src/theme/ThemeProvider.tsx:14`、`packages/renderer/src/theme/theme-store.ts:6`、`packages/renderer/src/theme/theme-store.ts:40`。
- 设置页写入的是 `global.appearance.theme`；`useSettingsBootstrap` 只设置 `root.dataset.theme` 与 `colorScheme`，没有写 `.dark` 类，也没有回写 `useThemeStore`：`packages/renderer/src/features/settings/index.tsx:198`、`packages/renderer/src/hooks/use-settings-effects.ts:73`、`packages/renderer/src/hooks/use-settings-effects.ts:77`。状态栏、Welcome 和命令面板则直接写 `useThemeStore`，不回写 `global.appearance.theme`：`packages/renderer/src/features/statusbar/index.tsx:39`、`packages/renderer/src/pages/WelcomePage.tsx:84`、`packages/renderer/src/features/commands/builtin.ts:232`。两边只在启动时通过一次性 localStorage -> global 迁移发生接触：`packages/renderer/src/hooks/use-settings-effects.ts:26`、`packages/renderer/src/hooks/use-settings-effects.ts:36`。
- `uiFontFamily` 被写入 `--font-ui`，但整个 renderer 只有写入点，没有消费点；body 仍用 `--font-sans`：`packages/renderer/src/hooks/use-settings-effects.ts:84`、`packages/renderer/src/globals.css:120`。
- `editorFontFamily` 被写入 `--font-mono`，没有写入 `--editor-font-family`；因此设置页“编辑器字体”实际改变 mono 变量，而正文/预览继续使用初始的 `--editor-font-family: var(--font-sans)`：`packages/renderer/src/hooks/use-settings-effects.ts:85`、`packages/renderer/src/globals.css:60`、`packages/renderer/src/globals.css:162`、`packages/renderer/src/globals.css:1306`。

### 9.4 品牌资产使用点

- 品牌规范定义 Indigo `#24235E`、Cream `#FFF8EA`、Coral `#F4774F`，并要求欢迎页使用 `BrandMark`：`docs/brand/README.md:9`、`docs/brand/README.md:11`、`docs/brand/README.md:55`。
- `BrandMark` 是内联 SVG，固定使用上述三色，并 `aria-hidden=true`：`packages/renderer/src/components/BrandMark.tsx:2`、`packages/renderer/src/components/BrandMark.tsx:11`。应用内唯一显式使用点是 WelcomePage：`packages/renderer/src/pages/WelcomePage.tsx:43`。
- Onboarding 使用 token 化的字母 `N` 方块，不使用 `BrandMark`：`packages/renderer/src/onboarding/OnboardingWizard.tsx:151`。打包图标/Tray 图标来自 `build/icon.ico`，不依赖内联 `BrandMark`：`electron-builder.yml:101`、`packages/main/src/window.ts:181`。

## 10. 界面单元、入口、状态、关系总表

| 界面单元 | 入口/触发 | 可达状态 | 主要关系 | 键盘/无障碍摘要 |
| --- | --- | --- | --- | --- |
| 启动加载 | 应用挂载 | loading；IPC 失败被吞并进入 onboarding | 决定进入 Onboarding 或 WorkspaceView：`packages/renderer/src/App.tsx:31` | 仅文本，无 retry/进度：`packages/renderer/src/App.tsx:64` |
| Onboarding | 无当前 vault 或启动失败 | choose/create/clone；inspect/busy/error；recent<=5：`packages/renderer/src/onboarding/OnboardingWizard.tsx:223` | 成功经 `vault:changed` 切 Workspace：`packages/renderer/src/App.tsx:47` | 原生 buttons/inputs；无 `BrandMark`：`packages/renderer/src/onboarding/OnboardingWizard.tsx:151` |
| 原生标题栏/菜单 | OS frame；Windows File 图标；系统菜单/快捷键 | File/Edit/View/Window；菜单 accelerator 常驻：`packages/main/src/window-menu.ts:16` | File 动作发 `menu:action` 到工作区：`packages/main/src/window.ts:257` | 系统原生菜单键盘可达；Windows 隐藏常驻栏：`packages/main/src/window.ts:112` |
| 托盘与关闭 | Windows 托盘/关闭按钮/显式退出 | 隐藏、聚焦、退出；退出冲刷失败保留窗：`packages/main/src/index.ts:551`、`packages/main/src/index.ts:567` | 显式退出走 `VaultSession.prepareExit`：`packages/main/src/index.ts:554` | 托盘菜单原生；仅 Windows 创建：`packages/main/src/window.ts:178` |
| Workspace 三栏 | vault ready | 左栏折叠展开、主区、右 Dock 显隐、底部状态栏：`packages/renderer/src/shell/WorkspaceView.tsx:69` | 布局按 vault 持久化：`packages/renderer/src/shell/layout-persistence.ts:48` | 分隔线仅鼠标拖拽/双击：`packages/renderer/src/shell/Resizer.tsx:63` |
| 左侧栏壳层 | 面板图标、折叠/展开、设置、切换 vault | 展开 / 44px 折叠：`packages/renderer/src/shell/Sidebar.tsx:39` | 面板可切设置 tab；切换 vault 调 `vault:close`：`packages/renderer/src/shell/Sidebar.tsx:129`、`packages/renderer/src/shell/Sidebar.tsx:138` | 展开态 aria-pressed；折叠态无 aria-label/pressed：`packages/renderer/src/shell/Sidebar.tsx:56` |
| Sidebar Pages | 首个面板；新建/过滤/搜索/拖拽/右键 | loading/error/empty/no-match/ready/tag-filter：`packages/renderer/src/features/sidebar/page-tree/index.tsx:382` | 打开 page/binary tab；拖入导入；共用 tagFilter：`packages/renderer/src/features/sidebar/tags/index.tsx:94` | 树行/chevron 键盘不可达：`packages/renderer/src/features/sidebar/page-tree/index.tsx:458`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:488` |
| Sidebar Tags | 标签页签；点击/展开标签 | index/legacy/error/empty：`packages/renderer/src/features/sidebar/tags/index.tsx:46` | 写 page tree filter 并打开 Tag Search 覆盖层：`packages/renderer/src/features/sidebar/tags/index.tsx:95` | 原生 buttons；无 tree 语义：`packages/renderer/src/features/sidebar/tags/index.tsx:182` |
| Sidebar Backlinks | 被链页签 + badge | loading/error/empty/ready：`packages/renderer/src/features/sidebar/backlinks/index.tsx:34` | 点击打开来源页：`packages/renderer/src/features/sidebar/backlinks/index.tsx:68` | 条目为 button：`packages/renderer/src/features/sidebar/backlinks/index.tsx:93` |
| Sidebar Local Graph | 页签 + 1/2 跳 | ready/no center：`packages/renderer/src/features/graph/LocalGraphPanel.tsx:100` | 点击节点打开页：`packages/renderer/src/features/graph/LocalGraphPanel.tsx:88` | 包装层无角色/键盘打开：`packages/renderer/src/features/graph/GraphPageNode.tsx:9` |
| Plugin Sidebar View | 插件 `views` 贡献动态注册 | 可见 iframe / 无插件空 / permission prompt：`packages/renderer/src/features/plugins/PluginHost.tsx:104` | 复用 PluginSandboxFrame 与权限流：`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:85` | 统一 Puzzle 图标；iframe 有 title/sandbox：`packages/renderer/src/features/plugins/PluginHost.tsx:110` |
| Tab Strip | 单个 tab 栈；新增/切换/拖拽/右键/中键 | 任意 tab 类型；xlsx/mindmap native context menu：`packages/renderer/src/tabs/TabStrip.tsx:126` | tab store；二进制宿主：`packages/renderer/src/split/SplitView.tsx:107` | 全 tabIndex=0、无方向键、关闭按钮 hover-only：`packages/renderer/src/tabs/TabStrip.tsx:200`、`packages/renderer/src/tabs/TabStrip.tsx:239` |
| Welcome Tab | 初始 tab；Welcome 按钮 | 欢迎内容；外部 docs/palette/theme/dock：`packages/renderer/src/pages/WelcomePage.tsx:43` | 无重新打开命令；`welcome-start-tour` 开 docs：`packages/renderer/src/pages/WelcomePage.tsx:64` | 原生 buttons；BrandMark `aria-hidden`：`packages/renderer/src/components/BrandMark.tsx:5` |
| Page Tab | 树/搜索/回链/图谱/链接/AI 来源 | native-block；markdown source/split/preview：`packages/renderer/src/lib/open-document.ts:46` | 同 path 复用 tab；内部 source split 非多编辑器组：`packages/renderer/src/stores/tab-store.ts:170` | 编辑器内标准内容与工具栏；本票不展开块编辑器内部 |
| Binary Tab | 新建/导入/打开 xlsx、xmind | 独立 WebContentsView；并发上限+近似 LRU：`packages/renderer/src/stores/tab-store.ts:185` | DOM tab + 主进程 child view：`packages/main/src/binary/binary-editor-host.ts:88` | 与外层 DOM overlay 存在层级风险：`packages/renderer/src/tabs/TabStrip.tsx:126` |
| Global Graph Tab | `view.graph` 命令 | 加载/筛选/空/error：`packages/renderer/src/features/graph/GlobalGraphView.tsx:19` | 节点跳 page；每次命令新建 tab：`packages/renderer/src/features/commands/builtin.ts:198` | React Flow 控件 + 过滤 selects/checkbox：`packages/renderer/src/features/graph/GlobalGraphView.tsx:71` |
| Settings Tab | 侧栏/命令/`Mod+,`/跨模块跳转 | 11 个注册分区；内部搜索：`packages/renderer/src/pages/SettingsPage.tsx:71` | 单例复用 tab；写全局/vault 设置：`packages/renderer/src/lib/open-settings.ts:27` | 原生 inputs/buttons；nav 无 aria-current：`packages/renderer/src/pages/SettingsPage.tsx:150` |
| Right Dock 壳层 | `toggleDock`；AI 命令；Tour | 隐藏/可见；activeDockPanelId 不持久化：`packages/renderer/src/stores/ui-store.ts:67` | 选择 AI/Git/Properties；`data-tour=ai-dock` 固定：`packages/renderer/src/shell/DockHost.tsx:42` | 下拉框 + min-h header；resizer 非键盘可调：`packages/renderer/src/shell/DockHost.tsx:33` |
| AI Dock | `Mod+J`、Ask AI、Dock 下拉、Tour | 空态/configure、ChatDock/ready、streaming/approval/error：`packages/renderer/src/features/ai/AiDockPanel.tsx:37` | 空态/更多菜单跳 Settings AI；历史/来源跳文档：`packages/renderer/src/features/ai/AiDockPanel.tsx:53` | 工具栏/下拉/Popover；approval 为 alertdialog：`packages/renderer/src/features/ai/chat/ChatDock.tsx:570` |
| Git Timeline Dock | 仅 Dock 下拉选择 | timeline/loading/error/restore preview：`packages/renderer/src/features/git/index.tsx:395` | 手工 commit、remote、restore；与 statusbar/Git Doctor 不直连：`packages/renderer/src/features/git/index.tsx:324` | 表单/按钮为主；无独立入口语义：`packages/renderer/src/features/git/index.tsx:475` |
| Document Properties Dock | 仅 Dock 下拉选择 | 空态或当前文档只读元数据/统计：`packages/renderer/src/features/frontmatter/registry.tsx:19` | 与编辑器 toolbar 可编辑 popover 重复但不互跳：`packages/renderer/src/editor/EditorView.tsx:1263` | 只读文本 + 定位按钮：`packages/renderer/src/features/frontmatter/PropertiesPanel.tsx:62` |
| Status Bar | Workspace 底部 | vault/index/git；theme/version：`packages/renderer/src/shell/StatusBar.tsx:8` | Git Doctor/recovery fixed 浮层；主题只写 ThemeStore：`packages/renderer/src/features/git/index.tsx:376` | 混合 button/span；icon-only sync 仅 title：`packages/renderer/src/features/git/index.tsx:356` |
| Command Palette | `Mod+K`、Welcome、自命令 | 打开/关闭；有/无结果；页面 jump 无 loading：`packages/renderer/src/palette/CommandPalette.tsx:65` | 命令注册表 + `index:jumpTo` + 插件；执行关闭：`packages/renderer/src/palette/CommandPalette.tsx:104` | 方向键/Esc/Enter；无 dialog/listbox/focus trap：`packages/renderer/src/palette/CommandPalette.tsx:129` |
| Global Search | `Mod+Shift+F`、palette、Tag 面板 | fulltext/tag；all/keyword/vector/tags；pending/done/empty；错误折叠：`packages/renderer/src/features/search/index.tsx:115` | `openMatch`/`openDocumentTab` 打开文档：`packages/renderer/src/features/search/index.tsx:186` | input Esc/方向键/Enter；tag 无 Esc；无 dialog 语义：`packages/renderer/src/features/search/index.tsx:59` |
| AI Setup Wizard | vault 首次 ready 自动；Settings Add/Edit | 4 步 provider/connection/test/model；dismiss 持久化：`packages/renderer/src/features/ai/AiSetupWizard.tsx:66` | 完成跳 Settings AI；Dock 空态配置跳 Settings：`packages/renderer/src/features/ai/AiSetupWizard.tsx:252` | dialog+aria-modal；无 Esc/focus trap：`packages/renderer/src/features/ai/AiSetupWizard.tsx:288` |
| Translation Layers | AI 下拉、编辑器工具栏、命令 | selection/document/input；draft/streaming/done/cancelled/error：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:270` | 只读、复制、不写回；vault change 清空：`packages/renderer/src/App.tsx:47` | workbench 自动聚焦/CmdEnter；无 Esc/trap：`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:195` |
| Writing Assistant | 选区 bubble/右键/slash/shortcuts | streaming/done/cancelled/error/truncated；accept/reject/stop：`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:16` | 接受写回编辑器；`/ai` 用 `window.prompt`：`packages/renderer/src/features/ai/writing/kernel-options.ts:80` | 无 role/Esc/自动焦点：`packages/renderer/src/features/ai/writing/WritingAssistantLayer.tsx:43` |
| Guided Tour | 首次 vault layout；Settings replay | 5 步；目标缺失居中；临时展开 Dock：`packages/renderer/src/tour/GuidedTour.tsx:71` | 高亮 data-tour 区域；关闭写 guideCompleted：`packages/renderer/src/stores/ui-store.ts:123` | dialog+aria-modal；Esc/方向键/Enter；无 focus trap：`packages/renderer/src/tour/GuidedTour.tsx:115` |
| PluginHost / Permission | Workspace 挂载；插件 RPC 权限请求 | 加载失败 console；隐藏 frames；permission prompt：`packages/renderer/src/features/plugins/PluginHost.tsx:42` | 命令/块/菜单/侧栏四类贡献；设置页管理：`packages/renderer/src/features/plugins/extension-points.ts:9` | prompt 无 role/Esc/focus trap：`packages/renderer/src/features/plugins/PluginHost.tsx:131` |
| Git Doctor / Recovery | 状态栏冲突/健康/手动诊断；repair execute | 诊断、修复计划、commit review、事件 timeline、恢复目录通知：`packages/renderer/src/features/git/index.tsx:686` | 与同步状态/Git history 同域：`packages/renderer/src/features/git/index.tsx:376` | dialog 无 modal/focus/Esc；恢复 notice role=status：`packages/renderer/src/features/git/index.tsx:367`、`packages/renderer/src/features/git/index.tsx:772` |

## 11. 证据充分的问题清单

1. **启动行为选择器没有生效路径。** 设置页持久化并展示“恢复上次 / 欢迎页 / 特定 vault”三项，主进程 `vault:getState` 始终尝试 `restoreLast` 并返回 `showWelcome: false`，渲染层又不读取 `showWelcome`：`packages/renderer/src/features/settings/index.tsx:287`、`packages/main/src/ipc/vault-handlers.ts:72`、`packages/main/src/ipc/vault-handlers.ts:108`、`packages/renderer/src/App.tsx:31`。
2. **启动失败与首次使用同形，且没有壳层级崩溃/加载错误界面。** `vault:getState` 异常被转成 onboarding 空最近列表；`main.tsx` 直接挂 App，全局检索没有 ErrorBoundary、`did-fail-load`、`render-process-gone` 或 `unresponsive` 处理：`packages/renderer/src/App.tsx:38`、`packages/renderer/src/App.tsx:39`、`packages/renderer/src/main.tsx:8`。
3. **全局入口在 Loading/Onboarding 阶段仍可触发。** 快捷键、Palette、Translation、Search 都挂在 App 顶层，未受 vault ready 门控；存在“命令执行后没有工作区可见结果”的路径：`packages/renderer/src/App.tsx:58`、`packages/renderer/src/App.tsx:73`、`packages/renderer/src/App.tsx:74`、`packages/renderer/src/App.tsx:76`。
4. **原生 WebContentsView 与 DOM 全局覆盖层的层级没有统一适配。** 只有 tab 菜单特判为原生菜单；Palette/Search/AI/Translation/Tour/Plugin prompt 都是 DOM fixed 层，与位于主窗 DOM 上层的活动 binary child view 未做协调：`packages/renderer/src/tabs/TabStrip.tsx:126`、`packages/main/src/binary/binary-editor-host.ts:88`、`packages/renderer/src/palette/CommandPalette.tsx:149`、`packages/renderer/src/features/ai/AiSetupWizard.tsx:292`。
5. **Dock 的非 AI 面板缺少直接入口，激活面板也不持久化。** Git Timeline 与文档属性只能先打开 Dock 再从下拉框选择；`activeDockPanelId` 不在 `VaultLayout`，重启回落到首项；Tour 的 `ai-dock` 选择器永远命中整个 Dock，不保证 AI 面板激活：`packages/renderer/src/shell/DockHost.tsx:28`、`packages/renderer/src/shell/DockHost.tsx:42`、`packages/renderer/src/shell/layout-persistence.ts:54`、`packages/renderer/src/tour/GuidedTour.tsx:102`。
6. **中央 tab 生命周期存在不对称。** welcome 只在初始构造出现，未见重新打开命令；graph 命令每次新建且不去重；tab 内容不恢复，仅恢复当前会话顺序；关闭按钮 hover-only 且菜单提示 `⌘W` 实际未绑定：`packages/renderer/src/stores/tab-store.ts:126`、`packages/renderer/src/features/commands/builtin.ts:198`、`packages/shared/src/types/vault.ts:61`、`packages/renderer/src/tabs/TabStrip.tsx:145`、`packages/renderer/src/tabs/TabStrip.tsx:239`。
7. **文档属性有两个数据形态和两个位置，但无互跳。** 编辑器 toolbar 的 popover 是表格/YAML 可编辑面板，Dock 的 `document-properties` 是只读元数据/统计，两者没有直接切换入口：`packages/renderer/src/features/frontmatter/DocumentPropertiesPopover.tsx:87`、`packages/renderer/src/features/frontmatter/FrontmatterPanel.tsx:44`、`packages/renderer/src/features/frontmatter/PropertiesPanel.tsx:62`、`packages/renderer/src/features/frontmatter/registry.tsx:10`。
8. **AI 选区入口分裂为三个结果面，AI 配置有四个入口。** 同一选区 AI 菜单并行提供写作 diff、询问 AI Dock、选区翻译、翻译工作台；AI 配置又可由自动 wizard、设置 AI、命令面板、Dock 空态及设置 Add/Edit 触发：`packages/renderer/src/features/ai/writing/kernel-options.ts:28`、`packages/renderer/src/features/ai/writing/kernel-options.ts:32`、`packages/renderer/src/features/ai/writing/kernel-options.ts:36`、`packages/renderer/src/features/ai/writing/kernel-options.ts:40`、`packages/renderer/src/features/ai/index.tsx:88`、`packages/renderer/src/features/ai/AiDockPanel.tsx:53`、`packages/renderer/src/features/ai/AiSettingsSection.tsx:307`。
9. **明暗主题存在两套真相源。** 设置页写 `global.appearance.theme`，bootstrap 只写 `data-theme/colorScheme`；ThemeProvider 订阅 localStorage 主题 store 并只切 `.dark`，CSS 暗色令牌也只认 `.dark`；状态栏/Welcome/Palette 直接写 theme store 而不写全局设置：`packages/renderer/src/hooks/use-settings-effects.ts:77`、`packages/renderer/src/theme/ThemeProvider.tsx:14`、`packages/renderer/src/globals.css:32`、`packages/renderer/src/features/statusbar/index.tsx:39`。
10. **字体/字号设置与实际消费变量错位。** `uiFontFamily` 写入无消费点的 `--font-ui`；`editorFontFamily` 写入 `--font-mono`，正文仍消费 `--editor-font-family: var(--font-sans)`；UI 字号只改根字号，158 处硬编码 px 文本不随动：`packages/renderer/src/hooks/use-settings-effects.ts:81`、`packages/renderer/src/hooks/use-settings-effects.ts:84`、`packages/renderer/src/hooks/use-settings-effects.ts:85`、`packages/renderer/src/globals.css:60`、`packages/renderer/src/globals.css:120`。
11. **快捷键显示、绑定与切换语义不一致。** `view.graph` 与 `app.palette` 都显示 `⌘K`；`tab.close` 菜单显示 `⌘W` 但默认表没有绑定；按 `Mod+K` / `Mod+Shift+F` 只执行 setOpen(true)，两个设计为 toggle 的 hook 均未挂载；`isEditableTarget` 分支为空，输入框内仍会触发全局命令：`packages/renderer/src/features/commands/builtin.ts:196`、`packages/renderer/src/features/commands/builtin.ts:292`、`packages/renderer/src/tabs/TabStrip.tsx:145`、`packages/renderer/src/features/commands/builtin.ts:296`、`packages/renderer/src/features/search/commands.ts:12`、`packages/renderer/src/shortcuts/shortcut-runtime.ts:109`。
12. **Tab strip 的角色声明与键盘行为不匹配。** 所有 tab 都是 `tabIndex=0`，没有方向键/roving 焦点、`aria-controls`；关闭按钮仅 hover 显示；右键菜单只能鼠标触发：`packages/renderer/src/tabs/TabStrip.tsx:170`、`packages/renderer/src/tabs/TabStrip.tsx:200`、`packages/renderer/src/tabs/TabStrip.tsx:207`、`packages/renderer/src/tabs/TabStrip.tsx:214`、`packages/renderer/src/tabs/TabStrip.tsx:239`。
13. **Sidebar 树与两条 Resizer 对键盘用户不可完整操作。** 页面树行是无 role/tabIndex 的 div，目录按钮 `tabIndex=-1`；Sidebar/Dock Resizer 未传 `onKeyAdjust`，没有键盘增减宽度或 aria value：`packages/renderer/src/features/sidebar/page-tree/index.tsx:458`、`packages/renderer/src/features/sidebar/page-tree/index.tsx:488`、`packages/renderer/src/shell/Resizer.tsx:48`、`packages/renderer/src/shell/Resizer.tsx:63`、`packages/renderer/src/shell/Sidebar.tsx:150`、`packages/renderer/src/shell/DockHost.tsx:33`。
14. **多数 modal 只有角色，没有一致的 Esc、初始焦点、焦点陷阱与恢复。** AI wizard、Translation workbench/document、Writing layer、Plugin permission、Palette/Search 都有缺口；只有 Tour 与 DockPopover 有部分键盘约定：`packages/renderer/src/features/ai/AiSetupWizard.tsx:288`、`packages/renderer/src/features/ai/translation/TranslationLayer.tsx:195`、`packages/renderer/src/features/plugins/PluginHost.tsx:131`、`packages/renderer/src/palette/CommandPalette.tsx:148`、`packages/renderer/src/tour/GuidedTour.tsx:115`、`packages/renderer/src/features/ai/chat/DockPopover.tsx:101`。
15. **覆盖层可以并发叠加且没有统一调度。** 快捷键在任意焦点下仍生效；z-index 分散在 20/40/50/60/70；例如 AI wizard/Translation/Palette/Search 没有互斥关系，可由全局快捷键同时打开：`packages/renderer/src/shortcuts/shortcut-runtime.ts:109`、`packages/renderer/src/features/git/index.tsx:774`、`packages/renderer/src/features/ai/chat/DockPopover.tsx:11`、`packages/renderer/src/palette/CommandPalette.tsx:149`、`packages/renderer/src/tour/GuidedTour.tsx:159`、`packages/renderer/src/features/plugins/PluginHost.tsx:131`。
16. **搜索把失败折叠成空结果，Tag route 缺少键盘退出。** 词法与语义异常被 swallow；tag-results 视图只支持鼠标命中或点遮罩，没有 Esc/焦点输入：`packages/renderer/src/features/search/index.tsx:149`、`packages/renderer/src/features/search/index.tsx:157`、`packages/renderer/src/features/search/index.tsx:49`、`packages/renderer/src/features/search/index.tsx:59`。
17. **Guided Tour 目标与名称/入口存在错位。** `git-timeline` 同时挂在状态栏和 Dock 两处；`ai-dock` 高亮整个 Dock；Welcome 的 `welcome-start-tour` 实际打开外部文档；真正重播只在 Settings General：`packages/renderer/src/tour/tour-steps.ts:49`、`packages/renderer/src/features/git/index.tsx:212`、`packages/renderer/src/features/git/index.tsx:293`、`packages/renderer/src/shell/DockHost.tsx:42`、`packages/renderer/src/pages/WelcomePage.tsx:62`、`packages/renderer/src/features/settings/index.tsx:325`。
18. **插件认证弹窗位于最高层但缺少对话框语义与焦点控制，插件宿主错误只进 console。** `z-[70]` permission dialog 没有 role/aria-modal/Esc/焦点；`PluginHost` 初始化失败只 `console.error`，用户需另行进入 Settings -> Plugins 才能看到状态：`packages/renderer/src/features/plugins/PluginHost.tsx:42`、`packages/renderer/src/features/plugins/PluginHost.tsx:131`、`packages/renderer/src/features/plugins/PluginHost.tsx:132`。
19. **Onboarding 起始品牌图形与已定品牌组件不一致。** 品牌文档称桌面欢迎页使用 `BrandMark`，WelcomePage 确实使用；Onboarding 仍是主题色字母 `N`：`docs/brand/README.md:55`、`packages/renderer/src/pages/WelcomePage.tsx:43`、`packages/renderer/src/onboarding/OnboardingWizard.tsx:151`。
20. **状态栏与错误反馈没有统一承载面。** vault/index/version 为非交互文本，Git/主题为局部按钮，Git Doctor/恢复通知、tab 行内错误、插件设置、onboarding 错误各自为政且层级不同：`packages/renderer/src/shell/StatusBar.tsx:8`、`packages/renderer/src/features/git/index.tsx:367`、`packages/renderer/src/features/git/index.tsx:376`、`packages/renderer/src/tabs/TabStrip.tsx:248`、`packages/renderer/src/features/plugins/PluginsSettingsPage.tsx:100`。

## 12. 设计机会清单（只列问题，不做决策）

1. **启动契约的可解释性缺口。** 启动设置、恢复逻辑、loading、欢迎 tab 与错误回退之间没有可核对的单一语义，用户无法判断应用在“恢复、首次使用、失败”哪种状态。
2. **原生视图与全局层的协作缺口。** binary editor 活动时，哪些全局入口能浮在其上、哪些被覆盖、快捷键是否应暂停，当前没有统一事实层。
3. **Dock 状态与入口连续性的缺口。** 面板选择不持久化、非 AI 面板只能进 Dock 后再选、Tour 标识与真实面板不一致，造成“入口在但状态不可预期”。
4. **tab 生命周期与重复策略的缺口。** welcome 不可重开、graph 可重复、settings 单例、binary 有限并发，四种策略并存且未以同一套规则呈现。
5. **属性与 AI 结果的职责重叠。** 属性有只读/可编辑两处，AI 对同一选区有写作、对话、翻译三种结果面，入口之间缺少清晰边界与互相跳转。
6. **主题状态单一真相的缺口。** 设置页、状态栏、Welcome、命令面板写入不同状态源，CSS 只消费其中一个，主题行为无法从任一处一致预测。
7. **字体/字号控制与实际渲染变量的缺口。** UI 字体、编辑器字体、UI 字号与编辑器字号分别落到不同且部分未被消费的变量，设置效果与控件标签不一致。
8. **快捷键可解释性缺口。** UI 展示的快捷键、默认绑定表、命令元数据和实际 toggle/open 语义分属多处，存在重复、未绑定与输入框穿透。
9. **键盘焦点与退出路径一致性的缺口。** 多数 modal/浮层缺少 Esc、初始焦点、焦点陷阱、关闭恢复；tab strip、页面树与两条 Resizer 的键盘模型也没有和 ARIA 角色对齐。
10. **覆盖层并发的优先级缺口。** 多个 z-index 与多条全局入口可同时激活，缺少“当前最高层”与底层冻结的稳定规则。
11. **搜索与空态反馈的缺口。** 检索失败被呈现为“没有结果”，tag 结果缺少 Esc；用户无法分辨等待、无匹配、后端不可用。
12. **Tour 与真实目标的指代缺口。** `git-timeline` 有两处匹配、`ai-dock` 指向整个 Dock、Welcome 的测试标识与真实入口不一致，导致引导叙事和实际 UI 单元不完全对应。
13. **插件权限与全局错误可见性缺口。** 插件 permission 位于最高层但无对话语义/键盘退出；host 初始化错误不进入可见反馈通道。
14. **起始品牌资产一致性缺口。** Onboarding 与 Welcome 使用两套起步图形表达，且只有 Welcome 使用 `BrandMark`。

## 13. 未查到、未验证或不确定事项

- 本报告为静态源码/配置审计，未启动真实 Electron 窗口、未做屏幕阅读器或键盘遍历，也未用截图验证视觉渲染。
- `WebContentsView` 是否在每一种 Windows/macOS/Linux 窗口状态、缩放和模态层级下遮挡全部 DOM fixed 层，仅由活动视图“悬浮”注释、`contentView.addChildView` 调用和 tab 菜单特判源码推断，未做运行时矩阵验证：`packages/renderer/src/pages/BinaryTabView.tsx:28`、`packages/main/src/binary/binary-editor-host.ts:88`、`packages/renderer/src/tabs/TabStrip.tsx:126`。
- React Flow 对 Local/Global Graph 节点提供的默认键盘行为没有逐库核验；本报告只确认应用包装层没有额外键盘/ARIA 声明：`packages/renderer/src/features/graph/GraphPageNode.tsx:9`。
- 第三方插件 iframe 内部的可访问性、焦点顺序、键盘语义由插件自身决定，本票未读取第三方插件内容：`packages/renderer/src/features/plugins/PluginSandboxFrame.tsx:233`。
- macOS 系统菜单、macOS close/activate 周期与 Linux 菜单显示仅按平台分支推断；Windows Tray 流程按源码确认，但未在当前会话做真实安装包验证：`packages/main/src/window.ts:112`、`packages/main/src/window.ts:178`、`packages/main/src/index.ts:579`。
- `startup.behavior/specificVaultPath` 未找到消费者，结论基于对 `packages/main/src`、`packages/renderer/src`、`packages/shared/src` 的源码检索；若存在仓库外插件或未跟踪生成代码消费，则本报告未覆盖。
- `data-testid="welcome-start-tour"` 的命名意图无法从运行记录得知；本报告只记录其当前 `onClick` 打开外部产品文档：`packages/renderer/src/pages/WelcomePage.tsx:62`、`packages/renderer/src/pages/WelcomePage.tsx:64`。
- 本报告未对编辑器块交互、块菜单、斜杠菜单自身的完整键盘可达性做展开；仅记录它们作为全局 AI/插件入口的调用关系和公开键盘接口。
