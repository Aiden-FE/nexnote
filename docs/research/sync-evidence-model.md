# NexNote 桌面端同步事故证据模型与复现矩阵

状态：研究结论，供 `.scratch/nexnote-sync` 地图的后续决策票据使用。

## 结论摘要

一次同步事故必须同时保存三类证据：

1. **操作序列**：哪个触发源在什么时间发起了哪个 Git 操作，以及操作是否与另一个操作重叠。
2. **状态快照**：操作前、关键阶段和操作后的 HEAD、远端跟踪引用、工作树/index 状态、rebase/merge 标记和文件摘要。
3. **结果与恢复**：最终状态、用户内容是否保留、是否产生恢复引用或 patch、恢复动作是否完成。

只记录 UI 的“同步失败”文案，不能证明其他设备没有变更，也不能区分本地竞态与远端整合冲突。

## 现有实现的证据基础与缺口

### 已存在的只读状态

- `GitService.statusFor` 返回 repository、branch、changed、ahead、behind、remote、conflict、rebaseInProgress 和 Git runtime 来源。见 [`packages/main/src/git/git-service.ts:822-852`](../../packages/main/src/git/git-service.ts)。
- `GitService.doctorFingerprint` 记录 HEAD OID、tracking remote OID、porcelain 输出和工作树文件 SHA-256。见 [`packages/main/src/git/git-service.ts:772-807`](../../packages/main/src/git/git-service.ts)。这适合作为 doctor ticket 的 TOCTOU 基线，但目前不包含 Git 操作的时间序列或远端 fetch 前后两个版本。
- `GitSyncDoctor` 在 `prepare` 和 `execute` 之间比较 root、分支、ahead/behind、remote、conflict 及 fingerprint。见 [`packages/main/src/git/git-sync-doctor.ts:559-604`](../../packages/main/src/git/git-sync-doctor.ts)。这能发现状态漂移，不能解释漂移由哪个并发操作造成。

### 关键缺口

- 自动同步定时器直接调用 `sync`，没有请求 ID 或与手动同步共享的操作队列。见 [`packages/main/src/git/git-service.ts:247-268`](../../packages/main/src/git/git-service.ts)。
- `flushPendingAutoCommit` 通过 `autoTimer` 判断是否需要 flush。定时器回调可以先把 `autoTimer` 置空并开始 `commitAuto`，随后同步调用 flush 得到 no-op，两个 Git 流程仍可能重叠。见 [`packages/main/src/git/git-service.ts:354-390`](../../packages/main/src/git/git-service.ts)。
- `pull`、`push` 和 `sync` 都直接操作同一工作树与 Git index，没有共享的 vault 级互斥。见 [`packages/main/src/git/git-service.ts:980-1111`](../../packages/main/src/git/git-service.ts)。
- `sync` 的当前阶段事件只有 fetching、rebasing/merging、pushing、done/error，缺少操作 ID、请求来源、HEAD/remote OID 和冲突文件摘要。见 [`packages/main/src/git/git-service.ts:1040-1110`](../../packages/main/src/git/git-service.ts)。
- confidence 服务写 Markdown frontmatter 后登记应用写入并立即调度自动提交。见 [`packages/main/src/confidence/confidence-service.ts:235-250`](../../packages/main/src/confidence/confidence-service.ts)。应用写入来源可以被 watcher 标记为 `origin: app`，但 Git 提交和同步事件没有携带相同的因果关联。见 [`packages/main/src/fs/watch-service.ts:57-77`](../../packages/main/src/fs/watch-service.ts)。
- `preserveLocalAndAbortRebaseOrMerge` 会导出 patch 后执行 `rebase --abort`，返回 `replayed: 0`。merge 状态直接 abort 并返回零导出。见 [`packages/main/src/git/git-service.ts:618-710`](../../packages/main/src/git/git-service.ts)。这与 ADR-0016 要求的 `format-patch → abort → git am` 三步协议不一致，必须在恢复票据中单独决策。

## 事故证据合同

后续同步内核和诊断器应生成结构化事件。字段命名可以调整，但语义必须保留。

### 操作级字段

| 字段 | 要求 | 用途 |
|---|---|---|
| `incidentId` | 每次故障链唯一 | 把多个事件和恢复动作串成一条证据链 |
| `operationId` | 每次 Git 操作唯一 | 判断两个操作是否重叠 |
| `parentOperationId` | 派生写入或 flush 触发的提交可选携带 | 建立“文件写入 → 自动提交 → 同步”的因果关系 |
| `trigger` | `auto-timer`、`manual-ipc`、`flush-before-sync`、`watcher`、`doctor`、`restore`、`startup` 等枚举 | 区分触发源 |
| `operation` | `commit`、`fetch`、`rebase`、`merge`、`pull`、`push`、`sync`、`abort`、`replay` 等枚举 | 还原操作序列 |
| `vaultKey` | vault 根路径的稳定哈希 | 关联同一知识库，同时避免记录绝对路径 |
| `startedAt` / `finishedAt` | UTC 时间戳，毫秒精度 | 检查重叠和卡住窗口 |
| `result` / `errorCode` | 稳定枚举和脱敏错误码 | 区分工作树脏、冲突、网络、状态漂移和运行时错误 |

