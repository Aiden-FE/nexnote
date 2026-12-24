# 05 · 品牌与资产约束记录

> **决策结果（2026-12-24）**：用户采纳 B · Relay「指挥台」；实际应用沿用正式 Linked N 资产与既有 Lucide /
> 应用图标语言，不重画、不裁切或重定品牌色。本文的品牌约束与资产来源同时适用于原型及选定后的实现；
> 真实 Electron 验收证据见 [README 实施结果](README.md#实施结果b--relay)。
>
> 范围：仅记录三套 Shell 评审原型实际使用的品牌资产、字体与图标来源。  
> 品牌规范依据：[docs/brand/README.md](../../../brand/README.md)。

## 品牌资产：只使用正式成品

没有重画 Logo，也没有为评审重定品牌色。`source/build.mjs` 从以下真实文件读取 SVG / TTF 字节并内嵌为
`data:` URI，因此 `index.html` 离线打开时仍展示正式资产。

| 正式资产 | 源文件 | 原型中的使用位置 |
| --- | --- | --- |
| Linked N 主标志 | [mark.svg](../../../brand/source/mark.svg) | 新知识库空态的小尺寸标志（亮色） |
| Linked N 反白标志 | [mark-reverse.svg](../../../brand/source/mark-reverse.svg) | 暗色空态；不额外加底块、描边或换色 |
| 横向锁定组合（墨色字标） | [lockup-horizontal.svg](../../../brand/source/lockup-horizontal.svg) | Folio / Studio 在亮色顶栏的左上品牌位 |
| 横向锁定组合（反白字标） | [lockup-horizontal-reverse.svg](../../../brand/source/lockup-horizontal-reverse.svg) | Folio / Studio 暗色顶栏；Relay 的深色命令条（亮暗主题都用反白组合） |
| 品牌几何与字体母源 | [docs/brand/source](../../../brand/source/)、[Manrope Bold](../../../brand/fonts/Manrope-Bold.ttf) | 字标已转曲；Manrope 只作为评审条“05”编号的字体资源，不替代产品 UI 字体 |

**使用检查**

- 比例不变、不拉伸、不旋转、不裁切；仅按比例显示为 24–26 px 高（空态 48 px）。
- Logo 周围保留安全空间；不叠加描边，不改斜线与竖线的品牌色关系。
- Relay 的顶栏在浅色主题仍是深靛蓝命令条，所以亮暗主题下都使用反白 lockup；这是表面语义，不改变 Logo 本身。
- 空态在暗色使用 `mark-reverse.svg`；在亮色使用 `mark.svg`，不把带底色的成品再放进有边框的装饰卡。
- 原型中唯一出现 `#24235E / #FFF8EA / #F4774F / #1A1A1F` 的地方是正式品牌 SVG 字节内；界面语义色是独立令牌，不冒充品牌色。
- 12 套主题只重写 UI 语义色并读取当前的解析明暗来选正式 lockup；不会给 Linked N 重上色、套滤镜或替换标志。
  暖纸 / 深海 / 梅酒等名称描述的是应用表面，不是新的品牌名称。

## 语义色与品牌色是两套角色

Tree 品牌色保持固定：Indigo `#24235E`、Cream `#FFF8EA`、Coral `#F4774F`、Ink `#1A1A1F`。
方向的 UI 色板只负责“主面 / 文字 / 强调 / 状态 / 焦点”，可随方向与主题变化：

| 方向 | 亮色强调 | 暗色强调 | 主要表面气质 |
| --- | --- | --- | --- |
| Folio | `#9d432d` 陶土，`#f2dfd3` 软底 | `#f09070` / `#453026` | 暖纸 `#fffdf8 / #fbf8f1`，暗色暖墨 `#292622 / #211f1c` |
| Relay | `#a34420` 烧橙，`#fff0e9` 软底 | `#ff9671` / `#3e2b29` | 冷瓷面 `#fafbfe / #eef1f7`，深靛 chrome `#17203c / #080e1c` |
| Studio | `#2f6b58` 松石绿，`#dcebe3` 软底 | `#89c6ab` / `#28453b` | 鼠尾草桌面 `#dce5dc`，纸页 `#fdfcf7`，暗色深松石 `#101b18` |

强调色不是“把品牌 Coral 调亮/调暗后当按钮”。品牌 Coral 保留在图标里；在浅色主题中，为保证文字与填充按钮的
AA 对比度，Relay 的交互强调采用更深的烧橙；暗色中才用更亮的珊瑚。所有文字与背景组合的审计数值见
[evidence/contrast-audit.json](evidence/contrast-audit.json) 与 [validation.md](validation.md)。

## 字体与排版来源

- **品牌字标**：直接使用 `lockup-horizontal*.svg` 的转曲路径，不依赖本机是否安装 Manrope。
- **应用 UI**：原型使用系统可用的 `Segoe UI Variable / Aptos / Microsoft YaHei UI` 回退栈，以便 Windows 高保真评审；
  macOS 真实运行时按系统字体回退。生产实现接入现有字体设置时必须以单一事实源驱动，而不是固化原型字体。
- **编辑显示层**：Folio 使用 `Georgia / Noto Serif SC / Songti SC / SimSun` 的回退栈；其余两案使用系统无衬线显示字重。
- **等宽**：只用于时间、计数、快捷键、版本与代码类元数据；不得拿来承载整段正文。
- **不下载外部字体**：原型离线可用；评审条使用的 Manrope 来自仓库 `docs/brand/fonts/Manrope-Bold.ttf`。

## 图标

- 全部来自已安装的 `lucide-react@1.41.0`（ISC License），由 `source/build.mjs` 读取对应的 `__iconNode` 生成
  内联 SVG symbol sprite；没有网络图标字体或 emoji。
- 默认图标尺寸 18 px、描边 1.8 px、圆角端点；小号 13–15 px 用在标签关闭 / 元数据，大号 22 px 只用于空态主图标。
- 图标始终是意义的辅助：关键导航同时带可见文字；纯图标按钮有 `aria-label` 与 `title`。
- 新增 / 删除图标只影响评审原型的可读性，不代表产品图标资产最终定稿。

## 视觉原语（三案各自职责）

| 原语 | Folio | Relay | Studio |
| --- | --- | --- | --- |
| 主按钮 | 8 px 实心陶土，6 px 字距，无投影 | 6 px 实心烧橙，文字压缩，符号小 | 999 px 松石绿胶囊，软而安定 |
| 次按钮 / 文字动作 | 下划线/轻背景，像页边批注 | 浅色矩形 + 1 px 分隔，像工具栏 | 胶囊浅底 / 文本，不抢主按钮 |
| 输入框 | 柔纸底 9 px 边，焦点 2 px 陶土环 | 6 px 冷面，密集工具栏感 | 13–999 px 圆角，焦点柔绿 |
| Tab | 下划线纸签 | 浮起的小矩形 | 圆角胶囊 |
| Panel | 左侧文字索引，右旁注可收起 | 两层 Sidebar，右 Context Deck 常驻 | 左侧资料库，底部 243 px 辅助台 |
| 阴影 | 只用于窄窗覆盖 | 只用于载荷层 / 抽屉 | 纸页有一层轻托举，模态更明显 |

完整颜色角色、字号与尺寸值在 [directions.md](directions.md)；本文只约束“什么是品牌资产、什么是可调整的 UI 表达”。
