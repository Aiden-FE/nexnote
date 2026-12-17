# 无远端变化自冲突的验收标准与压力矩阵

日期：2026-12-14

## 结论摘要

E0–E12 必须从“偶尔通过的单元测试”升级为可重复、可注入、可审计的并发验收矩阵。无远端变化场景的强制目标是零自冲突、零错误并发写入、零用户内容丢失和完整证据链。网络抖动、进程终止和锁阻塞允许进入 `blocked`，但不能静默丢弃请求或损坏 Git 状态。

每个场景都需要记录操作序列、阶段快照和恢复结果。测试不得只断言最终 `git status`，还必须比较 tracking OID、HEAD、工作树/index 摘要、冲突标记、用户内容 digest、请求数量和事件完整性。

## 统计口径

| 指标 | 定义 | 强制门槛 |
|---|---|---|
| 无远端自冲突率 | E0–E9 中被归类为 `self-conflict` 或产生未预期 rebase/merge 状态的次数 ÷ 无远端场景总次数 | **0%** |
| Git 写入重叠率 | 同一 vault 同时存在两个 commit、fetch、rebase、merge、push、restore 或 doctor 写操作的次数 ÷ 写操作总次数 | **0%** |
| 错误 vault 写入率 | 操作完成后 root/vault generation 与目标不一致的次数 ÷ 切换压力操作总数 | **0%** |
| 用户内容保留率 | 恢复前后用户正文、二进制和本地 commit 证据一致的案例 ÷ 需要恢复的案例 | **100%** |
| 安全恢复率 | 最终进入 stable 或 blocked 且证据完整、无数据丢失的案例 ÷ 注入故障案例 | **100%** |
| 自动自愈率 | 对规则允许自动恢复的故障，在规定重试窗口内回到 stable 的案例 ÷ 可自愈案例 | **100%** |
| 事件完整率 | 具备 operationId、触发源、前后快照、结果和错误码的操作 ÷ 全部操作 | **100%** |
| 空提交率 | E0/E9 中新增但没有用户或派生有效变化的 commit 数 ÷ 总 commit 数 | **0%** |
| 合并去重率 | 单次自动触发 burst 中实际执行的重复同步数 ÷ 预期合并后的同步数 | **1 个请求，至多 1 次 rerun** |

“安全恢复”包含明确 `blocked`。进程崩溃、网络中断或 lease 不可确认时，测试不得把“没有报错”当作成功。

## 压力执行协议

### 重复次数

- E0–E4、E7、E9：每个场景至少 100 次，使用固定种子和 20 个以上不同触发顺序。
- E5、E6、E8：每个故障注入点至少 50 次，每个 Git 阶段都要注入一次终止或状态漂移。
- E10–E12：每个场景至少 50 次，覆盖 rebase 与 merge 两种策略、文本和二进制路径。
- 通过后再执行 1,000 次混合随机压力，随机选择 timer、IPC、watcher、confidence、vault switch 和网络事件。随机压力失败必须保留种子和完整证据，不接受只报告失败计数。

### 并发注入

测试 harness 必须能在以下屏障暂停并释放操作：

1. 写入计划完成前后
2. 自动提交进入队列前后
3. flush 开始和结束
4. fetch 前后
5. rebase/merge 启动、冲突暂停和完成
6. push 前后
7. watcher 事件发出前后
8. confidence 计算完成、写回前后
9. vault root 切换前后
10. doctor prepare 与 execute 之间

并发测试要同时覆盖同进程任务、两个 NexNote 进程、外部 Git 进程和外部文件写入。所有测试使用 barrier 释放顺序，避免用随机 sleep 假装并发。

### 无远端变化证明

每次 E0–E9、E12 都要保存：

- fetch 前后的同一 tracking ref 和 OID
- 测试窗口内远端 bare repository 的 HEAD
- 本地操作序列和时间窗口
- 设备标识或测试进程标识

报告只能写“观测窗口内远端 tracking OID 未变化”，不能声称绝对证明其他设备没有动作。

## E0–E12 强制矩阵

