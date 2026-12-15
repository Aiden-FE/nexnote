# 冲突、自愈、诊断与旧库迁移

Stage: P5
Status: in_progress
Owner: Codex (2026-12-15)
Blocked by: [自动同步状态机与请求调度](P4-scheduler.md)

## 代码范围

重做 `packages/main/src/git/git-sync-doctor.ts` 和冲突事件处理，接管 `vault/vault-manager.ts`、启动恢复、诊断 IPC、界面、日志和导出。

依据[接管和观测决策](../../nexnote-sync/issues/010-rollout-and-observability.md)及[恢复协议](../../../docs/adr/0031-content-preserving-recovery-protocol.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [ ] 三类冲突独立记录并聚合。doctor 执行时重新入队、取锁、校验现场。恢复前保护引用和内容，默认 abort 后 replayed=0，禁止重复回放。
- [ ] 通过旧库升级矩阵，包括双端配置、暂存独有版本、锁和旧进程、迁移中断。通过观测矩阵，包括证据保护、导出预览和 AI 授权边界。
- [ ] 覆盖 E4–E6、E8、E11、E12。现场未变不重复失败修复，全部阻塞解除后按原计划继续同步。

## 测试证据

待提交迁移前后内容核对、恢复 manifest 与引用验证、事件时间线、日志轮转和脱敏检查、AI 调用计数、自动恢复结果。

执行记录为 `NOT_RUN`。
