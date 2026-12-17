# 单写入协调器、租约与生命周期

Stage: P1
Status: verified
Owner: Codex (2026-12-15)
Blocked by: [真实 Git 测试与故障复现](P0-git-harness.md)

## 代码范围

建立独立 TypeScript 内核的队列和租约。接入 `packages/main/src/index.ts`、`vault/vault-session.ts`、`ipc/vault-handlers.ts`、`fs/watch-service.ts` 的切换与退出边界。

依据[单写入协调器与锁边界](../../../docs/adr/0027-vault-git-single-writer-coordinator.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 同库严格 FIFO，快照、子进程、写入、结果记录全程持有 OS 锁。owner token、PID、启动时间和心跳仅供诊断。双进程验证无重叠。
- [x] 切库先等待活动操作、排空用户保存，取消或合并未开始的自动请求并记录原因。超时阻塞，不强杀、不盲抢锁。未安全保存不得退出。
- [x] 运行 E2、E7、E8 的协调器场景，覆盖旧进程、锁占用、崩溃残留和旧 watcher 迟到。

## 测试证据

2026-12-15，Windows x64，Node 22.20.0、Git 2.56.0.windows.2、pnpm 11.7.0。7e58fdf 接入 VaultCoordinator、SQLite BEGIN EXCLUSIVE、原子心跳、生命周期与 watcher。复审后在切换和退出期间冻结输入并等待保存，doctor 在锁内重验，整合及推送前检查租约，操作事件按库写入 userData。当前默认事务观察超时 120 秒，切换排空超时 30 秒。

[active-manual](../evidence/P1/active-manual-c977dac8-bce3-4642-aa92-3f1f596c5198.jsonl)、[active-timer](../evidence/P1/active-timer-243871c6-a23e-4c4a-ba1c-2e1676883994.jsonl)、[fifo](../evidence/P1/fifo-cbd3ff74-5088-46e0-ab39-1e4b13adb8b1.jsonl)、[lease-crash](../evidence/P1/lease-crash-11cc9276-4359-4176-95bf-acb4fc6e0fec.jsonl)、[save-before-switch](../evidence/P1/save-before-switch-abc97f53-9221-4758-aee4-a3375460934c.jsonl)、[switch](../evidence/P1/switch-16b09c8c-5eda-45d2-8e62-9c002e38b712.jsonl)、[timeout](../evidence/P1/timeout-7258bd0c-183a-4536-80c4-7880210c4ed6.jsonl)、[watcher](../evidence/P1/watcher-9213461b-eae7-4b91-bf92-e1c3b08abcd7.jsonl)

- E2 手动、定时和队列各 1 次，活动提交阻塞期间未再进入同步，释放后仅 1 个用户提交。E7 切库排空、旧 watcher 和保存失败各 1 次。E8 持锁进程退出和超时各 1 次。完整分阶段压力归 P6，尚未运行。
- pnpm exec vitest run packages/main/tests/sync packages/main/tests/ipc-registrar.test.ts packages/main/tests/vault-session.test.ts packages/main/tests/watch-service.test.ts packages/main/tests/git-sync-doctor.test.ts 通过 105/105。设置 ELECTRON_OVERRIDE_DIST_PATH 指向 node_modules/electron/dist 防止单测导入自动下载。未运行 Electron 成品。
- pnpm exec vitest run packages/main/tests/git-service.test.ts 初始 12 项失败。修复运行时目录引入脏状态、旧测试清理未等待事务、Git 配置隔离、目录 junction 后 74 通过，Windows 文件 symlink 1 项跳过，POSIX 仍需覆盖。pnpm exec tsc -p packages/main 和 packages/renderer 通过。
