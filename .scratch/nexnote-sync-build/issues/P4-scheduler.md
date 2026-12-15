# 自动同步状态机与请求调度

Stage: P4
Status: in_progress
Owner: Codex (2026-12-15)
Blocked by: [应用写盘与派生写入事务](P3-writes.md)

## 代码范围

由 SyncEngine 接管定时、网络恢复、唤醒和文件事件。迁移 `packages/main/src/ipc/git-handlers.ts` 和 `packages/renderer/src/features/git/index.tsx` 的调度入口。

依据[自动同步状态机](../../../docs/adr/0028-auto-sync-state-machine.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [ ] 默认开启，界面卸载不影响调度。自动请求合并，手动操作保持 FIFO。flush、fetch、整合、push 共用父事务，等待已开始的提交。
- [ ] 按 ahead/behind 选择安全短路、普通 push、fast-forward 或分叉阻塞。未知状态拒绝写入。网络退避、外部锁、未确认推送和重启均不得丢待办。
- [ ] 运行 E0–E2、E7–E11 对应场景，验证 100 次触发合并、至多一次追加同步、无本地自冲突和重复提交。

## 测试证据

待提交状态迁移、请求合并与取消原因、退避时序、锁内快照、推送结果、重启前后待办对照。

执行记录为 `NOT_RUN`。