### 状态快照字段

每次 `fetch` 前、fetch 后、整合前、整合后、失败和恢复完成都应记录快照。

| 字段 | 要求 | 说明 |
|---|---|---|
| `branch` | 当前分支或 detached 标记 | 证明拓扑上下文 |
| `headOid` | `HEAD` 完整 OID | 证明本地提交是否变化 |
| `trackingRef` | 远端跟踪 ref 名称 | 避免只记录 remote 名称而丢失分支 |
| `trackingOid` | fetch 前后各一份 | 判断远端是否真的变化 |
| `ahead` / `behind` | 与快照同时记录 | 解释是否存在整合必要 |
| `porcelain` | 机器可解析的完整状态，必要时记录脱敏文件哈希 | 识别 staged、unstaged、unmerged 和未跟踪状态 |
| `conflictFiles` | 相对路径哈希或用户主动选择明文 | 证明冲突范围而不泄露内容 |
| `operationMarkers` | `rebase-merge`、`rebase-apply`、`MERGE_HEAD` 是否存在 | 区分暂停操作与普通 dirty |
| `worktreeDigest` / `indexDigest` | 对工作树和 index 的稳定摘要 | 发现 Git 操作之间的隐式写入 |
| `remoteObservation` | fetch 使用的 remote、时间、成功与否 | 证明“远端无变化”只能基于观测窗口表达 |

