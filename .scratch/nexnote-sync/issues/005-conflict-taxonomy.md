# 三类冲突的统一状态与事件模型

Type: grilling
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

定义并统一三类状态：Git rebase/merge 冲突、编辑器外部文件修改冲突、二进制编辑器冲突。需要决定共享事件字段、生命周期、用户可见状态、哪些状态能自动修复、哪些状态必须冻结写入，以及如何避免 UI/doctor 把不同层级混成一个“同步冲突”。

结论必须与同步事故证据模型对齐，并能在自动同步仍开启时清楚解释“正在排队、已暂停、可自愈、需人工处理和已恢复”。

## Answer

采用独立冲突事件、共享证据字段和 vault 聚合状态，详细架构决策见 [ADR-0030 三类冲突的统一状态与事件模型](../../../docs/adr/0030-conflict-incident-model.md)。

- 三类冲突分别建模为 `git-integration`、`external-edit` 和 `binary-editor`，每个事件绑定 vault generation、路径或 Git 操作，不能合并成单一“同步冲突”。同一 vault 可以存在多个事件。
- 事件共享 `incidentId`、kind、phase、severity、repairability、vaultRoot、vaultGeneration、operationId、parentOperationId、相关路径、触发源、检测时间、快照引用、错误码、动作、解决时间和结果。正文、二进制内容、凭据和完整远程 URL 不进入事件。
- 生命周期为 `detected → classified → awaiting-action → resolving → resolved`，并允许 `blocked`、`aborted`、`stale`、`dismissed`。dismissed 只关闭提示，不能表示修复完成。resolved 必须有新的状态快照和结果证据。
- Git 冲突细分为 `remote-merge-conflict`、`self-conflict`、`residual-operation-state` 和 `unmerged-index`。只有 tracking OID 未变化、本地异常状态存在且有操作重叠、派生写入交错、状态残留或因果断裂证据时，才能标记 self-conflict。
- Git 冲突冻结该 vault 的应用 Git 写入和应用写盘，只允许诊断、备份和明确 doctor 修复。外部编辑冲突冻结相关文本路径的自动保存与派生写回，并阻止涉及该工作树的 commit、整合和 push。二进制冲突冻结相关编辑会话的保存和 reload 覆盖，其他无未验证 dirty 的工作可以继续。
- 自动修复使用严格白名单。只有应用自有文件且规则可证明无损时允许 doctor 修复。用户笔记、二进制或未知文件必须人工处理，优先提供保留本地内容并中止的路径。
- 文本动作包括 keep-local、take-disk、save-as-copy，二进制动作包括 keep-editor-copy、reload-disk、save-as-copy，Git 动作包括 resolve-and-continue、preserve-local-and-abort 和明确确认的 force-abort。所有动作都进入 write gate 并重新建立文件或仓库基线。
- doctor prepare/execute 作为关联事件的子操作。prepare 只读，execute 重新获取 lease、重新快照并入队；TOCTOU 失败、ticket 过期或状态漂移只更新证据，不清除事件。
- 事件按稳定指纹去重，已 resolved 的事件遇到新指纹时创建新 incidentId。多文件 Git 冲突使用一个父事件关联多个路径子状态，所有必需路径验证完成后父事件才可 resolved。
- 同时保留 append-only 事件记录和当前事件投影。投影用于 UI 和队列判断，持久化位置、保留周期和轮转策略见[旧库迁移、运行观测与单内核发布方案](010-rollout-and-observability.md)。
- vault 聚合状态按安全优先级阻塞自动同步。未解决 Git 冲突最高，影响版本化文件的外部或二进制冲突次之；只有所有阻塞事件 resolved 且新快照稳定，自动同步才能回到 scheduled 或 idle。