| ID | 重复 | 注入方式 | 必须验证 |
|---|---:|---|---|
| E0 单设备空同步 | 100 | 定时器触发，远端 OID 固定 | 无冲突、无空提交、一次请求完成，最终 stable |
| E1 自动提交与同步交错 | 100 | 在自动提交已启动、计时器已清空、提交尚未完成时暂停，分别触发手动和定时同步 | 同步等待提交完成，不误报 WORKTREE_DIRTY，单写入者、FIFO、无重复 commit、最终内容完整 |
| E2 自动 sync 与 push/pull 重叠 | 100 | 在 fetch/rebase/push 各阶段同时注入 IPC 请求 | 无重叠 Git 写入，无残留标记，自动请求合并 |
| E3 confidence 派生写入 | 100 | confidence 写回、watcher echo、auto commit、sync 四路屏障交错 | parentOperationId 连贯，origin app 去重，无反馈环和空提交 |
| E4 rebase/merge 暂停再触发 | 100 | 冲突暂停期间触发写盘、sync、doctor prepare 和 watcher | 写入安全排队或拒绝，现场不被二次修改，状态为 blocked |
| E5 doctor TOCTOU | 50 | prepare 后改 HEAD、工作树、index、root 或 lease | execute 必须拒绝并保留现场，不能 abort 或丢提交 |
| E6 保留本地内容恢复 | 50 | rebase/merge 冲突后执行 preserve-local-and-abort | recovery ref/bundle/manifest 可验证，用户内容 100% 保留，默认 replayed=0 |
| E7 vault 切换 | 100 | A 在 fetch/rebase/push 阶段切换到 B，再切回 A | 不写错 root，旧请求不能覆盖新 vault，队列顺序可审计 |
| E8 进程终止与重启 | 50/阶段 | 在 fetch、整合、push、写回和 lease 更新阶段终止进程 | 重启 fail-closed，识别残留，stable 或 blocked，内容 100% 保留 |
| E9 双设备空同步 | 100 | 两个进程/设备同时定时 sync，远端无新提交 | 无本地冲突、无空提交、无无限重试，最终双方 stable |
| E10 正常跨设备更新 | 50 | A 的 desk 跟踪 origin/main，推送新文档。B 仅落后，先 fetch 不整合，再次同步 | 仅更新远端 refs/heads/main，不创建 desk 或改绑。第二次 fetch 时 tracking OID 不变，B 仍须 fast-forward，核对目标 OID 和文件内容 |
| E11 同文档真实冲突 | 50 | A/B 从同一基线对同一行作不兼容提交，A 先推送，B 自动同步，随后用户明确选择 rebase 或 merge | B 先报告分叉并阻塞，保留 fetch 前后证据。明确整合后才报告 remote-merge-conflict，保留双方内容，禁止自动覆盖 |
| E12 编辑器外部修改 | 50 | 编辑器有 dirty 时外部修改文本或二进制，交错保存 | external-edit 或 binary-editor，保留本地 dirty，不伪装为 Git 冲突 |

## 故障注入与恢复门槛

### 网络与远端

- 在 DNS 失败、连接超时、fetch 成功后断网、push 成功但响应丢失四个阶段分别注入故障。
- 可重试网络错误必须进入 backoff，不得创建重复 commit 或重复 push。
- 网络恢复后，在一个重试窗口内回到 stable，或保留 pending 并明确 blocked。请求不能丢失。
- 认证失败、远端拒绝和冲突不计入网络自愈成功，必须进入 blocked 并保留证据。

### 进程与 lease

- 终止后旧 lease 元数据可以存在，但 OS 锁是唯一权威。无法确认锁状态时必须 fail-closed。
- 恢复成功的必要条件是 operation marker 清理、HEAD/tracking OID 可解释、工作树/index 摘要可验证、recovery ref 或 journal 完整。
- 任何未解释的 `rebase-merge`、`rebase-apply`、`MERGE_HEAD` 或写入 journal 都是发布阻断项。

### 重复事件与请求合并

- 同一 watcher echo、同一 IPC 请求重试和同一 confidence 派生结果必须按 operationId 去重。
- 自动触发 burst 中 100 个请求最多产生一个 pending 自动请求，运行期间最多产生一次 rerun。
- 手动请求保持 FIFO，不能因为自动请求重试而无限延迟。

## 旧库原地升级验收

依据[旧库迁移、运行观测与单内核发布方案](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)中已确认的迁移决策，在隔离仓库构造旧版现场，用单内核候选版本验证。以下为待执行用例。

