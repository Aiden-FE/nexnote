# NexNote 桌面端自动同步可靠性 · Wayfinder 地图

Label: wayfinder:map
Status: resolved
Resolved: 2026-12-15

10 张决策票均已关闭。代码和验收进度见[桌面同步重构实施追踪](../nexnote-sync-build/README.md)。

## Destination

完成一套保留默认自动同步、无需账号体系或服务端的 NexNote 桌面端跨设备同步机制，使本地 Git 操作不会互相竞态，远端无变化时不会产生自冲突，可恢复故障能够保留用户内容并验证回到稳定状态。地图结束时，根因、状态模型、恢复协议、迁移策略、回归矩阵和实施依赖都已锁定，没有关键架构决策遗留。

## Notes

- 语言：与用户交流使用简体中文，技术术语保留英文。
- Tracker：本地 Markdown。当前地图是本文件，子票据在 `issues/`。每张票据只解决一个决策，`Blocked by` 使用票据标题链接表达依赖。
- 决策阶段采用 Grilling 与 Domain Modeling。本地图记录决策时的代码基线和验证事实。
- 硬约束：自动同步默认开启且不能靠关闭规避问题；当前不引入账号体系、远程服务端或移动端同步实现。
- 新版仅交付 `SyncEngine`。最终验收前移除旧编排、过渡适配层和旁路，禁止双内核、影子运行、切换开关和旧内核回退。保留现有 vault 的内容、历史和上游绑定。
- 隔离实验复现了自动提交已启动但同步未等待、异名上游被错误改绑。前者在远端无变化时也能触发 `WORKTREE_DIRTY`，尚不足以解释全部冲突。
- 旧实现的其他风险包括 confidence 写回再次触发自动提交、恢复缺少 recovery ref 与 merge 前备份及事后验证、不同层级的冲突缺少统一事件证据。按 ADR-0031，abort 后默认无需回放 patch。
- 当前代码基线：`packages/main/src/git/git-service.ts`、`packages/main/src/git/git-sync-doctor.ts`、`packages/main/src/confidence/confidence-service.ts`、`packages/main/src/fs/watch-service.ts`、`packages/main/src/ipc/git-handlers.ts`。
- 基线中的 Git 与同步医生定向测试存在通过项，也有 Windows symlink 权限和 CRLF 断言失败。真实竞态与无远端变化场景已纳入实施验收，尚未执行完整矩阵。

## Decisions so far

- [同步事故证据模型与复现矩阵](issues/001-sync-evidence-model.md)：采用操作序列、阶段快照、恢复结果三段式证据合同，E0–E12 作为后续实现与验收的最小矩阵；“远端无变化”只作时间窗口观测结论。
- [Git 操作单写入协调器与锁边界](issues/002-git-write-coordinator.md)：每个 vault 采用严格 FIFO 的 single-writer queue 和 OS lease，应用 Git 写操作与应用写盘共享事务边界；超时 fail-closed，不强杀 Git，不关闭自动同步。
- [自动同步状态机与请求合并语义](issues/003-auto-sync-state-machine.md) 将 flush、fetch、整合、push 纳入同一父事务。仅在 fetch 后 ahead 和 behind 均为零且安全检查通过、无未完成写入或推送时短路。网络失败退避，安全故障进入 blocked。
- [派生写入、自动提交与同步的事务边界](issues/004-derived-write-transaction.md)：所有应用写盘进入统一 write gate，以写入批次、指纹和 journal 保证可恢复；confidence 派生 commit 与源历史解耦，外部漂移拒绝覆盖，派生失败保留用户内容并阻止不完整 push。
- [三类冲突的统一状态与事件模型](issues/005-conflict-taxonomy.md)：三类冲突分别建立独立事件和生命周期，Git 自冲突只有满足证据门槛才标记，所有解决动作重新验证快照，vault 聚合状态按安全优先级控制自动同步。
- [保留本地内容的恢复协议](issues/006-recovery-protocol.md)：采用 recovery ref/bundle 精确保留本地提交，patch 仅作审计和跨基线辅助；默认 abort 后 `replayed: 0`，merge 前备份冲突文件与 index，部分回放失败保持 blocked。
- [无远端变化自冲突的验收标准与压力矩阵](issues/007-self-conflict-acceptance.md)：E0–E12 形成强制回归矩阵；无远端自冲突、Git 写入重叠、错误 vault 写入和空提交必须为 0%，用户内容保留率、安全恢复率和证据完整率必须为 100%。
- [共享分支与设备分支的拓扑取舍](issues/008-branch-topology.md)：继续使用现有共享 upstream 分支，禁止默认设备分支和 force push；离线提交保留在本地，upstream 不明确或失效时进入诊断，recovery ref 只留本地。
- [保留 Git 编排还是重做本地同步内核](issues/009-local-sync-engine-route.md) 保留 Git 存储与传输，一次性替换全部同步编排。所有入口接入独立 TypeScript 内核，旧路径清零并通过压力与恢复验收后方可发布。
- [旧库迁移、运行观测与单内核发布方案](issues/010-rollout-and-observability.md) 逐端保护内容和本机配置，本地诊断并验证自愈。所有公开渠道核验成品、跨平台压力和逐项证据，首次发布前连续测试 24 小时。

## Not yet specified

暂无未归入票据的决策。

## Out of scope

- 账号体系、远程同步服务端、云端冲突仲裁和服务端存储。
- 手机端同步实现与桌面端之外的客户端协议。
- 通过默认关闭自动同步来规避冲突。

## Frontier

暂无。

## In progress

暂无。

## Blocked tickets

暂无。
