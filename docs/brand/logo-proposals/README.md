# NexNote Logo 提案（历史评审）

> 评审结论：采用 A「连页 N」。正式资产已迁移至 `docs/brand/source/`，由 `pnpm brand:generate` 生成；本目录作为方案对比记录保留。

本目录仅用于设计评审，尚未替换任何正式页面或打包素材。原版 Logo SVG 保持原样，并已逐字节归档到 `docs/brand/legacy/website/`。

## 查看方式

```sh
python -m http.server 4174 --bind 127.0.0.1 --directory docs/brand/logo-proposals
```

打开 `http://127.0.0.1:4174/preview.html`。也可以直接用浏览器打开任一 `.svg` 文件。

## 提案

| 方案 | 概念 | 优点 | 取舍 | 建议 |
| --- | --- | --- | --- | --- |
| A | 连页 N | 保留 N 的识别，珊瑚斜线表达连接；16px 仍清晰，适合全平台 | 仍以字母为核心，个性较克制 | 首推 |
| B | 展开书页 | 编辑与本地笔记语义最直观，暖珊瑚底辨识度高 | 不含 N；16px 时书页细节会丢失 | 次选，偏编辑品牌 |
| C | 节点 N | 直接把双链、知识图谱做成节点路径，浅底轻盈 | 小尺寸节点会合并，科技感较常见 | 偏图谱与 AI 叙事 |

### 文件

- `option-a-linked-n.svg` / `option-a-lockup.svg`
- `option-b-open-folio.svg` / `option-b-lockup.svg`
- `option-c-nexus-n.svg` / `option-c-lockup.svg`
- `preview.html` / `preview.css`：三案同屏对比、小尺寸与深浅背景检验
- `assets/Manrope-Bold.ttf` / `assets/OFL.txt`：预览与文字标使用的 Manrope，SIL OFL 1.1

## 当前未动内容

以下原版素材和所有引用保持不动，原版 SVG 归档位于 `docs/brand/legacy/website/`：

- `apps/website/public/brand/mark.svg`
- `apps/website/public/brand/wordmark.svg`
- `apps/website/public/favicon.svg`、`favicon.png`、`favicon.ico`
- `apps/website/public/og.svg`、`og.png`
- `build/icon.png`、`linux-icon.png`、`icon.ico`、`icon.icns`
- 移动端 `AppIcon.appiconset`

## 确认方向后

1. 保留 `docs/brand/legacy/` 中的原版 SVG，不覆盖、不删除。
2. 输出独立的 mark、wordmark、横版 lockup、单色版与反白版 SVG。
3. 从同一套 SVG 源生成 favicon、OG、桌面端 PNG / ICO / ICNS 与移动端 AppIcon。
4. 统一替换官网、桌面端、移动端与发布物料中的旧素材并执行构建检查。
