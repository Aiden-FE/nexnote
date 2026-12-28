# 05 · Shell 方向原型验证记录

> 第一章至第四章验证 `docs/ux/reviews/shell/index.html`（选定前的三案评审原型），**不是**产品 Shell；当时
> 没有修改应用代码，因此不适用应用的 `typecheck` / 业务测试。  
> 执行日期：2026-12-24；Windows 11 x64；Chrome `159.0.8154.113`（headless，DevTools Protocol）；Node `v22.20.0`。  
> **用户选定 B · Relay 后的真实 Electron 实现验证见[第五章](#五选定后的真实应用实现验证2026-12-24)**。
> **2026-12-28 更新**：目录栏加号的新建菜单当前为五项，首项是带「默认」说明的块文档；较早章节中的
> 「四选项」「其他新建选项」为当轮历史记录，当前验收见第十二节。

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

## 六、侧栏 A1 定稿验收（2026-12-25）

用户在同日“采纳 A1”后，侧栏从初版的 rail + 上下文面板改为 **A · 平签 / A1 · 淡晕签** 单侧栏。实现与离线
原型的关系、截图与设计说明见 [sidebar/README.md](../sidebar/README.md)。

### 1. 自动检查

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过，6 个工作区项目完成（plugin-api、shared、website、kernel、renderer 等）。 |
| Prettier / ESLint `--max-warnings=0` | 修改的 TS/TSX 文件通过。 |
| 针对性回归 | 15 个文件 / 112 项通过；焦点 effect 修复后相关 8 个文件 / 50 项再次通过。 |
| 全量 `pnpm test`（最终） | **250 个文件通过、1 个跳过（251）；2215 项通过、7 项跳过（2222）**，exit 0，274.79 s。 |
| 生产构建 / 主进程语法 | `pnpm build` 通过，`node --check out/main/index.js` 通过。 |
| 打包级本地冒烟 | **272 / 272 项通过**，版本 `0.0.43-alpha.9`。首次 271 / 272 的失败是旧入口在 960 px 初始窗口等待 rail；A1 初始 compact 不挂载侧栏，已把工作区就绪探针改为 `data-smoke-ready="workspace"`，不是产品失败。 |

全量测试首次的唯一失败是旧 i18n 断言仍要求侧栏出现重复的 `Commands` 入口；已更新为断言英文页签 /
折叠按钮完整且无 `Commands` / `Open command palette`，随后重跑全量得到上表结果。没有回退产品设计来迁就旧断言。

### 2. 真实 Electron（隔离验收库，主题「雾蓝」）

修改后的 uncommitted 源码经 electron-vite dev 运行，使用隔离的 scratch profile / 两篇示例页仓库；不改用户
资料。以下为实际 DOM 几何与 computed style，不使用原型截图代替实现验证。

| 视口 / 操作 | 观测结果 |
| --- | --- |
| 原生窗口 1440×900 → 内容区 1424×861 | `data-compact=false`、`data-theme-preset=mist`。`app-sidebar` x=0 / y=47 / width=240 / bottom=836.5；`.nx-sidebar-head` y=47 / height=40 / bottom=87；文档 `tabstrip` x=243.5 / y=47 / width=837 / height=40 / bottom=87（与侧栏头对齐）；主区 x=243.5 / width=837；Dock x=1084 / width=340 / right=1424；状态栏高 24.5。无 `.nx-rail`、无横向溢出。 |
| A1 激活页签 computed | `background-image` 为当前雾蓝强调色混入 8% 的顶色到 `rgb(248,252,253)` 72% 的 `linear-gradient`；边框 `rgb(204,220,226)`；圆角 `8px 8px 0 0`；字重 700；`::after` 为 `none`（无顶部红杠）。页签高 34，页签底边 87 与头部底边相接。 |
| 点击折叠按钮 | `app-sidebar` 与 `.nx-rail` 均不在 DOM；`sidebar-reopen` 在文档 Tab 行左侧 x=7 / y=53 / 28×28；文档 Tab 行 x=35 / width=1045.5；主区 x=0 / width=1080.5；无横向溢出。 |
| 点击文档行展开按钮 | 完整侧栏按 240 px 返回，按钮隐藏；焦点为 `BUTTON[role=tab][aria-selected=true]`，标题「页面」。按方向键从「标签」到「反向链接」后，选中项与焦点均为「反向链接」；返回「页面」后无溢出。持久化 layout 为 240 / 未折叠 / pages / Dock 可见 340。 |
| 原生窗口 960×600 → 内容区 944×561 | `matchMedia(max-width:1280px)` 与 `data-compact=true`；默认无侧栏、无 Dock、无遮罩；`sidebar-reopen` x=7 / y=53 / 28×28；文档 Tab 行 x=35 / width=909；主区 x=0 / width=944；无横向溢出。 |
| compact 点击展开 | Sidebar x=0 / y=47 / width=240 / bottom=536.5，`position:absolute`、z-index 32、`max-width:calc(100% - 38px)`、外投影 `16px 0 38px rgba(5,12,27,.24)`；遮罩 x=0 / y=47 / width=944 / bottom=536.5、z-index 30；主区仍 x=0 / width=944；无 Dock / 无溢出。焦点为激活 `role=tab`「页面」。A1 computed style 与宽屏一致。 |
| compact 打开 AI 入口 | 侧栏覆盖层关闭，Dock x=604 / width=340 / right=944 / z-index 32，遮罩保留、z-index 30；无溢出。收起 Dock 后两者均不在 DOM，文档行展开入口仍在。再开侧栏 → 点折叠 → 只剩入口；再展开后焦点回到激活页签。compact 的打开 / 收起未改写持久化宽屏偏好。 |

真实实现截图（原生窗口 1440×900 和 960×600 的外框；截图尺寸不含系统边框 / 标题栏）归档到
[sidebar/evidence/implementation/](../sidebar/evidence/implementation/)：

| 文件 | 状态 |
| --- | --- |
| [relay-a1-wide-mist.png](../sidebar/evidence/implementation/relay-a1-wide-mist.png) | 雾蓝宽屏，原生窗口 1440×900（内容区 1424×861），普通页「决策记录」 |
| [relay-a1-wide-collapsed.png](../sidebar/evidence/implementation/relay-a1-wide-collapsed.png) | 同窗口折叠后，文档 Tab 行只保留展开入口 |
| [relay-a1-compact-reopen.png](../sidebar/evidence/implementation/relay-a1-compact-reopen.png) | 原生窗口 960×600（内容区 944×561），compact 默认无面板 |
| [relay-a1-compact-overlay.png](../sidebar/evidence/implementation/relay-a1-compact-overlay.png) | 同窗口点击展开后的 240 px 侧栏覆盖层与遮罩 |

### 3. 保留的边界

- 真实窗口验收在 Windows 11；macOS 系统边框 / 字体 / 快捷键、屏幕阅读器人工审计未重做。
- 拖拽调宽沿用原实现与既有测试；本轮真实窗口实际验证的是默认 240、保存宽度不强制覆盖、折叠恢复与
  keyboard roving focus。compact 原生的最小屏幕宽度受系统最小窗口约束，真实内容区为 944×561。
- 本轮代码、文档与证据都在工作树中，**未提交、未重新发布**；当前分支仍基于 `v0.0.43-alpha.9`。

## 七、后续反馈四项验收（2026-12-25）

本轮处理四项日常体验反馈：**知识库下拉显式切换、齿轮设置、页面树前缀类型图标、去常驻版本号与统一通知
中心**。实现 / 使用说明见 [Shell README](README.md#后续反馈四项2026-12-25已落地) 与
[通知中心开发说明](../../../notifications.md)。

### 1. 自动检查

| 检查 | 结果 |
| --- | --- |
| Prettier / ESLint `--max-warnings=0` | 修改的 TS / TSX 与组件测试通过。 |
| `pnpm typecheck` + 主进程 `tsc --noEmit -p packages/main/tsconfig.json` | 全部通过。 |
| 最终全量 `pnpm test` | **253 个文件通过、1 个跳过（254）；2232 项通过、7 项跳过（2239）**，exit 0，275.90 s。 |
| 最终 `pnpm build` / 主进程语法 | 生产构建通过（10.32 s）；`node --check out/main/index.js` 通过。 |
| 最终打包级本地冒烟 | **272 / 272**，exit 0，应用版本 `0.0.43-alpha.9`；使用隔离 smoke 临时库与临时 profile。 |

新增 / 扩充的针对性回归合计覆盖：

- `vault-switcher.test.tsx`：首次点击只打开菜单并读取 `vault:listRecent`，无 `vault:close/open`；当前项只收起；
  只有显式点另一项才调用 `vault:open`；新建入口由应用壳打开创建页；方向键 / Home / End / Escape；
  新建页可直接进入并返回；齿轮图标为 `lucide-settings` 而非旧滑杆。
- `page-tree-ui.test.tsx`：原生块页面用 `lucide-file-pen-line`、Markdown 源码页面用
  `lucide-file-code-corner` 前缀图标，DOCX 仍用自身图标；行文本没有「块」「MD」或隐藏后的后缀。
- `notification-center.test.ts`（主进程）：发布规范化、同 `dedupeKey` 去重、最近 50 条上限、已读 / 全部已读 /
  移除 / 清空、持久化再读与坏条目过滤；更新器事件仅在可用 / 已下载时映射 `update` 通知，中英文成文。
- `notifications-center.test.tsx`（渲染层）：空态、打开面板 / Escape / 关闭焦点返回；更新 toast、
  查看更新 → 已读并打开更新设置；模块统一发布不同来源；全部已读、清空；启动恢复未读更新仍弹 toast 而普通
  未读只亮铃铛徽标。
- `ipc-registrar.test.ts`：全部通道无遗漏注册；`notifications:publish/list/markRead/dismiss` 经真实 IPC
  registrar 校验、持久化并广播 `notifications:changed`；畸形通知 payload 返回 `IPC_PAYLOAD_INVALID`。
- `tab-store.test.ts` 与 `guided-tour.test.tsx`：切库清空上一库 Tab / 瞬时提示；`guideCompleted=true` 从仓库
  布局恢复并关闭旧 Tour，不再被初始 UI 瞬时值反向写回 false。

### 2. 真实 Electron（Windows 11，隔离验收库，主题「雾蓝」）

原生窗口外框 1440×900，实际内容区 **1424×861**。原库 `relay-review-vault` 与临时副本
`relay-review-vault-two` 都只在 `.scratch/desktop-ux-overhaul/`，不是用户资料。以下均来自真实运行窗口。

| 项目 | 实测结果 |
| --- | --- |
| 顶栏与设置图标 | 知识库按钮 x=192.59 / y=9 / 147.02×28；设置按钮 SVG class 为 `lucide lucide-settings size-4`，aria-label「打开设置」。状态栏 innerText 仅含库名、Git 状态、索引状态、主题「雾蓝」，**不再含版本号**；欢迎页标题下只显示库名，不含 `v0.0.43-alpha.9`。 |
| 树行类型 | 通过 `fs:createNote(format:'markdown')` 在临时库创建一篇源码验收页。树行原生块「决策记录」「知识工作流」显示 `data-format=native-block` 与 `lucide-file-pen-line`（aria「块编辑页面」），文本精确为名称，无「块」；Markdown 行 `data-format=markdown` 与 `lucide-file-code-corner`（aria「Markdown 源码页面」），文本为「验收 Markdown 源码页」，无「MD」；没有为后缀另加文字节点。 |
| 下拉仅打开 | 点击 `vault-switcher-toggle` 前工作区在、无 onboarding、`aria-expanded=false`、库名 `relay-review-vault`。点击后下拉菜单 `role=menu` 位于 x=192.59 / y=44 / 360×180.59，仍停留 `relay-review-vault`、工作区仍在、无 onboarding。两项为 `relay-review-vault`（aria-checked=true，「当前」勾选）与 `relay-review-vault-two`（false）；底部「新建知识库…」；当前项获得焦点。 |
| 新建知识库页 | 先打开「决策记录」，真实 Tab 为「欢迎 / 决策记录」。从下拉点新建后进入 `onboarding`，标题「新建知识库」，有 `vault-name-input` 与 `create-vault-button`，返回按钮 aria「返回当前知识库」。点返回后仍为 `relay-review-vault`，「欢迎 / 决策记录」保留且「决策记录」仍激活；没有关闭或新建库。 |
| 显式切换到第二库 | 在下拉中点击 `relay-review-vault-two` 后，顶栏库名切为 `relay-review-vault-two`，主题仍雾蓝、侧栏仍 240、主题 / 通知设置保持。树只包含第二库三项（「第二个知识库验收页」「决策记录」「知识工作流」）；主区欢迎页显示第二库名；旧库创建的「验收 Markdown 源码页」不再出现。Tab 已重置为第二库自己的单一「欢迎」；第二库引导配置被正确读回，不再重弹上一库已完成的 Tour。 |
| 统一渠道投递更新通知 | dev 模式不启用真实自动更新；验收经公开的 `window.nexnote.invoke('notifications:publish', …)` 发布一条 `severity:'update'` 合成验收通知。主进程返回持久化记录与 UUID；右下角出现 `role=status` 浮层 x=1074 / y=729.375 / 340×99.625 / bottom=829，文字含「发现新版本 0.0.44」、正文与「查看更新 →」；铃铛 aria-label 为「打开通知 · 1 条未读通知」，徽标「1」。没有常驻版本号或其他右下角常驻弹窗。 |
| 通知中心与多来源 | 点铃铛打开 `role=dialog` 面板，固定在右下 x=1054 / y=599.98 / 360×227.02 / right=1414 / bottom=827，z-index 60，焦点进入面板，toast 收起不重叠。通过同一 IPC 再发布 `source:'plugins', severity:'success'`，面板即时显示两条：最新「插件已启用」来源「插件」，以及「发现新版本 0.0.44」来源「应用更新」带「查看更新 →」；两者均有未读圆点与本地化时间，铃铛「2 条未读通知」，无横向溢出。 |
| 通知动作与清理 | 点击更新条目的动作后，面板关闭；`notifications:list` 显示更新项 `readAt` 非空、插件项仍未读，铃铛变「1 条未读通知」；活动 Tab 为「设置」，真实渲染 `update-settings`（应用更新 / 更新通道 / 检查更新等）。再从面板清空：列表持久化为 0，空态出现，清空按钮消失，aria 回到「打开通知」。验收合成通知已全部清除，不留在交付窗口。 |

验收截图（原生窗口内容区 1424×861）：

| 文件 | 状态 |
| --- | --- |
| [vault-dropdown.png](evidence/feedback-2026-12-25/vault-dropdown.png) | 当前库 / 第二库列表、新建入口、齿轮设置、树前缀图标、无版本号状态栏 |
| [new-vault-page.png](evidence/feedback-2026-12-25/new-vault-page.png) | 从已打开工作区直达的「新建知识库」创建表单 |
| [update-toast.png](evidence/feedback-2026-12-25/update-toast.png) | 合成更新通知经统一渠道到达右下角，铃铛显示未读徽标；图中版本仅验收 fixture，不是实际发布 |
| [notification-center.png](evidence/feedback-2026-12-25/notification-center.png) | 统一通知中心：更新通知 + 插件模块通知进入同一收件箱 |
| [final-wide.png](evidence/feedback-2026-12-25/final-wide.png) | 最终留在桌面的雾蓝宽屏：普通页、三类前缀图标、齿轮与无未读徽标的铃铛，无版本号 / 无合成通知 |

### 3. 边界与状态

- 真实 dev 模式不能对生产发布 feed 做端到端更新下载；自动投递映射 `available` / `downloaded` 由主进程单测
  覆盖。界面验收用同一主进程 IPC 注入合成更新通知，不改网络 / 更新业务语义，验收后已清空并由
  `nexnote-app.json` 持久化确认。
- 切库修复后再次冷启动并往返 `relay-review-vault → relay-review-vault-two → relay-review-vault`：三次均
  `tour=false`、无遮罩；两库磁盘配置最终均 `guideCompleted=true`、240 px、pages、Dock 可见；`nexnote-app.json`
  通知数 0。最终窗口留在第一个库的「决策记录」，铃铛 aria 为「打开通知」且无浮层 / 面板。
- 通知 toast / 面板在 Windows 11 Chromium 真实渲染与组件测试中验证；macOS 系统界面、读屏器人工验收不在本轮。
- 全部本轮与上一轮反馈修复仍在工作树中，**未提交、未重新发布**；HEAD 仍为 `d8b1ef5`（`0.0.43-alpha.9`）。

## 八、三区页签风格一致性验收（2026-12-25）

用户以左侧 A1 页签为例追问中间文档页签与右侧 Dock 页签是否也应一致。结论是应当一致：三处已共享
`nx-paper-tab` / `nx-paper-tabs-head`，设计说明与截图见
[Shell README 的三区页签统一](README.md#三区页签统一2026-12-25-补充)。

### 1. 自动检查

| 检查 | 结果 |
| --- | --- |
| Prettier / ESLint `--max-warnings=0` | 修改的 TS / TSX、新增 Dock 测试与冒烟通过。 |
| `pnpm typecheck` | 6 个工作区项目通过。 |
| 针对性回归 | 9 个文件 / 42 项通过；新增 `dock-tabs.test.tsx`，并在 sidebar / dock / tabstrip 测试中断言公共纸签类、选中态、roving tabindex 与原有交互。 |
| 最终全量 `pnpm test` | **254 个文件通过、1 个跳过（255）；2234 项通过、7 项跳过（2241）**，exit 0，276.09 s。 |
| 最终 `pnpm build` / 主进程语法 | 生产构建通过（10.23 s）；`node --check out/main/index.js` 通过。 |
| 最终打包级本地冒烟 | **273 / 273**，exit 0，版本 `0.0.43-alpha.9`；新增一项真实 Chromium 三区纸签 computed-style 对齐检查。 |

### 2. 真实 Electron（Windows 11，内容区 1424×861，实时主题鼠尾草）

| 项目 | 实测结果 |
| --- | --- |
| 三条页签栏 | `.nx-sidebar-head` x=0 / w=239、`.nx-main-tab-row` x=243.5 / w=837、`.nx-dock-head` x=1085 / w=339；三者 y=47 / h=40 / bottom=87，`background-color` 同为 `rgb(232,238,223)`，底边同为 1 px `rgb(211,223,204)`。右 Dock 头从旧 41 px 收为 40 px，正文起点同为 y=87。 |
| 三个激活纸签 | 侧栏 `.nx-sidebar-tab.is-active`、文档 `.nx-doc-tab.is-active`、Dock `.nx-dock-tab.is-active` 均带 `nx-paper-tab is-active`；各 h=34 / y=53 / bottom=87，圆角同为 `8px 8px 0 0`，字号 11 px / 字重 700，边框 `1px solid rgb(211,223,204)` 且 bottom none，`::after=none`。三者 `background-image` 均为同一 `linear-gradient(...)`：鼠尾草强调色 8% mix 到 `rgb(249,251,245)` 的 72%，`box-shadow` 同为 `rgba(27,49,32,.07) 0 -1px 2px` + 同一 inset 高光。 |
| 未激活与控件 | 三处未激活页签同为透明底、`rgb(89,110,89)` 次要文字、字重 400、同 34 px 纸签轮廓。左侧折叠、中文档新建 `+`、右 Dock 折叠均为 30×30 / 圆角 6 / y=51.5 的居中幽灵按钮，悬停共用半透明亮面。 |
| Dock 行为 | 实际点击「版本时间线」后选中态切换到 `.nx-dock-tab.is-active` 并显示该面板；再点 AI 对话恢复。组件测试覆盖点击、方向键、折叠及 DOM 消失。 |
| 文档交互不回归 | 临时新建一个未命名 Tab 后真实派发拖拽：`dragstart` → 目标右半 `dragover` 时 `data-drop-indicator=after`，事件已 `preventDefault`；`::before` 是高 2 px、右偏移 -3 px、鼠尾草强调色 `rgb(49,101,68)` 的独立插入线，不占用纸签边框。`dragend` 清空拖拽态与指示；关闭临时 Tab 后恢复原单一「欢迎」Tab。 |
| 视觉复核 | 当前实时窗口（鼠尾草亮色）已截图；三处纸签栏的水平线贯通至同一 y=87，左右纸签宽度自适应各区域内容，激活态淡晕一致，中间保留图标 / 关闭占位，右侧保持三页签与折叠间距。 |

实现截图：[三区 A1 淡晕纸签实拍](evidence/tab-consistency-2026-12-25/paper-tabs-sage.png)。

### 3. 边界与状态

- 真实采样使用用户当前选中的鼠尾草亮色；其他主题复用同一 `--nx-accent` / `--nx-bg-elevated` /
  `--nx-line` 令牌，主题目录测试通过，未逐一在真实窗口重拍 12 套主题。
- 中文档页签宽度可变且保留图标、关闭与 DnD；右 Dock 保留自身三面板语义。共用的是表面、状态与控件语言，
  不是把三类功能压成同一种布局。
- 本轮仍是工作树改动，**未提交、未重新发布**；未改写或回退用户正在编辑的仓库内容、主题选择。

## 九、第二轮五项体验反馈验收（2026-12-25）

> **2026-12-28 后续修订**：以下保留当时的实现与验收记录。根据用户最新验收意见，放大图层里的
> 「打开完整图谱」次级入口已经移除；仅命令面板的完整图谱命令仍保留。当前状态与验证见第十一节。

本轮逐项处理：反向链接页签改名「链接」、齿轮再次点击关闭设置、图谱默认适应与大图查看、页签 icon 与文案
对齐中线的取舍、移除左下重复知识库名。设计说明与截图见
[Shell README 的第二轮五项体验修正](README.md#第二轮五项体验修正2026-12-25已落地)。

### 1. 自动检查

| 检查 | 结果 |
| --- | --- |
| Prettier / ESLint `--max-warnings=0` | 修改的 TS / TSX、新增图谱控制测试与冒烟通过。 |
| `pnpm typecheck` | 6 个工作区项目通过。 |
| 针对性回归 | 6 个相关文件 / 33 项通过；另有纸签、主题与通知等前置回归通过。 |
| 最终全量 `pnpm test` | **255 个文件通过、1 个跳过（256）；2238 项通过、7 项跳过（2245）**，exit 0，274.62 s。 |
| 最终 `pnpm build` / 主进程语法 | 生产构建通过（10.16 s）；`node --check out/main/index.js` 通过。 |
| 最终打包级本地冒烟 | **273 / 273**，exit 0，应用版本 `0.0.43-alpha.9`；旧「状态栏显示 vault 根名」已反转为明确断言左下没有 `status-vault` 与库名。 |

新增 / 扩展覆盖：

- `sidebar-settings-navigation.test.tsx`（5 项）：原入口测试保留；新增激活态二次点击关闭并回到「欢迎」，
  打开 / 关闭时 `aria-label` / `title` 在「打开设置 / 关闭设置」间切换且 `aria-pressed` 同步；设置 Tab 存在
  但未激活时齿轮只重新激活、不重复创建。
- `graph-controls.test.tsx`（2 项，mock React Flow 实例）：局部图谱初始 fitView；跳数变化重新 fitView；
  手动「适应视图」使用平滑时长；放大打开 `role=dialog` / `aria-modal=true` 的大图层并保持同一邻域，
  大图层切跳数重新 fitView；Escape 关闭且焦点回到放大入口；次级入口打开并复用唯一图谱 Tab。
  全局图谱初始自动适应；手动适应；标签过滤条件变化触发重新取景。
- `sidebar-navigation-rail.test.tsx` / `desktop-i18n-migrated-modules.test.tsx` / `backlinks-badge.test.tsx`：
  中文「链接」与英文 `Links`、仍有 aria「N 条反向链接」，标题缩写不破坏角标与窄栏；状态栏子树不含库名。

### 2. 真实 Electron（Windows 11，内容区 1424×861，用户选择的鼠尾草亮色）

1. **链接页签无溢出**：打开有 1 条入链的页面后，第三个页签 `title=链接`、可见标签宽 22 px、宽 49.25 / 高 34；
   实际角标「1」缩放后宽 10.56，右边界约 x147.9，仍在页签右边界 x154.75 内。四个页签的
   `scrollWidth > clientWidth` 全为 false；面板仍说明「当前页面的入链」。英文文案 `Links` 由对应单测验证。
2. **齿轮真正开关设置**：初始按钮「打开设置」/ `aria-pressed=false`，Tab 只有「欢迎」。首次点击后新增并激活
   「设置」，按钮变「关闭设置」/ `aria-pressed=true` 且有 is-active 底色，设置内容实际渲染。再次点击后设置
   Tab 与设置内容从 DOM 消失，回到唯一「欢迎」且按钮恢复打开态。设置存在但非激活的重新激活路径由单测覆盖。
3. **图谱默认适应**：
   - 局部图谱：单节点时 zoom=1 合理；切到 2 跳后自动变成 `translate(-9.67396px,257.704px) scale(0.398249)`，
     2 个可见节点全部在 219.5×699 的窄侧栏画布内（节点范围 x28.75–210.75、y414.13–540.37；画布
     x9.75–229.25、y127.75–826.75）。`minZoom=0.08` 不再把视口卡在 0.5。工具条新增「适应视图」「放大查看」。
   - **放大查看选择弹出大图层**：保留当前局部邻域，1120×720 居中对话框（x152 / y70.5），z-index 80 的背景
     遮罩与阴影；`role=dialog aria-modal=true`，标题「局部图谱 · 2 页面」，打开后焦点进入对话框。
     大图层重排为 1120×680 并在 1118×667 画布内自动 fitView 到 zoom=0.947886，2 个节点全部落入边界。
     工具栏可切 1 / 2 跳、适应视图、打开完整图谱、关闭；内置缩放 +/- / fit 控件保留，支持滚轮缩放。
   - `Escape` 关闭后活动 Tab 仍是「知识工作流」，焦点准确回到 `graph-expand-view`（「放大查看」）。再次打开
     点「打开完整图谱」：大图层关闭，中间新增唯一激活的「知识图谱」Tab，显示完整 `GlobalGraphView`；
     再次调用只复用该 Tab（单测覆盖）。
   - 全局图谱：3 个示例节点自动 fit 为 `translate(16.3345px,95.4234px) scale(0.648131)`，节点范围
     x306.5–1017.5、y268.59–694.41，均在 x243.5–1080.5 / y126.5–836.5 的画布内。滚轮缩放后变为
     scale=0.831828；点击右上「适应视图」后 transform 精确恢复到初始 0.648131 取景，节点仍全部可见。
4. **icon 与文案共用中线**：调整前 Home SVG 盒高 12.25 px（y64.375–76.625），标题盒高 11 px（y65–76）；
   二者中心相同但体积不等。调整后文档页签 icon 与标题都为 14 px 高，均 y63.5–77.5、中心 y70.5
   （纸签外框 y53–87、含 1px 顶边后的内部内容轴）；`iconCenter-titleCenter=0`，均随 flex 中线居中。
   选择的是整行共享中线而非按每个 icon 形状单独挪动；放大的像素截图复核 Home 与中文墨迹亦居中。
5. **左下不再重复知识库**：实际状态栏子项只有左 Git 状态组、索引状态，以及右主题 / 通知；innerText 为
   `main / 同步受阻 / ●1 / 索引就绪 / 鼠尾草`，不含 `relay-review-vault`，DOM 无 `status-vault`；顶栏和
   欢迎页中央仍显示当前库名，知识库下拉行为不变。

实现截图（当前真实主题鼠尾草，含用户窗口内的样本数据）：

| 文件 | 状态 |
| --- | --- |
| [local-graph-fit.png](evidence/feedback-2026-12-25-round2/local-graph-fit.png) | 局部图谱 2 跳在侧栏自动缩放；同时可见「链接」标签、对齐后的文档页签、无库名的左下状态栏 |
| [local-graph-expanded.png](evidence/feedback-2026-12-25-round2/local-graph-expanded.png) | 放大查看：同邻域 1120×720 大图层、跳数 / 适应 / 完整图谱 / 关闭工具 |
| [global-graph-fit.png](evidence/feedback-2026-12-25-round2/global-graph-fit.png) | 从大图层「打开完整图谱」进入的中间 Tab，自动适应并显示「适应视图」 |
| [final-wide.png](evidence/feedback-2026-12-25-round2/final-wide.png) | 最终留在桌面的干净窗口：鼠尾草主题、链接短标签、齿轮、无左下图库名、无通知 / 图层遮挡 |

### 3. 边界与状态

- 自动适应在节点初始化后与数据快照变化时触发；拖拽节点 / 悬停高亮只改变交互态，不会反复重置用户的手动平移
  缩放。真实窗口核验了局部 1→2 跳与全局默认 / 滚轮后手动复位；过滤条件变化重取景以组件测试覆盖。
- 大图层保留同一中心与跳数，用 `Escape` / 关闭按钮返回；完整图谱作为次级入口仍可在中间 Tab 中长期查看。
  大图层提供了初始焦点与 Escape 焦点归还，但未做完整焦点陷阱 / 读屏器人工认证。
- 真实截图与量测在用户当前鼠尾草亮色上完成；其他主题继续消费同一 `--nx-*` 令牌，未逐一重拍 12 套主题。
- 代码、文档与证据仍在工作树中，**未提交、未重新发布**；用户主题选择与已保存的仓库正文未被回退或覆盖。

## 十、原生块文档标题折叠补修验收（2026-12-25）

用户反馈 Markdown 文档的标题折叠已经可用，但原生块文档的折叠仍无法实际使用。验收发现块文档里的普通 H1/H2
没有折叠箭头，当前章节、目录全部折叠等命令也没有效果：折叠内核只收集显式折叠列表 / 折叠标题，普通标题被
当作静态块。这不只是入口不明显，而是普通块文档标题根本没有接入章节折叠。

### 1. 补修内容

- 普通顶层 H1–H6 按标题级别形成章节：章节在下一同级或更高级标题处结束；最后标题后的纯空尾段不算内容。
  光标位于章节内时，当前章节命令取最深标题；两种文档都可使用折叠到 H1/H2/H3。标题之间和与显式折叠容器
  可嵌套共存；被祖先遮住的标题不再显示独立箭头。
- 标题箭头复用现有宿主级 gutter overlay，并按普通标题自身的 DOM 盒定位（不再误取标题的
  `firstElementChild`）。固定视口、隐藏区块、键盘焦点与 `aria-expanded` 均由同一套现有控件处理。
- 显式折叠列表 / 折叠标题保持原语义。菜单文案按对象区分「折叠章节」与「收起折叠块」。
- 折叠、查找展开、目录跳转只改插件 / 选区状态，不写正文与 sidecar，不进入撤销历史。同步将 TipTap 默认
  `trailingNode` 替换为 `SelectionSafeTrailingNode`：只有真实文档变更后才补可编辑尾段，选区事务不再追加空段落。

### 2. 自动检查

| 检查 | 结果 |
| --- | --- |
| Prettier / ESLint `--max-warnings=0` / `pnpm typecheck` | 修改的 kernel、renderer 文件与新增测试 / smoke 全部通过。 |
| 折叠与查找相关定向测试 | 7 个文件 / **67 项通过**；覆盖普通标题与显式折叠共存、当前章节、全部 / 按层级折叠、gutter 箭头、目录按钮、查找祖先展开、目标自身折叠保留、本机记忆与无保存。 |
| 最终全量 `pnpm test` | **256 个文件通过、1 个跳过（257）；2246 项通过、7 项跳过（2253）**，exit 0，277.11 s。 |
| 最终 `pnpm build` / 主进程语法 | 生产构建通过（11.10 s）；`node --check out/main/index.js` 通过。 |
| 最终打包级本地冒烟 | **275 / 275**，exit 0，版本 `0.0.43-alpha.9`。新增两项通过：「原生块文档普通标题显示折叠章节箭头」`true`；「块文档普通标题箭头可收起 / 展开章节且不改原文」`true`。 |

新增 / 扩展回归重点：

- `packages/kernel/tests/fold.test.ts`：普通顶层章节按标题级别折叠、嵌套标题状态保留、显式 toggle 兼容；
  折叠与仅移动选区不追加尾段，真实文档编辑仍按原行为补可编辑尾段。
- `packages/renderer/tests/block-heading-fold.test.ts`（5 项）：通过活动 tab 注册真实内核，覆盖当前章节 /
  展开 / 按层级 / 全部切换；真实 gutter 为 4 个标题出箭头并在折叠后移除被遮蔽的箭头；悬浮目录全部折叠 /
  展开；查找仅展开遮蔽目标的祖先；同一 blockId 重开本机恢复。所有折叠文档断言 `getMarkdown()` 未变、
  `hasPendingSave()` 为 false。
- `packages/renderer/tests/editor-interactions.test.ts`：普通标题显示「展开章节」，显式折叠块仍显示
  「展开折叠块」。既有 Markdown 折叠、源码 / 预览、显式 toggle、查找与全量套件保持通过。

### 3. 真实 Electron 验收（2026-12-25，Windows 11，窗口内容 1424×861，鼠尾草亮色）

对象为验收知识库内用户正在编辑的原生块文档「如何写出可复用的决策记录」：

1. **修复前**：有 H1 与 H2，但 `collectFoldHeadings` 对应的 `.nexnote-fold-overlay__toggle` 为 **0**，
   无 `.nexnote-toggle`、无折叠箭头；文档完整可见。
2. **修复后首次加载**：出现 **2** 个普通标题控件，ID `hywa3r11` / `5hggqu13`，都是 `kind=heading`、
   `aria-label=折叠章节`、`aria-expanded=true`；输入框中的 H1 / H2 文本和次序不变。
3. **点击 H2 箭头**：目标按钮变为 `collapsed / aria-expanded=false / aria-label=展开章节`；5 个属于该 H2
   章节的块加上 `nexnote-fold-hidden`（含列表、正文与空段），H1 仍保持展开。截图可见 H2 下正文消失、
   H1 和后续同级标题边界保留。文件 SHA-256 在操作前后相同：
   `DF2FCB6B30870627A4AA5583DA21FF03E5C020BCE97F9B51F765B4F29D074585`；保存指示仍为「已保存」。
4. **目录全部折叠 / 展开**：悬浮目录列出「如何写出可复用的决策记录」「最小结构」2 项，点全部折叠后
   状态为 `hywa3r11=collapsed`、7 个顶层内容被遮蔽，DOM 只剩仍可见的 H1 箭头；点全部展开清除全部
   `.nexnote-fold-hidden`，两条标题按钮均 `expanded`，`localStorage` 折叠记忆中无残留。文件 SHA-256 未变。
5. **目录跳转到被遮蔽标题**：全部折叠后点击目录「最小结构」，H1 祖先自动展开而 H2 仍保持
   `expanded=false`（5 个隐藏块）；标题文字被选中，页面定位可见；文件字节与保存状态不变。这验证了
   「只展开祖先、保留目标自身折叠」的语义。
6. **恢复与最终窗口**：全部展开后关闭悬浮目录，保存状态仍为「已保存」；重新启动最终 dev 窗口、保留
   用户鼠尾草主题 / 仓库 / Dock 可见布局并打开同一文档，仍有 2 个普通标题箭头、0 个隐藏块、无 toast /
   对话框 / 横向溢出。原始文档的 SHA-256 仍为上述值，用户此前写的 5 条反馈原文均保留。

| 文件 | 内容 |
| --- | --- |
| [01-before-no-arrows.png](evidence/block-heading-fold-2026-12-25/01-before-no-arrows.png) | 修复前同一块文档：H1/H2 无折叠箭头，无法使用块折叠 |
| [02-heading-arrows.png](evidence/block-heading-fold-2026-12-25/02-heading-arrows.png) | 修复后普通 H1/H2 左侧出现折叠箭头 |
| [03-h2-folded.png](evidence/block-heading-fold-2026-12-25/03-h2-folded.png) | 点 H2 后仅该 H2 章节正文隐藏，H1 仍展开 |
| [04-outline-all-collapsed.png](evidence/block-heading-fold-2026-12-25/04-outline-all-collapsed.png) | 悬浮目录「全部折叠」：全部普通标题折叠 |
| [05-outline-target-stays-folded.png](evidence/block-heading-fold-2026-12-25/05-outline-target-stays-folded.png) | 点被遮蔽的 H2：H1 祖先展开、H2 保持折叠 |
| [06-restored.png](evidence/block-heading-fold-2026-12-25/06-restored.png) | 全部展开、关闭目录、恢复完整正文的干净状态 |
| [07-final-window.png](evidence/block-heading-fold-2026-12-25/07-final-window.png) | 重新启动的最终窗口，保留用户主题、Dock 布局与文档 |

### 4. 边界与状态

- 普通标题折叠只处理块文档顶层 H1–H6；显式折叠列表 / 折叠标题内部的标题继续服从其容器语义，不重复管理。
- 自动折叠与命令覆盖由实际内核 + gutter / 目录组件测试证明；真实窗口核验了直接箭头、全部折叠 / 展开、
  目录点击展开祖先及重启加载。查找祖先 reveal、`foldToLevel` 和更深层嵌套组合以单元测试为准。
- 本机记忆按稳定 blockId；当前真实窗口最终为全展开，`localStorage` 无块折叠残留，避免把验收动作留给用户。
- 本轮仍是工作树改动，**未提交、未重新发布**；未覆盖用户正在编辑的正文。

## 十一、图谱放大图层精简验收（2026-12-28）

用户确认放大后的局部图谱已经足够观察，不需要再从该层通过 Tab 打开完整图谱。本轮仅移除该次级入口，不回退
放大图层本身，也不删除完整的全局知识图谱视图。

### 1. 变更与自动检查

- `LocalGraphPanel` 的大图层标题栏删除 `graph-expanded-open-full` 按钮、`ExternalLink` 图标与
  `openGraphView` 调用；大图层保留 1 / 2 跳、适应视图、React Flow 内置缩放 / 适应和关闭 / Escape / 遮罩。
  同步清理中英文未再使用的 `sidebar.graph.openFull` 文案；命令面板的完整图谱命令及 `openGraphView`
  的 Tab 复用逻辑保持不变。
- `graph-controls.test.tsx` 更新为断言放大图层内没有 `graph-expanded-open-full`、不出现「打开完整图谱」
  文案，并确认打开放大图层不会产生或激活 `kind=graph` Tab；其余 fitView、跳数切换、Escape 与焦点归还
  断言保留。

| 检查 | 结果 |
| --- | --- |
| Prettier / ESLint `--max-warnings=0` | 修改的 graph、i18n 与测试文件通过。 |
| `pnpm typecheck` | 6 个工作区项目通过。 |
| 针对性回归 | `graph-controls`、`message-catalog`、`commands-builtin` 三个文件 / **14 项通过**；含超时排查重跑共 3 个文件 / 29 项通过。 |
| 最终全量 `pnpm test` | **256 个文件通过、1 个跳过（257）；2246 项通过、7 项跳过（2253）**，exit 0，310.10 s。 |
| 最终 `pnpm build` / 主进程语法 | 生产构建通过（12.23 s）；`node --check out/main/index.js` 通过。 |
| 最终打包级本地冒烟 | **275 / 275**，exit 0，版本 `0.0.43-alpha.9`。 |

全量首次运行出现一次 `editor-toolbar-entries.test.tsx` 的 `afterEach` 卸载 10 秒超时；该文件与图谱改动无关，
单文件重跑 19 项及全量重跑均通过，因此按偶发并行负载波动处理。

### 2. 真实 Electron 验收（2026-12-28，内容区 1424×861，鼠尾草亮色）

在正在运行的验收窗口中打开「知识工作流」，侧栏选「图谱」并切到 2 跳，点击「放大查看」：

- 弹出 `role=dialog` / 标题「局部图谱 · 2 页面」，2 个节点，zoom=`0.947886`，auto-fit 仍生效。
- 标题栏和整个对话框的按钮只剩 `expanded-graph-hops-1`、`expanded-graph-hops-2`、`expanded-graph-fit`、
  `graph-expanded-close` 以及 React Flow 内置 `Zoom In` / `Zoom Out` / `Fit View`。
  `dialog.querySelector('[data-testid="graph-expanded-open-full"]')` 为 `null`，对话框文本不含「打开完整图谱」。
- 放大图层打开前后活动 Tab 都是「知识工作流」，`kind=graph` Tab 数为 **0**；未再出现把局部观察转到
  中间图谱 Tab 的路径。放大层原有的跳数 / 适应 / 关闭 / 节点查看能力仍可操作。

完成全量重跑、最终构建与 275/275 冒烟后，重新启动的 dev 窗口再次打开同一局部图谱，结果一致。

证据：[最终构建的放大图层](evidence/graph-expanded-clean-2026-12-28/final-expanded-no-full.png) ·
[控制列表与活动 Tab 实测 JSON](evidence/graph-expanded-clean-2026-12-28/final-expanded-no-full.json)。

### 3. 边界与状态

- 只删除放大图层里的「打开完整图谱」次级入口；命令面板中的完整图谱命令仍保留，便于需要全局视角时显式打开。
- 历史截图 [local-graph-expanded.png](evidence/feedback-2026-12-25-round2/local-graph-expanded.png) 中仍能看到
  被移除的旧按钮，属于第九节当时的记录；当前实现以本节的 `expanded-no-full.png` 为准。
- 本轮仍为工作树改动，**未提交、未重新发布**；未修改用户文档、主题或验收数据。

## 十二、目录栏新建菜单首项补正验收（2026-12-28）

用户反馈目录栏搜索框旁的 `+`：`hover` 菜单应把默认的块文档作为第一项直接展示，不能要求用户预先知道
点击 `+` 的默认逻辑。此前的菜单只有 Markdown / XLSX / XMind / 新建文件夹四项，默认块文档只在按钮点击
处理器里，确实不可发现。

### 1. 补正内容与自动检查

- `NewNoteMenu` 的 `ITEMS` 第一项改为 `new-note-block`，带 `FilePenLine` 图标、`新建块文档` 标签和
  `所见即所得的块编辑体验（默认）` 说明；其后保留 Markdown、空白 XLSX、空白 XMind、新建文件夹。
- 点击 `+` 仍直接新建与首项相同的原生块文档；悬停 / 键盘聚焦立即展开完整五项链路。按钮的
  `aria-label` 改为「新建块文档」，`title` 与中英文 `hoverHint` 说明默认与悬停查看全部，菜单
  `aria-label` 改为「新建选项」（英文 `New options`）。
- 先以旧行为建立红灯：旧菜单只有 4 项、第一项为 Markdown、英文缺少块文档项，三个新增断言均失败；
  补正后 `new-note-menu.test.tsx` 8 项全绿。新增覆盖五个菜单项的精确顺序、首项含「默认」、点击悬停菜单
  首项与点击 `+` 产生相同 `format: native-block` payload，以及英文菜单含首项且无中文残留。

| 检查 | 结果 |
| --- | --- |
| Prettier / ESLint `--max-warnings=0` | 修改的 `NewNoteMenu`、i18n 与菜单测试通过。 |
| `pnpm typecheck` | 6 个工作区项目通过。 |
| 针对性回归 | `new-note-menu.test.tsx`（8 项）+ `message-catalog.test.ts`（8 项）= **16 项通过**。 |
| 最终全量 `pnpm test` | **256 个文件通过、1 个跳过（257）；2247 项通过、7 项跳过（2254）**，exit 0，312.72 s。 |
| 最终 `pnpm build` / 主进程语法 | 生产构建通过（12.73 s）；`node --check out/main/index.js` 通过。 |
| 最终打包级本地冒烟 | **275 / 275**，exit 0，版本 `0.0.43-alpha.9`。 |

### 2. 真实 Electron 验收（2026-12-28，内容区 1424×861，鼠尾草亮色）

在验收窗口的页面树欢迎页用 CDP `Input.dispatchMouseEvent` 执行真实鼠标移动（先移开、再移到 `+` 中心
`x=218 / y=108`），未点击、未聚焦：

- 触发按钮 `aria-expanded=true` 且 `document.activeElement !== trigger`，证明是纯悬停打开；
  aria-label 为「新建块文档」，title 为「默认新建块文档；悬停查看全部新建选项」。
- 菜单 `role=menu` / `aria-label=新建选项` 出现在 x=20.25 / y=120.25，宽 210 / 高 238.25，完整落在
  1424×861 窗口内。指针离开后收起、键盘聚焦和方向键路径继续由同一组件测试覆盖。
- 菜单恰为 **5 项**，顺序为 `new-note-block` → `new-note-markdown` → `new-note-xlsx` →
  `new-note-xmind` → `new-note-folder`。第一项文字是「新建块文档」及「所见即所得的块编辑体验（默认）」，
  `includesDefault=true`，第一项位置最高（top=124.75），无需点开或知道隐藏快捷键。
- 为避免向验收知识库写入测试页面，真实窗口只验证悬停展开与查看；首项点击和默认 `+` 的创建 payload、
  Tab 格式由上述组件测试验证。

证据：[五项菜单、默认块文档居首截图](evidence/new-note-hover-first-2026-12-28/hover-menu-block-first.png) ·
[真实鼠标悬停与菜单量测 JSON](evidence/new-note-hover-first-2026-12-28/hover-menu-block-first.json)。

### 3. 边界与状态

- 悬停、键盘聚焦打开同一完整菜单；`ArrowDown` 的首个焦点现在是块文档，后续方向键仍依次到 Markdown 等项。
- `+` 直接点击行为保持：它和悬停菜单首项都新建 `native-block` 文档，结果一致，不再是只有读代码才知道的规则。
- 验证结束后重启的 dev 窗口保持主题、仓库与用户文档；本轮改动仍在工作树，**未提交、未重新发布**。
