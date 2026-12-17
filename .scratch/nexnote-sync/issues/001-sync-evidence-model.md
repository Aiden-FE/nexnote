# 同步事故证据模型与复现矩阵

Type: research
Status: resolved
Resolved: 2026-12-14
Claimed by: Codex

## Question

定义桌面端同步事故的最小可验证证据。需要决定必须记录哪些本地 Git 引用、工作树/index 状态、自动同步请求来源、操作序列、远端引用变化和恢复结果，才能证明“其他设备没有变更或推送”以及区分本地自冲突、远端整合冲突和编辑器外部修改冲突。

现有代码入口包括 `GitService.sync`、`commitAuto`、`commitManual`、`pull`、`push`、`GitSyncDoctor`、`VaultWatchService` 和 confidence frontmatter 写入。结论必须给出可重复的单设备、双设备、无远端变化、并发写入和崩溃恢复场景矩阵，并规定日志脱敏边界。

## Answer

采用“操作序列 + 阶段状态快照 + 结果与恢复”三段式证据合同，并将 E0–E12 作为后续实现与验收的最小复现矩阵。

- 每个 Git 操作必须有 `incidentId`、`operationId`、触发源、操作类型、父操作、开始/结束时间和稳定错误码。
- fetch 前后、整合前后、失败和恢复完成都要记录 branch、HEAD OID、tracking ref/OID、ahead/behind、porcelain、冲突文件摘要、rebase/merge 标记，以及工作树/index 摘要。
- “远端无变化”只能表示观测窗口内 tracking ref 在 fetch 前后保持不变，并附带远端观察时间和结果。不能把它扩展成对其他设备绝对没有操作的证明。
- 自冲突必须同时满足远端 ref 未变化、本地出现异常状态、并且事件序列显示本地操作重叠、因果断裂或状态残留。真实远端变化、编辑器外部修改和二进制编辑器冲突分别归类。
- 恢复成功只有在最终状态稳定、操作标记清理、用户内容摘要保持一致，并且恢复引用或 patch 结果可验证时才算自愈成功。
- 诊断默认只记录 vault 哈希、相对路径哈希、OID、数量、时间和错误码，不记录正文、二进制、凭据或完整远程 URL。

完整字段合同、冲突归类规则和 E0–E12 场景见 [同步事故证据模型与复现矩阵](../../../docs/research/sync-evidence-model.md)。该报告引用了当前 `GitService`、`GitSyncDoctor`、confidence 派生写入、watcher、ADR-0016 和 Git 官方文档。

### 对后续票据的约束

协调器必须为每个操作分配 ID 并把状态快照纳入队列边界。自动同步状态机必须保留触发源和 incident 关联。派生写入必须建立写入到提交的因果链。冲突模型必须采用分层归类。恢复协议必须比较提交 OID 和用户内容摘要。验收票据负责为 E0–E12 增加重复次数、冲突率、恢复率和数据保留率门槛。
