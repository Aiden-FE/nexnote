# ADR-0030 三类冲突的统一状态与事件模型

- 状态：accepted
- 日期：2026-12-14
- 触发：同步可靠性地图中的《三类冲突的统一状态与事件模型》

NexNote 将 Git rebase/merge 冲突、文本外部修改和二进制编辑器保存冲突分别建模为独立 Conflict Incident，并用共享证据字段、生命周期和 vault 聚合状态连接它们。这样 UI、自动同步和 doctor 可以区分远端整合失败、无远端变化的本地自冲突、编辑器外部漂移与二进制乐观锁失配。

事件生命周期为 `detected`、`classified`、`awaiting-action`、`resolving`、`resolved`，另有 `blocked`、`aborted`、`stale`、`dismissed`。Git 冲突按远端整合、自冲突、残留操作和未合并索引细分，只有有充分证据时才标记 self-conflict。所有解决动作进入 write gate，完成后必须重新采集快照。严格白名单只允许无损应用自有文件自动修复，用户内容和二进制冲突保留给人工处理。

## Consequences

- 自动同步能明确表达排队、暂停、修复中、需人工处理和已恢复，避免把不同层级问题混成一个提示。
- 一个 vault 可以同时保留多个独立冲突事件，聚合状态只在所有阻塞事件验证完成后恢复。
- 事件日志与当前投影分离。按[运行观测与自愈决策](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)分库存储诊断记录，未解决事件及其所需证据不随普通日志轮转。
- 需要覆盖事件去重、self-conflict 证据门槛、部分路径解决、doctor TOCTOU 和二进制副本保留测试。