| 现场 | 必须验证 |
|---|---|
| 启动恢复和手动打开同一健康旧库，再次打开 | 预检不写盘，持锁后重新验证。原地升级无需确认，无重复迁移提交。历史可达，upstream 不变，默认自动同步正常调度，显式用户偏好保留。 |
| A 停止跟踪旧配置，B 随后快进。分别覆盖 B 配置干净、本机另有修改和损坏三种情况 | 逐端核对原始文件摘要和本机设置。B 保护好本地版本后才能整合删除，不能被 A 的配置或默认值替换。文档 sidecar 仍随文档同步。 |
| HEAD、index、工作树同路径三份内容各异，另有未跟踪文件 | 分别比对三份原始内容及未跟踪文件，保留暂存边界。未知来源未经确认不提交，确认后发生漂移须拒绝旧决定。 |
| 旧进程占用、Git 锁、残留 rebase/merge、未合并 index 或历史 patch | 分别注入，不能误抢锁、擅自 abort、删除或重放旧 patch。仅白名单项目可无损自愈，其他现场保留并提供明确处理入口。 |
| 在备份、修改 index、整合、恢复配置及写完成标记前后终止进程或模拟磁盘满 | 再次打开须重新持锁并验证步骤。已完成的变更不重复，未持久化备份前不能执行破坏性步骤，现场漂移时阻塞。验证原始内容、待同步意图和提交数量。 |

## 运行观测与自愈验收

按[运行观测与自愈决策](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)在 Windows 和 POSIX 上验证以下场景。用可控时钟和独立临时目录触发轮转，在隔离仓库验证写入与恢复。

| 注入条件 | 通过标准 |
|---|---|
| 两个 vault 交错运行，跨越各自日志的天数和容量边界，轮转期间模拟磁盘满或重启 | 两库互不串写。独立触发时间和容量上限，普通日志优先清理。未解决事件、未完成 journal、恢复引用和备份仍可读取并校验。日志写入不产生 Git 变更或新同步请求。 |
| 路径、分支、设备、远端 URL、错误文本、正文与恢复文件分别放入可识别的测试值 | 解包检查预览与导出内容一致，默认无明文标识，敏感内容零泄露。脱敏后仍能按操作和事件标识还原因果顺序。 |
| 配置模拟 AI 提供方，打开有冲突的库，依次测试自动诊断、导出、取消发送、确认发送、模型失败 | 确认前模型调用为零。确认后只发送预览内容，模型输出无法执行 Git 或改变修复决策。断网时本地规则仍可工作。 |
| 同一故障下反复触发 watcher、定时器、关窗再打开及重启 | 相同现场不重复执行已失败的修复，不重复弹窗，关闭提示后仍能查看等待原因、影响范围、处理记录和待办。网络与锁可按计划探测。 |
| 模拟修复返回成功但标记残留，随后逐一解除多个阻塞因素 | 任一阻塞未解除或校验失败时不报自愈成功。全部验证通过后自动恢复调度，无需人工重启，待办不丢失、不重复执行。显式暂停的对照组保持暂停。 |

## 成品和持续运行验收

| 范围 | 运行方式 | 必须保留的证据 |
|---|---|---|
| 完整压力 | Windows 和至少一个 POSIX 平台各自执行 E0–E12 及 1,000 次混合压力，不跨平台拼凑次数 | 分平台逐场景结果、注入点、种子、进程与操作序列、失败及恢复结果 |
| 成品冒烟 | 所有正式支持的桌面平台从待发布包安装及升级，验证默认自动同步、休眠唤醒、异常退出、重启恢复和切库 | 产物摘要、系统及架构、应用与 Git 版本、实际运行入口、前后快照和用户内容摘要 |
| 首次发布前长测 | 同一候选版本连续运行 24 小时，交替执行正常编辑、长时间空闲、断网重连、休眠唤醒及多设备交替编辑 | 起止时间与各阶段时间线、内存及句柄或文件描述符趋势、队列深度与最老请求等待时长、冲突和恢复结果 |

长测要核对空闲后队列能否排空、网络恢复后两端能否收敛，以及同等负载下资源是否持续增长。存在未解释的资源泄漏、持续积压、请求丢失、自冲突或恢复失败时不得放行。保留失败记录，修复后重新验证。短测累加或加速时钟不能代替连续运行。

## 发布闸门

