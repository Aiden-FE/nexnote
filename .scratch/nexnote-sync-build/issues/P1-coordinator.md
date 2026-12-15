# 单写入协调器、租约与生命周期

Stage: P1
Status: in_progress
Owner: Codex (2026-12-15)
Blocked by: [真实 Git 测试与故障复现](P0-git-harness.md)

## 代码范围

建立独立 TypeScript 内核的队列和租约。接入 `packages/main/src/index.ts`、`vault/vault-session.ts`、`ipc/vault-handlers.ts`、`fs/watch-service.ts` 的切换与退出边界。

依据[单写入协调器与锁边界](../../../docs/adr/0027-vault-git-single-writer-coordinator.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [ ] 同库严格 FIFO，快照、子进程、写入、结果记录全程持有 OS 锁。owner token、PID、启动时间和心跳仅供诊断。双进程验证无重叠。
- [ ] 切库先等待活动操作、排空用户保存，取消或合并未开始的自动请求并记录原因。超时阻塞，不强杀、不盲抢锁。未安全保存不得退出。
- [ ] 运行 E2、E7、E8 的协调器场景，覆盖旧进程、锁占用、崩溃残留和旧 watcher 迟到。

## 测试证据

待提交队列进入和释放顺序、租约所有者变更、子进程区间、切库前后 root 及 generation、重启状态。

执行记录为 `NOT_RUN`。
