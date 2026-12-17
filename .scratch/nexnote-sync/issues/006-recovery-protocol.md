# 保留本地内容的恢复协议

Type: research
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

决定 rebase/merge 暂停后的安全恢复协议。需要验证现有 `preserveLocalAndAbortRebaseOrMerge` 的 `format-patch → abort` 行为是否足够，是否必须按 ADR-0016 回放 patch，如何处理 merge 状态、部分应用的 patch、恢复目录、失败回滚和重复执行，并规定任何路径都不能撤回用户本地提交而不留可恢复证据。

结论必须明确 `replayed: 0` 是否允许，或改为恢复引用/临时分支等更可靠的本地协议。

## Answer

采用“精确引用保留为主，patch 作为审计和跨基线恢复辅助”的恢复协议，详细决策见 [ADR-0031 保留本地内容的恢复协议](../../../docs/adr/0031-content-preserving-recovery-protocol.md)。研究报告见 [保留本地内容的恢复协议研究](../../../docs/research/recovery-protocol.md)。

- rebase 的 `git rebase --abort` 会把 HEAD 恢复到 `orig-head`，因此默认追加 `git am` 会重复应用已经存在的本地提交。默认 `preserve-local-and-abort` 保留 `replayed: 0`，其成功条件是原始本地 HEAD、工作树、index 和恢复证据均可验证。
- 在 abort 前创建 `refs/nexnote/recovery/<operationId>`，必要时生成 bundle，并写入 patch、manifest、快照摘要和操作元数据。recovery ref 是精确提交保留，patch 仅作审计或跨基线恢复辅助。
- rebase 恢复流程为重新快照、保存 recovery ref 和证据、执行 abort、验证 HEAD 恢复及 rebase 状态清理。若 HEAD 不可达、状态未清理或证据不完整，进入 `blocked`，不得继续推送。
- merge 恢复前必须保存冲突文件字节副本、index 状态和工作树摘要，记录 `ORIG_HEAD` 与 `MERGE_HEAD`，再执行 `merge --abort` 并验证。abort 覆盖冲突期间修改时，只能恢复为待人工处理事件，不能静默覆盖。
- 只有用户或 doctor 明确选择跨基线恢复时才执行 `git am --3way`。任一 patch 失败时保留 `rebase-apply`、已应用数量和当前 patch，禁止自动 `skip` 或 `abort`。包含 merge commit 时，patch 数量不能等同于 ahead commit 数量。
- 恢复目录和 recovery ref 以 `operationId` 幂等命名。重复执行先验证既有 manifest、patch hash 和 ref，不能重复创建提交或覆盖已有证据。
- 结果契约增加 `preservedHead`、`recoveryRef` 和 `replayStatus`，其中 `replayStatus` 为 `not-needed`、`completed` 或 `blocked`。任何路径都不能在没有恢复引用、备份或可验证证据的情况下撤回本地内容。

## Evidence

- `packages/main/src/git/git-service.ts:618-717` 当前 rebase 路径导出 patch 后 abort，返回 `replayed: 0`；merge 路径直接 abort，没有保存冲突期间修改。
- `packages/main/tests/git-service.test.ts:1394-1433` 的真实 Git 测试验证 abort 后本地 HEAD 和内容仍保留，并断言 `replayed === 0`。
- [保留本地内容的恢复协议研究](../../../docs/research/recovery-protocol.md) 核对了 Git 官方 `rebase`、`merge`、`am` 和 `format-patch` 语义，并记录了 rebase、merge、部分 patch 和 merge commit 实验。