自动同步在验收和发布时均默认开启。按[一次性替换桌面同步内核](../adr/0034-single-sync-engine.md)的要求，先移除旧实现，再对同一候选版本执行最终验收。以下条件须全部满足才能发布。

1. E0–E12 达到各自重复次数，强制门槛全部通过。
2. 无远端场景自冲突率、Git 写入重叠率、错误 vault 写入率、空提交率均为 0%。
3. 所有恢复案例用户内容保留率和安全恢复率为 100%。
4. 每个失败、blocked 和恢复案例都有完整证据链和可复现种子。
5. Windows 主平台和至少一个 POSIX 平台分别通过完整压力测试，覆盖锁、路径、换行和 watcher 相关场景。
6. 现有定向测试中的失败项必须分类并查明原因。强制项不得通过隔离或跳过放行，无法解释的 symlink、CRLF 或 Git 状态失败均阻止发布。
7. 1,000 次混合随机压力完成后，没有未解释的死锁、无限重试、请求丢失、错误 vault 写入或内容摘要不一致。
8. 审计源码依赖、入口注册和打包产物，确认旧编排、过渡适配层、独立旧定时器、隐藏入口、影子执行及回退路径均已删除。对正常操作、重启和注入故障后的执行记录逐项核对，所有应用写入均经新内核协调。
9. [三个隔离实验](../../.scratch/nexnote-sync/issues/009-local-sync-engine-route.md)分别在 E1 和 E10 通过回归。保留提交与同步的执行顺序、推送前后的远端分支列表、上游绑定和提交 OID，以及再次 fetch 后的 ahead/behind 和文件摘要。
10. 验证旧库原地升级、启动、切库、退出及崩溃后重启。核对用户内容、历史、待同步意图和恢复证据，确认故障只由新内核处理。
11. 通过运行观测与自愈验收，保留轮转、导出、AI 调用边界和故障解除前后的验证记录。
12. 所有支持的桌面平台通过成品冒烟。新内核首次对外发布前通过连续 24 小时稳定性验证。

### CI/CD 证据校验

stable、beta、alpha 均执行。内部开发构建可以单独生成。针对[桌面发布工作流](../../.github/workflows/release.yml)和[证据校验脚本](../../scripts/release-evidence.mjs)，实施时需要完成以下验证。

- 自动生成结构化报告，绑定版本、渠道、完整提交 ID、每个安装包的文件名和 SHA-256、测试平台与环境。逐项记录场景、注入点、要求与实际执行次数、失败和跳过数、随机种子、恢复结果、证据位置及旧内核清除审计。
- 根据验收矩阵独立核算必需项目和次数，检查全部强制指标。发布前重算待上传产物的摘要。报告缺项、失败、跳过、次数不足或产物不匹配均须阻止发布，人工总声明无法覆盖结果。
- 用缺失 E1、混合压力仅 999 次、忽略某平台、首次长测不足 24 小时、替换安装包等反例验证拒绝路径。内部构建若要公开分发须经过相同校验。

## 观测指标

以下指标用于发布后观测和长期回归。偏离基线时调查原因，违反强制门槛时阻止发布。

- 每千次 sync 的平均排队长度、P95/P99 操作时长和 backoff 次数
- `blocked` 持续时间、lock-blocked 观察次数和人工介入率
- watcher echo 去重率、自动请求合并率和 rerun 比例
- 各冲突类别占比、self-conflict 占比和 doctor 修复成功率
- recovery ref/journal 未清理数量、重复恢复次数和恢复证据完整率

生产诊断证据按[旧库迁移、运行观测与单内核发布方案](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)中的保留和导出规则处理。

## 证据来源

- `docs/research/sync-evidence-model.md`
- `packages/main/src/git/git-service.ts`
- `packages/main/src/git/git-sync-doctor.ts`
- `packages/main/src/confidence/confidence-service.ts`
- `packages/main/src/fs/watch-service.ts`
- `packages/main/tests/git-service.test.ts`
- `packages/main/tests/git-sync-doctor.test.ts`
- `packages/main/tests/app-write-origin.test.ts`
- `packages/renderer/tests/app-origin-change.test.tsx`
- `packages/renderer/src/binary-host/session.ts`
- Git status porcelain format: <https://git-scm.com/docs/git-status#_porcelain_format_version_1>
