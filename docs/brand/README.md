# NexNote 品牌资产

NexNote 当前使用 A 方案 **「连页 N / Linked N」**：深靛蓝圆角底上的暖白 N，斜线改为珊瑚色连接笔画，表达“两个笔记端点由链接相连”。

## 核心规范

| Token | 值 | 用途 |
| --- | --- | --- |
| Indigo | `#24235E` | 主底色、官网主色、主题色 |
| Cream | `#FFF8EA` | N 的竖笔画、深底文字与反白字标 |
| Coral | `#F4774F` | 连接斜线、强调点 |
| Ink | `#1A1A1F` | 浅底字标与单色标志 |

文字标使用 Manrope Bold，字体与 SIL OFL 1.1 许可位于 [`fonts/`](fonts/OFL.txt)。

## 唯一来源

所有正式素材由 `scripts/generate-icon.mjs` 从同一组几何参数生成。`docs/brand/source/` 是可直接使用的成品 SVG：

| 文件 | 用途 |
| --- | --- |
| `mark.svg` | 主图标：圆角应用图标、页眉、favicon 与桌面打包 |
| `app-icon.svg` | iOS 全出血方形图标，无透明边与圆角 |
| `mark-mono.svg` | 单色透明 N，用于印刷或受限色场景 |
| `mark-reverse.svg` | 深底反白 N，无底色方块 |
| `wordmark.svg` | 纯文字标，文字已转为轮廓路径 |
| `lockup-horizontal.svg` | 主图标 + 墨色文字标，用于页脚与横向品牌位 |
| `lockup-horizontal-reverse.svg` | 反白 N + 暖白文字标，用于深色背景 |
| `og.svg` | 1200 × 630 社交分享模板 |

所有文字标均为路径，不依赖查看端安装字体。

## 重新生成

```sh
pnpm brand:generate
```

脚本会同步生成或覆盖：

- `docs/brand/source/*.svg`
- `apps/website/public/brand/mark.svg`、`wordmark.svg`
- 官网 `favicon.svg`、`favicon.png`、`favicon.ico`、`apple-touch-icon.png`、`og.svg`、`og.png`
- `build/icon.png`、`linux-icon.png`、`icon.ico`（7 个尺寸）、`icon.icns`（16–1024px PNG 分块）
- iOS `AppIcon.appiconset` 全部尺寸，以及 168 / 336 / 504px 启动图

不要手工编辑生成后的平台副本；修改品牌几何、配色或排版后重新运行脚本。

## 使用规则

- 20px 以上优先使用有底色的 `mark.svg`；12–16px 场景保持原比例和圆角。
- 深色表面使用 `mark-reverse.svg` 或 `lockup-horizontal-reverse.svg`，不要给已有底色方块再加描边。
- 仅单色输出使用 `mark-mono.svg`；不要改变斜线与竖线的颜色关系来制造第二套强调色。
- 标志周围至少保留 N 笔画宽度四分之一的空白；不要拉伸、旋转、裁切或添加阴影。
- 桌面欢迎页使用同一几何的 `BrandMark` 组件；它与 `docs/brand/source/mark.svg` 同步维护。

## 归档与评审记录

- 原版 SVG 逐字节保存在 [`legacy/website/`](legacy/website/mark.svg)，不得删除或覆盖。
- 三套候选与对比页保留在 [`logo-proposals/`](logo-proposals/README.md)，作为选型记录。
