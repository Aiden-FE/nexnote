# ADR-0029 派生写入与自动提交事务边界

- 状态：accepted
- 日期：2026-12-14
- 触发：同步可靠性地图中的《派生写入、自动提交与同步的事务边界》

NexNote 的文档、confidence frontmatter、sidecar 和 Agent 写盘此前可以绕过 Git 编排边界，且 `git.onCommitted → confidence.refresh → frontmatter write → scheduleAutoCommit` 会形成反馈环。所有应用写盘改为进入同一 write gate，以写入批次、文件指纹、操作级来源登记和运行时 journal 组织，Git commit 只使用已验证的版本化变化。

confidence 在源文件 commit 后的稳定快照上计算，纯派生 commit 不计入 confidence 历史，也不会重复触发同一源提交的计算。开启 frontmatter 时，派生写入是同步必需数据，派生失败保留用户提交但阻止 push。所有写回在最终落盘前重新验证 source HEAD、vault generation 和目标指纹，外部漂移拒绝覆盖并进入冲突处理。

## Consequences

- 应用自身写入不会被 watcher 误判为外部修改，也不会通过 confidence 反馈环无限生成 commit。
- 多文件写入获得可恢复的阶段记录，但文件系统仍不提供跨文件原子性，启动和 doctor 必须处理未完成 journal。
- confidence 派生失败可能暂时阻止同步推送，优先保证跨设备内容完整性。
- 需要新增写入批次、指纹漂移、journal 恢复、派生 commit 排除和幂等重试测试。
