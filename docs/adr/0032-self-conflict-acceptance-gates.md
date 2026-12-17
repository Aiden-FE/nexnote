# ADR-0032 无远端自冲突验收与发布闸门

- 状态：accepted
- 日期：2026-12-14
- 触发：同步可靠性地图中的《无远端变化自冲突的验收标准与压力矩阵》

NexNote 的同步健康不能由单元测试偶尔通过证明。E0–E12 必须使用可控 barrier 注入真实交错，验证 single-writer queue、请求合并、派生写入、vault 切换、进程重启、恢复和冲突分类。无远端场景的 self-conflict、Git 写入重叠、错误 vault 写入和空提交均采用 0% 强制门槛，用户内容保留率、安全恢复率和证据完整率采用 100% 强制门槛。

E0–E4、E7、E9 至少执行 100 次，E5、E6、E8 的每个注入点至少执行 50 次，E10–E12 至少执行 50 次，随后执行 1,000 次固定种子混合随机压力。网络故障和进程终止可以进入 backoff 或 blocked，但不得丢请求、重复提交或留下无法解释的 Git 状态。Windows 与至少一个 POSIX 平台必须通过锁、路径、换行和 watcher 场景。

## 单内核发布补充（2026-12-15）

按[旧库迁移、运行观测与单内核发布方案](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)，stable、beta、alpha 的 CI/CD 均须验证同一候选版本的逐项结果和产物摘要。Windows 和至少一个 POSIX 平台执行完整压力测试，所有支持的桌面平台执行成品冒烟测试。首次对外发布前另需连续 24 小时稳定性验证。强制项缺失、跳过或失败均阻止发布。内部开发构建可以独立生成。

## Consequences

- 按 [ADR-0034](0034-single-sync-engine.md) 的要求，最终验收前删除旧内核，核对源码、打包产物和故障路径。自动同步保持默认开启，未通过[完整验收矩阵](../research/self-conflict-acceptance.md)时阻止发布。
- 发布前需要真实 Git 仓库、bare remote、双进程和可恢复的故障注入 harness。
- 测试失败必须保留种子、操作序列、阶段快照和恢复结果，不能只报告失败计数。
- [运行观测与自愈决策](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)规定了证据留存方式。验收覆盖轮转、脱敏、AI 调用边界、失败修复去重和自动恢复调度。
