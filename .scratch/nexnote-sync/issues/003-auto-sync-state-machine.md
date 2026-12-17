# 自动同步状态机与请求合并语义

Type: grilling
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

在 Git 操作协调边界确定后，决定自动同步如何建模为可观测状态机。需要定义触发源、请求去重/合并、手动同步优先级、vault 切换、网络失败退避、进行中操作的再次触发、成功/失败后的下一跳，以及“远端引用未变化”时的短路条件。

结论必须保证自动同步持续开启时不会因定时器、IPC 和文件写入触发多个互相打架的同步流程。

## Answer

采用由 vault single-writer queue 驱动的可观测自动同步状态机，详细架构决策见 [ADR-0028 自动同步状态机与请求合并](../../../docs/adr/0028-auto-sync-state-machine.md)。

- 状态集合为 `idle`、`scheduled`、`pending`、`running`、`backoff`、`blocked` 和 `paused`。自动同步默认启用，`paused` 只表示没有活动 vault 或用户明确关闭。
- 定时器、文件变化、窗口恢复、网络恢复和自动同步 IPC 请求合并为一个自动同步请求，保留首次/最近触发时间和触发来源。运行中的新请求只设置 `rerunRequested`，事务结束后重新采集快照，最多追加一次实际同步。
- 队列严格 FIFO。手动同步不被自动同步取消或插队，自动同步不能无限插队。每个请求记录 `requestId`、`parentOperationId`、状态迁移、退避次数、错误码和快照引用。
- `sync` 是单一父事务。先在同一事务内 flush 应用待提交写入，再 fetch 已绑定的上游。根据[保留 Git 编排还是重做本地同步内核](009-local-sync-engine-route.md)的决策，短路须验证 ahead 和 behind 均为 0、工作树与 index 安全，且无残留操作或未确认的写入和推送。
- 应用写入只触发自动提交防抖，不直接触发远端同步。同步运行期间产生的写入在事务结束后先自动提交，再按新快照决定是否追加同步。未经登记的外部工作树修改进入外部编辑冲突或 `blocked`，不能被自动提交或覆盖。
- 成功和短路后按基础间隔重新安排单次 timer。可重试网络错误按 `1、2、4` 倍退避并在成功后复位。冲突、认证、Git 状态残留和无法确认 lease 所有者的错误进入 `blocked`，停止无界重试。
- lock-blocked 请求保持 pending，在观察窗口内退避检查，OS 锁明确释放后主动唤醒。超过窗口仍无法确认所有者状态时显示 `blocked`，元数据只供诊断，不能据此抢锁。
- 手动同步可以绕过自动退避，但不能绕过 lease、活动 Git 操作或冲突安全门。配置变更等当前事务结束后生效，正在进行的 rebase/merge 不被改写。
- vault 切换等待活动事务完成，按 FIFO 完成屏障前的手动/恢复/doctor 请求，取消尚未开始的自动同步并记录原因，再切换 root、lease 和 watcher。旧 timer 失效，新 vault 重新建立调度。
- 启动或打开 vault 时先完成 lease、Git 状态和 watcher 检查，再按基础间隔安排首次同步。发现未完成 Git 状态时保持 `blocked`。dismiss 只关闭提示，不代表修复成功。

## Evidence

- `packages/main/src/git/git-service.ts` 同时存在自动提交 `autoTimer` 和自动同步 `autoSyncTimer`。当前 flush 依赖计时器是否仍存在，无法覆盖已经开始执行的回调。
- `packages/main/src/ipc/git-handlers.ts` 的 `git:sync`、`git:configureAutoSync` 与自动 timer 分别调用 GitService，没有统一的请求合并和状态迁移合同。
- `packages/shared/src/types/settings.ts` 的自动同步默认间隔为 300 秒，0 表示用户显式关闭；该默认保持不变。

