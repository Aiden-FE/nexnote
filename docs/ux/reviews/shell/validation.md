# 05 · Shell 方向原型验证记录

> 第一章至第四章验证 `docs/ux/reviews/shell/index.html`（选定前的三案评审原型），**不是**产品 Shell；当时
> 没有修改应用代码，因此不适用应用的 `typecheck` / 业务测试。  
> 执行日期：2026-12-24；Windows 11 x64；Chrome `159.0.8154.113`（headless，DevTools Protocol）；Node `v22.20.0`。  
> **用户选定 B · Relay 后的真实 Electron 实现验证见[第五章](#五选定后的真实应用实现验证2026-12-24)**。

## 一、状态与视觉截图

19 张关键状态由真实 Chrome 渲染并逐张目视检查，尺寸与路径固定；`preview=1` 隐藏评审控制条，
`prefers-reduced-motion: reduce` 下采集。完整路径均在 [evidence/](evidence/)。

| 方向 | 1440×900 亮色普通页 | 1440×900 暗色普通页 | 1440×900 暗色空库 | 960×600 亮色普通页 |
| --- | --- | --- | --- | --- |
| Folio | [查看](evidence/folio-wide-light-page.png) | [查看](evidence/folio-wide-dark-page.png) | [查看](evidence/folio-wide-dark-empty.png) | [查看](evidence/folio-narrow-light-page.png) |
| Relay | [查看](evidence/relay-wide-light-page.png) | [查看](evidence/relay-wide-dark-page.png) | [查看](evidence/relay-wide-dark-empty.png) | [查看](evidence/relay-narrow-light-page.png) |
| Studio | [查看](evidence/studio-wide-light-page.png) | [查看](evidence/studio-wide-dark-page.png) | [查看](evidence/studio-wide-dark-empty.png) | [查看](evidence/studio-narrow-light-page.png) |

两张 2400×770 的总览由这些原始截图拼成：
[evidence/overview-light.png](evidence/overview-light.png) 与
[evidence/overview-dark.png](evidence/overview-dark.png)。

补充反馈的四张主题状态：
[Folio 设置 / 12 套主题](evidence/theme-gallery-folio.png)、
[Relay 设置 / 12 套主题](evidence/theme-gallery-relay.png)、
[Studio 设置 / 12 套主题](evidence/theme-gallery-studio.png)（均为 1440×1180，暖纸选中态），
以及 [Relay 深海主题普通页](evidence/relay-wide-cobalt-page.png)（1440×900，验证主题越过设置页作用于完整工作区）。

三张新建菜单悬停态：[Folio](evidence/new-menu-folio.png) / [Relay](evidence/new-menu-relay.png) /
[Studio](evidence/new-menu-studio.png)；均可见筛选框紧贴的唯一 `+` 图标与其下弹出的三种其他格式。

**目视检查要点**

- 亮 / 暗：每案都是独立的语义色定义，不是简单反相；正文、标签、按钮、焦点、引文、Dock 和状态栏都随主题联动。
- 普通页：真实长标题、标签、正文、引文、编号列表、任务项、wikilink、Dock 内容均可见，没有标题与按钮碰撞，
  没有文本被截断在不可理解的位置；Tab / tree 的长标题按预期省略并保留 `title`。
- 空库：三案分别有独立主 / 次操作与空库说明；没有示例页面冒充数据，没有把空库误画成加载态。
- 960×600：三案均保留 rail、当前 Tab、正文、状态栏和所有全局入口的替代图标；Dock 打开是覆盖层，不把正文挤到不可读。
  Folio 的侧栏展开为 252 px 内联栏、Relay / Studio 的侧栏为抽屉；均不产生横向溢出。
- 视觉角色：品牌 Linked N 未重画 / 裁切；Windows File 入口在顶栏可展开；macOS 不重复显示。
- 新建入口：三案的筛选框后均为一个 `+` 图标（不再有整行文字按钮）；悬停后下拉列出 Markdown / XLSX / XMind。
- 主题库：设置页清楚分组为“基础模式 3 张 + 风格主题 9 张”，标记“共 12 套”；九套风格主题的底色、表面、
  文字和强调均明显不同，暖纸选中时顶栏、侧栏、文档与 Dock 一起换肤；深海示例证明风格跨越整套界面而非只换按钮。

## 二、自动验证

验证脚本在 [source/check-browser.mjs](source/check-browser.mjs)（使用已安装的 Chrome + 原生 CDP，不依赖 Playwright）。
它从真实页面读取 DOM、样式与焦点；每次导航收集 `Runtime.exceptionThrown` 与 error console。

### 1. 状态矩阵：24 / 24 通过

`3 方向 × 2 主题 × 2 场景 × 2 预置视口 = 24`：

- 每个组合都成功挂载对应 `folio-app / relay-app / studio-app`；
- 普通页有预期标题，空库有空态主标题；
- `app.scrollWidth <= app.clientWidth`，没有横向页面溢出；
- 无运行时异常、无 console.error。

### 2. 连续宽度：36 / 36 通过

对每个方向测试 12 个宽度：`960, 1024, 1100, 1120, 1121, 1200, 1280, 1281, 1320, 1321, 1366, 1440`；
容器高度 `600`（≤1024）或 `800`（其余）。断言：

- 文本导语实际排版宽度 ≥ 550 px；无横向溢出；
- `≤1120`：紧凑态初始无内联 Sidebar / Dock 占用正文，Dock 和导航不阻挡内容（按需打开）；
- `1121–1320`：导航保持内联；Relay / Studio 的 Dock 默认关闭，若用户打开则 Folio / Relay 为右侧覆盖层；
- `≥1321`：Dock 内联占用；默认展开策略符合方向说明（Folio 始终按需）。
- 预置的 `960×600` 与 `1440×900` 截图尺寸还各自有像素级确认。

> 技巧说明：原型用 `@container shell` 容器查询响应应用宽度，并用 `ResizeObserver` 在跨越 1120 px 时同步
> 侧栏 / Dock 的开关状态。底部评审条的“窗口”是两个预置档位；真实拖拽窗口到中间宽度也会触发同一规则。

### 3. 三套方向的关键交互：每案都通过

按同一脚本分别运行 Folio / Relay / Studio，结果均为 `flow …: ok`：

1. **平台入口**：Windows 下 `.os-file-menu` 存在且快捷键为 `Ctrl K`；切到 macOS 后该菜单入口不重复出现，快捷键为 `⌘K`。
2. **Tab 键盘**：主 Tab 初始 `tabindex=0`，其他为 `-1`；ArrowRight 切换至下一 Tab 且焦点跟到新 Tab，ArrowLeft 返回。
3. **命令面板**：从搜索入口打开后焦点在 `#palette-input`；输入“每周”能筛出「每周回顾模板」；Enter 打开该页并新增 Tab；
   Esc 关闭后焦点回到触发入口。
4. **Sidebar 标签**：切到标签面板；点击“决策”把筛选应用到页面树并出现关闭 chip；清除后重新显示完整页面树。
5. **新建入口**：断言筛选输入框紧邻且只跟一个 icon-only `+`；默认 `display:none`，真实鼠标移到图标后菜单变为
   `display:block`；指针跨过间隙到菜单项仍保持打开并成功点击「Markdown 文档」。点击 `+` 本体默认新建块页面；
   另外两项分别新建 `未命名表格.xlsx` / `未命名思维导图.xmind`，显示原生宿主占位；关闭后对应草稿行移除。
   键盘聚焦 `+` 也会展开三个选项，焦点路径与 hover 共用同一按钮。
6. **Dock / 属性**：点文档标题旁属性图标，打开含 5 个以上属性字段的只读 Dock；切到 AI 页签后可见当前上下文 /
   来源 / `Permission Mode`。
7. **AI 表单路径**：权限档位可循环，输入框收到内容后发送按钮才启用；发送后消息留在本地线程，并显示“本地示例响应”说明。
8. **设置 Tab**：点设置入口后活动 Tab 为「设置」，页面只挂载一个 `.settings-page`，且「设置」Tab 不重复。
9. **基础亮暗**：评审控制条的亮 / 暗按钮将 `data-themePreset` 设为 `light` / `dark`，`#app` 计算背景色真实改变。
10. **Windows File 菜单**：点开后包含 8 个菜单项；选择「新建 Markdown」后进入 `未命名.md` Tab（与块页面的入口区分）。
11. **状态栏主题入口**：显示当前主题名；点击后打开既有「设置」Tab 并落到包含 12 张卡片的主题画廊，不再做盲目切换。
12. **窄窗覆盖**：960×600 下侧栏 / Dock 抽屉都在视口内、宽度有效、无横向溢出、有可关闭遮罩；关闭 Dock 后 DOM 不再保留。
13. **窄窗上下文**：状态栏在 960 宽仍包含当前知识库名；Relay 此前窄窗缺失此上下文的问题已修复并被断言覆盖。

脚本中的程序化点击与真实键盘事件遵循同一 `click` / `keydown` handler；键盘焦点相关断言读取
`document.activeElement`，不是只看 DOM 属性。

### 4. 主题库：三方向 × 12 套全通过

`source/check-browser.mjs` 的 `runThemeFlow` 对每个方向重新载入「设置 → 外观」并执行：

- **数量与分组**：12 张主题卡片 = 3 张基础模式 + 9 张风格主题；可见计数文案为 `共 12 套`；默认只选中「亮色」。
- **逐套应用**：对 12 个 `theme.id` 逐一真实点击；每次重新读取 `data-themePreset`、解析后的 `data-theme`、
  唯一 `aria-checked=true` 的单选卡，以及 `--accent / --bg / --ink` 的计算值。九套风格的三个色值分别等于
  [theme-presets.json](source/theme-presets.json) 中定义值；基础三套不写 inline token，沿用当前方向的原生亮暗令牌。
- **跨界面传播**：设置页仍保持挂载并选中新卡；主面、侧栏、顶栏 chrome、Dock、状态栏、按钮与焦点环使用同一份
  语义令牌；`theme-gallery-*.png` 与 `relay-wide-cobalt-page.png` 目视确认。
- **键盘**：风格组选中「暖纸」后按 `ArrowRight`，单选切换为「雾蓝」且焦点 `data-focus-key=theme-mist`；
  `radiogroup` 提供方向键与 Home / End。
- **跟随系统**：选「跟随系统」后通过 CDP 把 OS `prefers-color-scheme` 从 dark 切到 light，再次切回；
  页面的解析 `data-theme` 同步改变，证明不是一次性快照。三方向均通过，无 runtime / console error。

### 5. 对比度：561 / 561 通过

`source/audit-contrast.mjs` 直接解析 `review.css` 六个主题块的 hex 语义令牌，按 WCAG 2.x 相对亮度公式计算。
同时读取 `theme-presets.json`，把 9 套风格主题逐一合并进每个方向的 base 令牌后重算，覆盖
**6 组基础主题 + 3 方向 × 9 套风格 = 33 组主题表面、17 类色对，共 561 对**。
审计覆盖核心文字 / 表面组合、强调文字与按钮、链接、成功 / 警告 / 危险、焦点环。结果在
[evidence/contrast-audit.json](evidence/contrast-audit.json)。

- 所有文字 / 按钮 / 链接 / 状态组合达到 **AA 4.5:1**；焦点环达到 **3:1**。
- 初稿中 Folio、Relay、Studio 的浅色弱文字、语义状态与陶土强调有多个文字组合低于 4.5:1；已将相应令牌调深
  （例如 Folio accent `#ae4f38 → #9d432d`、Relay accent `#f4774f → #a34420`、Relay muted `#69758e → #56637d`），
  再审计全部通过。Relay 的 brand Coral 仍保留在正式 Logo 内部，不用于低对比小字。
- 自动化只测令牌对；不对实际文字阴影、抗锯齿、非文本边界或按钮 hover 过渡作过度声明。
  实现阶段仍应在真实 Windows / macOS 中做对比度与字体回退复查。

### 6. 重新运行

在工作区根目录执行：

```powershell
node docs\ux\reviews\shell\source\build.mjs
node docs\ux\reviews\shell\source\audit-contrast.mjs
node docs\ux\reviews\shell\source\check-browser.mjs
```

- `build.mjs`：从 `source/page.html` + `review.css` + `review.js` + `theme-presets.json` 及正式品牌 / Lucide 源
  生成最终单文件 `index.html`。
- `audit-contrast.mjs`：更新 `evidence/contrast-audit.json`，失败时退出码非 0。
- `check-browser.mjs`：重新生成 19 张截图并执行状态 / 宽度 / 交互 / 主题断言；退出信息 **`ALL BROWSER CHECKS PASSED`**。
  默认使用 `C:/Program Files/Google/Chrome/Application/chrome.exe`；其他位置可设环境变量 `CHROME_PATH`。
  脚本会改写证据截图和对比度 JSON；不需要 Playwright 或联网。

## 三、未验证 / 明确边界

以下是**选定前原型**的边界，不等同于最终实现状态；选定后已补验的项目与仍保留的边界见第五章。

| 项目 | 状态 |
| --- | --- |
| 实际 Electron 窗口、原生标题栏 / 系统菜单 / 托盘 / `WebContentsView` 层级 | **未实现，未验证**；本轮只是设计方向。平台切换只证明原型中的快捷键占位和 Windows File 入口。 |
| AI 真实请求、流式输出、审批、写回 | 不在本轮；原型仅本地示例状态，不调用模型。 |
| Git 实际同步 / 提交 / 还原 / Doctor | 不在本轮；原型仅展示状态和只读时间线形态。 |
| 真实文件导入、打印、XLSX / XMind 编辑 | 不在本轮；点击这些入口会得到明确“由现有原生流程承载”的本地提示，不读本机文件。 |
| 真实窗口导航历史 | Studio 原型的后退 / 前进为禁用占位；实现时须接通 04 的窗口级历史，不允许假按钮。 |
| macOS 实机视觉 / 字体 | 未验证；本轮截图在 Windows Chrome 上采集。选定方向后的实现验收必须补 macOS。 |
| 页面拖拽、树节点完整键盘模型、真实长文编辑、插件沙箱 | 后续 interface unit 或在实现阶段按 04 规则补齐；本原型聚焦 Shell 方向。 |
| 应用 `typecheck` / 单元测试 / e2e | 不适用（无应用代码改动）。选定方向落地后必须运行并记录。 |

## 四、选定前记录的决策后最小验证门

以下五条是评审结束时留给选定后的验收门；执行结果与证据见第五章。

1. 用户选定目标方向并记录到 05 `Answer` / 地图。
2. 落地语义令牌、Shell 网格、导航 / Tab / Dock / 状态栏 / 全局层共享原语；从同一令牌生成 app、Popover、Dialog、
   Toast、二进制宿主的主题。
3. 跑应用 typecheck、相关 UI / 键盘 / 状态测试；修复回归。
4. 在真实 Electron 中重新检查 `1440×900`、中间宽度、`960×600`、亮 / 暗主题、Windows / macOS 字体与窗口 chrome；
   截图归档到 `evidence/` 的后续实现子目录或新票据。
5. 任何未完成项继续留在验证记录，不用静态 HTML 原型的通过替代产品实现验收。

## 五、选定后的真实应用实现验证（2026-12-24）

> 决策：用户 2026-12-24 回复“采纳B”，选择 **B · Relay「指挥台」**。  
> 验证对象：构建后的真实 NexNote Electron 应用（Electron 44.2.0，Windows 11 x64），使用隔离的 userData 与
> 临时验收知识库；没有使用用户真实知识库。截图通过真实渲染页面读取，1440×900 / 960×600 是 CDP
> `Emulation.setDeviceMetricsOverride` 的渲染视口；最终还实测了 1280×800 与 1281×800 边界。不是 Chrome 原型。

### 1. 自动检查与构建

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（7 个 workspace 中 6 个有 typecheck 脚本，全部 Done） |
| 改动 / 新增 TS、TSX 的 `eslint --max-warnings=0` | 通过，无 warning |
| 全量 `pnpm test` | **通过：249 files passed / 1 skipped，2209 tests passed / 7 skipped** |
| `pnpm exec electron-vite build` | 通过（main / preload / renderer 全部产出） |
| `node --check out/main/index.js` | 通过 |
| 修复 compact 布局恢复问题后的聚焦回归 | 6 files / 43 tests passed：主题预设、vault 默认、compact 瞬时状态、布局恢复 / 页签顺序、Tour、新建菜单与 Shell 入口 |

全量测试日志在 `.scratch/desktop-ux-overhaul/full-test-final.log`。新增和更新的测试覆盖：12 套主题共享定义
与合法性、保存偏好归一化、主进程双语主题搜索、主题库点击 / 键盘 / 保存失败反馈、`--nx-*` 前缀映射、默认
Dock 宽度 340 且可见、compact 覆盖层不写回持久化开关、在 compact 恢复宽屏布局时不自动打开覆盖层、Tour 在
compact 临时打开并在离开后关闭 Dock、单一 `+` 的默认点击 / 悬停四选项 / en-US / 文件夹 / 方向键与 Esc、
状态栏主题入口、TopCommandBar 的设置 / 搜索 / AI 入口与 i18n。全仓原有测试无回归。

### 2. 真实 Electron 布局与入口验收

使用一个干净的两篇示例文档仓库（带一个初始 Git commit、正确同步忽略规则，已跳过首次 Tour），确认：

| 视口 / 状态 | 观测结果 |
| --- | --- |
| 1440×900，亮色默认 | `data-compact=false`；rail 58 px + 页面面板 260 px（Sidebar 总宽 318 px）、正文 775 px、右侧 Dock 340 px（右边界 1440）；`scrollWidth=innerWidth=1440`，无横向溢出。普通页标题和正文正常渲染，活动 Tab 为浮起圆角样式；状态栏显示仓库、分支、同步 / 索引和主题。 |
| 1440×900，顶栏设置 → 外观 | 12 张 `theme-choice-*` 卡片全部可见，分组为 3 基础模式 + 9 风格主题；`aria-checked=true` 始终唯一。状态栏显示当前主题名并直达同一设置页的入口另有渲染层测试覆盖，不再做旧 `<Select>` 或盲目切换亮暗。 |
| 点击「暖纸」 | 根节点 `data-theme-preset=parchment`、`data-theme=light`、无 `.dark`；`--nx-accent=#95462d`、`--nx-bg=#f7efdc`、`--nx-chrome-bg=#33271c`；顶栏实际背景 `rgb(51, 39, 28)`，整套工作区换肤。 |
| 点击「深海」并重启 | `data-theme-preset=cobalt`、`data-theme=dark`、`.dark` 存在；`--nx-accent=#6edbc6`、`--nx-bg=#07131e`；重启 Electron 后仍为深海，证明主题经主进程设置持久化。 |
| 960×600 | `data-compact=true`；默认 rail 常驻、面板收起、Dock 不在 DOM；正文宽 902 px，无横向溢出。点 rail「页面」后上下文面板为 `x=58 / width=260 / right=318` 的覆盖层并出现遮罩；再点顶部 AI 入口，Dock 为 `x=620 / width=340 / right=960` 覆盖层，同时 Sidebar 面板关闭且无溢出（两者互斥）。 |
| 960×600，真实鼠标悬停 `+` | 从 rail 打开页面面板，将系统指针移到筛选框右侧唯一 `+` 图标；菜单可见，四行仅为 Markdown / XLSX / XMind / 新建文件夹，宽 210、高 198，位于 x98–308；指针跨过触发按钮与菜单间空隙仍保持打开，移出后关闭。点击 `+` 默认新建块页面、菜单项落点和键盘路径由组件测试覆盖。 |
| 1280×800，compact 边界 | `data-compact=true`，首次加载时上下文面板与 Dock 都不在 DOM；正文 x=58 / width=1222，填满 rail 右侧，无横向溢出。此时点 rail「页面」得到 x=58 / width=260 的面板；点 AI 得到 x=940 / width=340 的 Dock，且面板关闭、遮罩出现。 |
| 1281×800，内联边界 | `data-compact=false`，隐藏遮罩；rail + 面板总宽 318、正文 616、Dock 340，两侧分隔条后恰满 1281，无横向溢出。1440×900 同模式正文为 775。 |

真实实现截图归档到 [evidence/implementation/](evidence/implementation/)：

| 文件 | 状态 |
| --- | --- |
| [relay-wide-light-welcome.png](evidence/implementation/relay-wide-light-welcome.png) | 1440×900 亮色默认工作区 |
| [relay-wide-light-page.png](evidence/implementation/relay-wide-light-page.png) | 1440×900 亮色普通页 |
| [relay-wide-cobalt-page.png](evidence/implementation/relay-wide-cobalt-page.png) | 1440×900 深海普通页 |
| [relay-settings-light.png](evidence/implementation/relay-settings-light.png) | 1440×900 设置 / 12 套主题，亮色 |
| [relay-settings-parchment.png](evidence/implementation/relay-settings-parchment.png) | 1440×900 设置 / 12 套主题，暖纸 |
| [relay-settings-cobalt.png](evidence/implementation/relay-settings-cobalt.png) | 1440×900 设置 / 12 套主题，深海 |
| [relay-narrow-new-menu.png](evidence/implementation/relay-narrow-new-menu.png) | 960×600 页面面板与真实悬停新建菜单 |
| [relay-narrow-dock.png](evidence/implementation/relay-narrow-dock.png) | 960×600 AI Dock 覆盖层与遮罩 |

**终验中发现并修复的问题**：第一次到 1280 边界复验时，布局异步恢复调用了 `setDockVisible(true)` 的 compact
分支，把“宽屏默认展开”误当成“打开窄窗覆盖层”，导致默认就弹出 Dock。新增 `restoreVaultLayout` 只恢复持久化
偏好、不触碰覆盖层；同时修正 compact 下 GuidedTour 的 Dock 可见性快照 / 恢复。上面的 1280 / 1281 数值是修复并
重建后的结果，相关回归测试通过。

**实现与评审稿的差异**：Sidebar 上下文面板最终宽 260 px（原案 235 px）；compact 自动阈值最终为 **1280 px**
（原案 1120 px）。Relay 默认打开 Dock，若沿用旧阈值，1121 px 宽时正文只剩约 463 px；现在 `≥1281 px`
三栏内联，1281 px 正文实测 616 px，1440 px 实测 775 px；`≤1280 px` 统一用按需覆盖且初始不弹层。这是已记录的
有意折中，不是把原型截图当成产品验收。

### 3. 仍未验证的边界

| 项目 | 状态 |
| --- | --- |
| macOS 实机字体、窗口 chrome、系统菜单 / 快捷键 | 未验证；本轮真实应用验收在 Windows 11 上进行。 |
| 真实 AI 请求、流式输出、审批写回 | 未在本票重新做端到端验收；不改变 AI 权限或业务语义。 |
| 真实 Git 远程同步、冲突恢复、Doctor | 未在本票做远程端到端验收；状态栏可读到已有本地仓库状态。 |
| WebContentsView 的 XLSX / XMind 主题桥 | 本轮未打开真实二进制文档复验；主题单一事实源与二进制桥入口保留，未把此项目记为通过。 |
| 系统 `prefers-color-scheme` 在真实应用运行中切换 | 原型已测；实现的跟随系统解析由渲染层单元测试覆盖，未再用 OS 设置切换做端到端验收。 |
| 屏幕阅读器、IME 输入、全量 axe 审计、真实拖拽调宽 | 未做完整人工验收；ARIA 角色 / 键盘单选组 / 方向键等有单元测试与类型检查，不等同于完整可访问性认证。 |
| 逐页面重设计（编辑器工具条、Welcome、设置分区、Git、AI、插件等） | 属于后续 interface unit；本票只落地 Shell / 信息架构 / 视觉基础与明确的新入口。 |

### 4. 重新运行

```powershell
pnpm typecheck
pnpm test
$files = @(git diff --name-only; git ls-files --others --exclude-standard packages) |
  Where-Object { $_ -match '\.(ts|tsx)$' } | Select-Object -Unique
pnpm exec eslint --max-warnings=0 @files
pnpm exec electron-vite build
node --check out\main\index.js
```

本机曾遇到 esbuild 使用系统临时目录删除失败；可在 PowerShell 把 `$env:TEMP` 与 `$env:TMP` 指到工作区内
`.scratch\build-temp` 后重跑构建。真实 Electron 验收的隔离启动脚本和临时仓库仅在
`.scratch/desktop-ux-overhaul/`，不属于产品文件，未提交到版本库；可复用的结果是上表截图与事实测量。
