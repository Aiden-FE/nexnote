# NexNote 桌面同步重构实施追踪

创建于 2026-12-15。2026-12-16 已完成桌面同步研发验收 7/7，并公开发布 [v0.0.39 稳定版](https://github.com/Aiden-FE/nexnote/releases/tag/v0.0.39)。Intel Mac 图谱复测 38.2 FPS，达到原定 30 FPS 门槛。24 小时长测改为按需排查。实测范围、未测项与耗时见 [P6 发布记录](issues/P6-release.md#正式交付)。

[架构决策地图](../nexnote-sync/map.md)已关闭。以下票据跟踪代码和验证进度。P0–P6 按依赖推进，同一版本整体交付。保留 Git 数据与上游，自动同步默认开启，禁止双内核、影子运行和旧内核回退。

| 阶段 | 实施票 | 前置阶段 | 状态 | 测试证据 |
|---|---|---|---|---|
| P0 | [真实 Git 测试与故障复现](issues/P0-git-harness.md) | 无 | verified | [5/5 · Codex 2026-12-15](issues/P0-git-harness.md#测试证据) |
| P1 | [单写入协调器、租约与生命周期](issues/P1-coordinator.md) | P0 | verified | [Codex 2026-12-15](issues/P1-coordinator.md#测试证据) |
| P2 | [GitAdapter、分支绑定与提交隔离](issues/P2-git-adapter.md) | P1 | verified | [Codex 2026-12-15](issues/P2-git-adapter.md#测试证据) |
| P3 | [应用写盘与派生写入事务](issues/P3-writes.md) | P2 | verified | [Codex 2026-12-15](issues/P3-writes.md#测试证据) |
| P4 | [自动同步状态机与请求调度](issues/P4-scheduler.md) | P3 | verified | [Codex 2026-12-15](issues/P4-scheduler.md#测试证据) |
| P5 | [冲突、自愈、诊断与旧库迁移](issues/P5-recovery.md) | P4 | verified | [阶段记录](issues/P5-recovery.md#测试证据) |
| P6 | [旧路径清除、成品验收与发布](issues/P6-release.md) | P5 | verified | [同步验收与发布限制](issues/P6-release.md#测试证据) |
| P7 | [正式包模型凭据存储不可用](issues/P7-keyring-packaging.md) | P6 发布 | verified | [正式包根因与验证](issues/P7-keyring-packaging.md) |
| P8 | [v0.0.41 同步与代理补丁发布](issues/P8-v0.0.41-patch.md) | P7 | verified | [补丁发布与资产核验](issues/P8-v0.0.41-patch.md) |
| P9 | [v0.0.42 品牌、网络代理与 xlsx 修复发布](issues/P9-v0.0.42-release.md) | P8 | verified | [发布与资产核验](issues/P9-v0.0.42-release.md) |

## 更新规则

1. 开始时在本表和票据中同步状态，记录负责人及日期。前置票通过验收后，下游票由 `blocked` 变为 `ready`。执行中为 `in_progress`，完成并验证后为 `verified`。
2. 每张票记录代码变更、运行命令、环境与版本、场景及实际次数、结果和脱敏证据链接。失败保留种子和复现步骤，未运行标记 `NOT_RUN`，不计作通过。
3. P0 的旧版实验仅用于复现和对照。后续每次接入新能力都复用相关场景验证。最终发布依据[完整验收矩阵](../../docs/research/self-conflict-acceptance.md)和[单内核决策](../../docs/adr/0034-single-sync-engine.md)，须在删除旧实现后重新验收同一候选版本。
