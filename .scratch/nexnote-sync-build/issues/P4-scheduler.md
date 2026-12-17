# 自动同步状态机与请求调度

Stage: P4
Status: verified
Owner: Codex (2026-12-15)
Blocked by: [应用写盘与派生写入事务](P3-writes.md)

## 代码范围

由 SyncEngine 接管定时、网络恢复、唤醒和文件事件。迁移 `packages/main/src/ipc/git-handlers.ts` 和 `packages/renderer/src/features/git/index.tsx` 的调度入口。

依据[自动同步状态机](../../../docs/adr/0028-auto-sync-state-machine.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 默认开启，界面卸载不影响调度。自动请求合并，手动操作保持 FIFO。flush、fetch、整合、push 共用父事务，等待已开始的提交。
- [x] 按 ahead/behind 选择安全短路、普通 push、fast-forward 或分叉阻塞。未知状态拒绝写入。网络退避、外部锁、未确认推送和重启均不得丢待办。
- [x] 运行 E0–E2、E7–E11 对应场景，验证 100 次触发合并、至多一次追加同步、无本地自冲突和重复提交。

## 测试证据

2026-12-15，Codex，Windows x64，Node 22.20.0，Git 2.56.0.windows.2，seed 20261215。

- 主进程 SyncEngine 接管调度，移除 renderer 配置 IPC 与旧同步计时器。打开库读取默认 300 秒或已保存的暂停设置，唤醒、联网、外部文件变化进入同一状态机。同步中写入由队列先落盘再追加一次同步。
- pnpm test:sync 共 12 文件 50/50。最后一轮各一次 [双端空同步](../evidence/P4/dual-empty-114f03c3-7dae-4fba-a569-ea14979a5968.jsonl)、[同步中保存](../evidence/P4/save-rerun-47ff1af5-9e03-4e40-9f6f-93b3c75e5228.jsonl)、[锁占用时重启](../evidence/P4/lock-restart-5bbf22ed-6621-425a-bd7b-9ed05d1dfc80.jsonl)、[推送后进程退出](../evidence/P4/push-exit-74224098-9869-4e58-930c-5972c822c1e9.jsonl)、[分叉阻塞](../evidence/P4/auto-diverged-f360c5a9-e189-4caf-bca4-ad22b8b0e1cf.jsonl)。调度器用虚拟时钟分别合并排队及运行期间各 100 次触发。分叉后的显式整合与事故处置在 P5。
- 复审重现切换取消永久阻塞、断线误判、推送退出遗留锁，已补回归。双端使用独立工作树和内核实例。进程退出使用 Node 子进程。界面/IPC/切库 44/45，修复非法路径应清除 lastVaultPath 后针对失败与并发读取重跑 2/2。主进程和渲染 tsc、变更核心目录 eslint 通过。跨平台完整次数及成品 NOT_RUN。
