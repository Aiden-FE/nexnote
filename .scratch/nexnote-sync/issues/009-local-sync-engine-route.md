# 保留 Git 编排还是重做本地同步内核

Type: grilling
Status: resolved
Claimed by: Codex
Resolved: 2026-12-15

## Question

根据前置证据、协调器、状态机、事务、恢复、验收和分支拓扑结论，决定继续修复现有 `GitService`，还是在本地 Git 存储之上重做同步编排内核。比较数据格式兼容、迁移风险、可测试性、故障自愈能力、实现周期和长期维护面。默认自动同步必须保持开启，账号体系和服务端仍不纳入本路线。

结论必须给出明确的保留/替换边界、兼容旧 vault 的迁移方式和停止旧路径的条件。

## Answer

采用[一次性替换桌面同步内核](../../../docs/adr/0034-single-sync-engine.md)。新版只包含新内核。Q93–Q95 已明确否决渐进接管、过渡适配层、新旧并行（含只读影子模式）和旧内核回退。Q99 的验收条件用于决定能否发布，旧实现必须在最终验收前删除。

### 架构和兼容边界（Q86–Q92）

保留 Git 存储和传输，重做本地同步编排。补修现有 GitService 的单个入口能较快缓解局部问题，但无法约束独立写盘和跨入口的执行顺序。新内核的前期成本集中在迁移调用方和建立真实 Git 并发测试，长期由同一套规则决定写入权、重试和恢复结果。

- 独立 TypeScript 模块 SyncEngine 管理调度、单写入协调、状态机、冲突、恢复和证据。Electron 提供宿主能力，Renderer、IPC 和 Agent 提交意图。自动同步默认开启，生命周期独立于 React 组件挂载。
- GitAdapter 封装 Git 执行。审查复用 Git runtime、dugite、simple-git、网络代理、凭据处理、路径安全、隔离 index 和二进制 SHA-256 校验。隔离 index 仍需按登记的写入批次选择内容，不能直接沿用全工作树筛选。
- GitService 退出编排。提交、同步、恢复、doctor、Agent、初始化、二进制设置、confidence、切库和退出收尾都服从同一写入边界。重点检查 [关窗并发 flush](../../../packages/main/src/index.ts#L419) 和 [渲染层触发的调度](../../../packages/renderer/src/features/git/index.tsx#L132)。
- 旧 vault 原地兼容，保留文档、sidecar、历史、远端与 upstream，无需重新 clone 或初始化。无账号和新增服务端依赖。
- 同步目标按 [共享分支拓扑与本地恢复边界](../../../docs/adr/0033-shared-branch-topology.md) 绑定，分支关系按 [自动同步状态机与请求合并](../../../docs/adr/0028-auto-sync-state-machine.md) 判断。

### 实施依赖与发布（Q96–Q99）

持久化恢复所需的意图和事实，进程退出后不复用内存队列、Promise 或子进程。启动重新取得租约并验证现场，切库和退出先排空编辑器保存再完成提交。详见 ADR-0034。以下阶段只描述研发依赖，全部纳入同一个替换版本。

| 阶段 | 验证重点 |
|---|---|
| P0 | 真实 Git 临时仓库、操作屏障与证据采集，保留下方三个实验的回归用例 |
| P1 | 每 vault 单写入队列、OS lease、切换和退出屏障 |
| P2 | GitAdapter、完整 upstream、隔离 index、已登记路径与提交快照 |
| P3 | 文本、二进制、sidecar、Agent、confidence 和 journal 统一写盘 |
| P4 | 自动同步状态机、请求合并、退避和重启后的意图重建 |
| P5 | 冲突事件、doctor、恢复引用、内容与最终状态校验 |
| P6 | 清除旧编排及所有旁路，审计最终构建，执行原地升级、生命周期和跨平台压力验收 |

要求 [E0–E12 及 1,000 次混合压力](../../../docs/research/self-conflict-acceptance.md)全部达到门槛。Windows 和至少一个 POSIX 平台验证锁、路径、换行及 watcher。源码和打包产物均不得残留旧内核。故障注入时验证无法通过异常分支重新调用旧逻辑。此处锁定发布标准，尚未实施或验收。

后续由[旧库迁移、运行观测与单内核发布方案](010-rollout-and-observability.md)承接，无需新增并行迁移票据。

## 决策前证据（2026-12-15）

Windows，Git 2.56.0.windows.2，Node 22.20.0。通过 Vite 载入现有 [GitService](../../../packages/main/src/git/git-service.ts)，每轮使用全新的临时仓库和本地 bare remote。以 main 初始化，首次 push 建立 origin/main 跟踪关系，确认两端 OID 相等。无第二台设备，未连接用户远端。

1. **提交已启动，flush 却返回。** 写入新文件 note.md，调用 `scheduleAutoCommit`，在 `commitAuto` 清空计时器、进入内部 `commit` 时用 Promise 屏障暂停。分别运行直接 `sync` 和 `configureAutoSync(1, 'rebase')` 的定时同步。两次 `hasPendingAutoCommit()` 均为 false，均在 fetch 前报 `WORKTREE_DIRTY`，工作树显示 `?? note.md`，HEAD 与 bare 的 refs/heads/main 均未改变。释放屏障后重试均成功。对照 [现有待提交测试](../../../packages/main/tests/git-service.test.ts#L1625)，增加回调已经开始的交错点。该实验确认本地竞态，未产生未合并索引，不能据此归因所有线上冲突。
2. **本地名与上游名不同时推错分支。** 上一步稳定后，只把本地分支改名为 desk，核对 `@{u}` 仍是 origin/main。再写入文件，排入待提交，执行 sync。两次均返回 ahead=0，但 bare 新增 refs/heads/desk，main OID 未变，跟踪目标变成 origin/desk。见 [整合与推送](../../../packages/main/src/git/git-service.ts#L1077) 和 [修复后推送](../../../packages/main/src/git/git-service.ts#L605)。验收时要核对操作开始时绑定的远端完整 ref 和最终 OID，并排查意外新增分支。

3. **远端引用未变，本地仍需更新。** 另建临时仓库，由第二个 clone 向 main 推送一次新增文件。第一个 clone 只 fetch 不整合，再次 fetch 时上游 OID 未变，`git rev-list --left-right --count HEAD...@{u}` 返回 0 和 1，文件在本地缺失。现有 [sync 的 behind 判断](../../../packages/main/src/git/git-service.ts#L1081) 正确补齐文件并追平远端。此前状态机的短路条件缺少 behind=0，重构时有回归风险。

以上是控制条件下的探索性复现，尚未执行完整压力矩阵。