Git 官方的 porcelain v1 被定义为脚本稳定格式，适合作为 `porcelain` 的机器证据来源。[Git status porcelain format](https://git-scm.com/docs/git-status#_porcelain_format_version_1)

### 结果与恢复字段

- `finalSnapshot`：恢复后再次采集完整状态，而不是只根据命令退出码判定成功。
- `preservedCommits`：恢复前后本地提交 OID 集合及顺序。
- `recoveryRef`：若使用临时分支或恢复引用，记录其完整 ref 名称和 OID。
- `patchExported`、`patchReplayed`、`patchFailed`：逐项计数和文件名哈希。
- `userContentDigestBefore` / `userContentDigestAfter`：只记录内容摘要，证明恢复没有静默丢失用户内容。
- `selfHealing`：`true` 只允许在最终快照稳定、用户内容摘要一致、未留下未处理操作标记时使用。

## 冲突归类规则

### 本地自冲突

归类为自冲突需要同时满足以下观测条件：

1. 同一 `operationId` 的 fetch 前后 `trackingOid` 未变化，或远端观察窗口明确没有新 ref。
2. 该窗口内没有第二台设备产生并推送的新提交证据。
3. 本地出现 rebase/merge 暂停、未合并 index、`WORKTREE_DIRTY` 或 `STATE_DRIFT` 等异常。
4. 操作序列显示自动提交、同步、doctor、恢复或派生写入至少有重叠或未关联的状态变化，或者操作标记在上一条操作结束后残留。

“没有远端变化”应表述为观测结论，不能宣称绝对证明网络世界不存在其他设备操作。可靠证据是同一 remote/tracking ref 的 fetch 前后 OID 加上时间窗口内的操作日志。

### 远端整合冲突

若 fetch 后 `trackingOid` 发生变化，且 rebase/merge 对本地提交进行整合时产生未合并 index、冲突标记或暂停目录，则归类为远端整合冲突。需要同时记录整合策略和冲突文件摘要。

### 编辑器外部修改冲突

若 watcher 事件的 `origin` 未标记为 `app`，且编辑器保存时的基线摘要与当前磁盘摘要不同，则归类为外部编辑冲突。它不能直接映射为 Git rebase/merge 冲突。

### 二进制编辑器冲突

二进制文档需要记录编辑器会话 ID、打开时摘要、写回时摘要和是否持有写锁。不能只依靠文本冲突标记判断。

## 复现矩阵

以下场景是后续实现和测试的最小矩阵。每个场景都必须保存上述事件链和前后快照。

| ID | 前置条件 | 并发/触发序列 | 预期结果 | 主要证明 |
|---|---|---|---|---|
| E0 | 单设备、远端已同步、自动同步开启 | 定时 sync，远端 ref 不变 | 无冲突、无额外提交、状态回到 stable | 基线无误报 |
| E1 | 有待提交自动写入 | 自动提交计时器回调与手动 sync 同时开始 | 只有一个 Git 写入者，提交或同步按定义排队 | `autoTimer` race |
| E2 | 本地有提交、远端无变化 | 自动 sync 与手动 push/pull 重叠 | 不出现双 fetch/rebase/push，不产生 rebase 残留 | Git 操作互斥 |
| E3 | 开启 confidence frontmatter | confidence 写盘、watcher 事件、auto commit 与 sync 重叠 | 派生写入有明确 parent operation，不能被误报为外部冲突 | 派生写入因果链 |
| E4 | rebase 或 merge 暂停 | 自动提交、文件写入和 sync 再次触发 | 写入被安全排队或拒绝，现场不被二次修改 | 暂停状态保护 |
| E5 | rebase 有本地 ahead commits | doctor prepare 后状态变化，再 execute | execute 拒绝状态漂移，不能静默 abort 或丢提交 | TOCTOU 与恢复安全 |
| E6 | rebase 有本地 ahead commits | preserve-local-and-abort | 本地提交有可验证恢复引用或 patch，并按协议回放或明确失败 | 用户内容保留 |
| E7 | vault A 正在 sync | 切换到 vault B，再切回 A | A 的旧操作不能写入 B，旧请求结果不能覆盖当前状态 | root 生命周期隔离 |
| E8 | 远端 ref 不变 | 进程在 fetch、rebase、push 各阶段被终止后重启 | 启动诊断能识别残留并提供可恢复路径 | 崩溃恢复 |
| E9 | 双设备均无本地内容变更 | 两台设备同时定时 sync | 不产生互相冲突的本地操作，远端历史不新增空提交 | 双设备空操作 |
| E10 | 设备 A 推送新文档 | 设备 B 自动 sync | B 记录 trackingOid 变化，按策略整合并回到 stable | 正常跨设备同步 |
| E11 | 设备 A、B 提交同一行的不兼容修改，A 已推送 | B 自动 sync 发现分叉，用户明确选择整合 | 分叉时先阻塞，整合失败才归类远端整合冲突，保留现场和摘要，禁止自动覆盖 | 用户内容冲突 |
| E12 | 编辑器打开文档后外部修改 | 保存与 watcher 事件交错 | 归类外部编辑冲突，不伪装成 Git 冲突 | 冲突层级隔离 |

## 日志脱敏边界

- 默认只记录 vault 根路径哈希、相对路径哈希、OID、数量、时间戳和稳定错误码。
- 不记录 Markdown 正文、二进制内容、SSH URL 中的凭据、token、环境变量或完整远程 URL。
- 按[运行观测与自愈决策](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)生成可预览的诊断包，默认脱敏路径、分支名和设备信息，使用结构化状态摘要。禁止附带正文、二进制内容、凭据、完整远端地址和恢复 patch。导出不触发 AI 或其他外发动作。
- 所有摘要算法和编码必须固定，避免同一事故在不同平台无法关联。

## 对后续票据的约束

- “Git 操作单写入协调器与锁边界”必须保证每个操作都有 `operationId`，并把状态快照纳入队列边界。
- “自动同步状态机与请求合并语义”必须定义请求如何继承或合并 `incidentId`，并记录自动、手动和 flush 触发源。
- “派生写入、自动提交与同步的事务边界”必须把 confidence 写入与后续 commit 绑定为可追踪因果链。
- “三类冲突的统一状态与事件模型”应直接采用本报告的归类条件，避免 UI 只展示单一 conflict 布尔值。
- “保留本地内容的恢复协议”必须在恢复前后比较提交 OID 和内容摘要，并覆盖 merge 与 rebase 两种现场。
- “无远端变化自冲突的验收标准与压力矩阵”负责给 E0–E12 补充重复次数、冲突率、恢复率和数据保留率阈值。本票只定义证据与场景，不预先替它决定数值门槛。

## 参考来源

- NexNote `GitService`：[`packages/main/src/git/git-service.ts`](../../packages/main/src/git/git-service.ts)
- NexNote `GitSyncDoctor`：[`packages/main/src/git/git-sync-doctor.ts`](../../packages/main/src/git/git-sync-doctor.ts)
- NexNote confidence 派生写入：[`packages/main/src/confidence/confidence-service.ts`](../../packages/main/src/confidence/confidence-service.ts)
- NexNote watcher：[`packages/main/src/fs/watch-service.ts`](../../packages/main/src/fs/watch-service.ts)
- NexNote ADR-0016：[`docs/adr/0016-vault-config-layout-out-of-git.md`](../adr/0016-vault-config-layout-out-of-git.md)
- Git status porcelain：<https://git-scm.com/docs/git-status#_porcelain_format_version_1>
- Git rebase abort 语义：<https://git-scm.com/docs/git-rebase#_mode_options>
- Git rev-parse 引用解析：<https://git-scm.com/docs/git-rev-parse>
