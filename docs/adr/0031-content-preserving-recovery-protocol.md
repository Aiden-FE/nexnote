# ADR-0031 保留本地内容的恢复协议

- 状态：accepted
- 日期：2026-12-14
- 触发：同步可靠性地图中的《保留本地内容的恢复协议》

现有恢复设计要求 `format-patch → abort → git am`，但 Git 的 `rebase --abort` 已经把分支恢复到 rebase 开始前的本地 HEAD，默认再回放同一批 commits 会重复应用内容。恢复协议改为“精确引用保留为主，patch 作为审计和跨基线恢复辅助”，并允许默认结果为 `replayed: 0`。

rebase 或 merge abort 前，在 single-writer queue 和 vault lease 内创建 `refs/nexnote/recovery/<operationId>`，保存必要 bundle、patch、manifest、工作树/index 快照和操作证据。abort 后验证 HEAD、工作树、index 及状态目录。merge 还必须保存冲突文件字节副本，因为 abort 可能覆盖冲突期间的修改。只有用户或 doctor 明确选择跨基线恢复时才执行 `git am --3way`，部分失败保持 blocked，禁止自动 skip 或 abort。

## Consequences

- 本地 commits 不会因为恢复动作被撤回，也不会因重复 `git am` 产生重复提交。
- `replayed: 0` 表示本地提交已由 abort 原样保留，结果必须同时返回 `preservedHead`、`recoveryRef` 和 `replayStatus`。
- [恢复证据保留规则](../../.scratch/nexnote-sync/issues/010-rollout-and-observability.md)要求独立管理备份和恢复引用。日志轮转不得删除恢复材料或未完成事务的 journal。
- ADR-0016 中关于 abort 后默认回放 patch 的恢复部分由本 ADR 修订，其 vault 配置和布局迁移决策继续有效。
