# 派生写入、自动提交与同步的事务边界

Type: grilling
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

决定文档写盘、confidence frontmatter、索引/sidecar 等应用派生写入如何与自动提交及自动同步衔接。需要明确写入来源登记、文件监视事件、提交快照、失败重试和同步前 flush 的原子性，避免应用自己产生的派生变化被误判为外部冲突或在同步中途改变工作树。

结论必须覆盖当前 `confidence-service.ts` 直接改写 Markdown 后调用 `scheduleAutoCommit` 的路径，并给出不丢失用户编辑的事务语义。

## Answer

采用应用写入批次与 Git single-writer queue 共享的事务边界，详细架构决策见 [ADR-0029 派生写入与自动提交事务边界](../../../docs/adr/0029-derived-write-transaction-boundary.md)。

- 文档、二进制、版本化 sidecar、配置写入、rename、delete、restore、Agent 单文件写入和多文件写入全部进入 `write gate`；只读索引、SQLite 缓存和 userData 状态不进入。
- 多文件操作先生成写入计划和临时文件，全部准备成功后按固定顺序替换目标。文件系统不承诺跨文件原子性，但 journal 记录 `prepared`、`applying`、`applied`、`failed` 阶段和每个文件的原始指纹、期望 hash、临时文件及父操作标识。
- confidence 写回前验证文件指纹和 vault generation。发现外部漂移时拒绝覆盖，保留用户内容，进入外部冲突或 `blocked`。写入登记升级为包含路径、`operationId`、`parentOperationId`、期望 hash 和结果的操作级登记，watcher 事件按标识去重。
- 自动提交提交已验证的版本化应用变化。`debounceMs=0` 只跳过额外防抖，仍遵守最小提交间隔，重复摘要和路径合并为一个队列意图。
- confidence 先在源文件 commit 完成后的稳定快照上计算，再执行最多一个独立派生 commit。派生 commit 不重复触发同一源提交的 confidence 计算，纯派生 commit 不计入 confidence 历史；混合用户内容的 commit 仍计入。
- confidence 计算可在队列外使用不可变输入执行，写回前必须重新验证 source HEAD、vault generation 和目标文件指纹。结果过期则丢弃并重新排队。
- `confidenceFrontmatter=true` 时 frontmatter 属于同步必需数据。源 commit 可以保留，但派生写入失败进入 `derived-write-blocked`，父同步事务不得 push 未完成状态。功能关闭时不产生该写入，也不阻塞同步。
- 应用写入失败不回滚已完成的用户内容提交。临时文件、journal 和源文件保留给幂等重试或 doctor，目标内容 hash 已匹配时重试视为成功。
- 应用写盘产生的 `origin: app` watcher 事件只确认结果，不再次触发同一 confidence 计算或自动提交；外部事件仍进入索引和冲突检测。

