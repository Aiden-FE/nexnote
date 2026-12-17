---
status: accepted
---

# 品牌标识改为 Linked N，并统一生成平台素材

旧版标识由深靛蓝双层圆角方块与几何字母 N 构成，早期作为官网和打包占位图标使用，对“本地优先、双链与知识连接”的表达较弱。经过三套 SVG 方案对比，产品选择 A **「连页 N」**：保留 N 的即时识别，以暖白竖笔画表示笔记端点，以珊瑚斜线表示两者之间的链接，深靛蓝底提供应用图标所需的稳定轮廓。

## Considered Options

- **A 连页 N**：保留 N 的识别，同时用斜线承担链接语义；16px 仍清晰，favicon、桌面图标、iOS 图标和深色页眉可共用一套几何。选定。
- **B 展开书页**：编辑气质和暖珊瑚底更鲜明，但 16px 时书页细节丢失，且与产品名称中的 N 没有直接联系。否决。
- **C 节点 N**：对知识图谱与 AI 叙事更直接，但小尺寸节点容易合并，科技品牌中同类语言较常见。否决。

## Decision

- 品牌色固定为 Indigo `#24235E`、Cream `#FFF8EA`、Coral `#F4774F`、Ink `#1A1A1F`；文字标使用 Manrope Bold 并转为轮廓路径。
- 唯一生成入口为 `pnpm brand:generate`（`scripts/generate-icon.mjs`）。脚本从同一组几何参数写入 `docs/brand/source/`，再生成官网、桌面端和 iOS 所需素材，避免 SVG、favicon 与安装包图标发生漂移。
- 桌面与网站使用带透明圆角的 `mark.svg`；iOS AppIcon 使用无 Alpha 的全出血 `app-icon.svg`，交由系统裁切圆角；深底使用 `mark-reverse.svg` 与 `lockup-horizontal-reverse.svg`。
- 官网 `/brand/mark.svg`、`/brand/wordmark.svg`、favicon、OG、`build/icon.*`、iOS `AppIcon.appiconset` 与启动图全部由脚本生成。桌面欢迎页的旧式字母 N 方块改为同几何的 `BrandMark` 组件。
- 旧版 `mark.svg`、`wordmark.svg`、`favicon.svg`、`og.svg` 已逐字节归档到 `docs/brand/legacy/website/`；三套候选保留在 `docs/brand/logo-proposals/` 作为评审记录。

## Consequences

- SVG 仍是可编辑矢量源，但禁止单独改某个平台 PNG/ICO/ICNS；变更品牌源后必须运行 `pnpm brand:generate` 并提交全部生成物。
- 每次重新生成都会覆盖 `docs/brand/source/`、`apps/website/public/` 中的品牌文件、`build/icon.*`、iOS AppIcon 与 LaunchImage；`docs/brand/legacy/` 不在生成范围内。
- 构建与发布仍沿用 `electron-builder.yml` 的 `build/icon.icns` / `build/icon.ico` / `build/icon.png` 路径，不新增运行时品牌依赖。
