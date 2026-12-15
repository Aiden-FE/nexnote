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

### 2026-12-15 阶段记录

Windows x64、Node 22.20.0、Git 2.56.0.windows.2、seed 20261215。Vitest 首轮 Git 核心、doctor 与恢复迁移 123 通过、3 失败、1 跳过。修复系统元数据重复版本、rebase 直接使用 orig-head 后定向 3/3。最近一轮 doctor、IPC、界面与迁移、恢复、日志共 6 文件 96/96。主进程与渲染层 tsc、变更文件 eslint、diff --check 通过。仅模拟 Electron 导入。

- E6 [merge](../evidence/P5/preserve-merge-7f2ae22d-b497-4f7c-8861-07a2c848bd5e.jsonl) 与 [rebase](../evidence/P5/preserve-rebase-23c07260-5c99-4504-8f22-7bf587840da8.jsonl) 各一次，检查原始 HEAD、恢复引用、bundle、index、冲突期间修改的字节和 replayed=0。
- [双端配置](../evidence/P5/config-upgrade-1bc80dff-cd85-47a1-b0f9-a919264eb1a4.jsonl)、[暂存区](../evidence/P5/config-staged-019fd80c-0382-4ee4-bf60-af6ef04d8804.jsonl)、[迁移中断](../evidence/P5/migration-exit-691a105c-9d71-448d-a808-5fa5bc81fa2c.jsonl) 各一次，覆盖损坏配置和真实进程退出。
- [事故记录与保留](../evidence/P5/incident-restart-386df61b-d45b-4177-b6d7-4183b6768469.jsonl) 一次，验证未解决事件、关闭提示和日志轮转。AI 默认本地规则，预览和一次性确认测试 4/4。
- 尚需接通编辑冲突与故障聚合、升级和恢复其他异常窗口、诊断修复闭环及完整观测验收。P5 保持执行中。

