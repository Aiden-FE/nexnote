# 保留本地内容的恢复协议研究

日期：2026-12-14

## 结论摘要

现有 \`preserveLocalAndAbortRebaseOrMerge\` 在 rebase 暂停时导出 patch，再执行 \`git rebase --abort\`，并返回 \`replayed: 0\`。根据 Git 官方语义和真实仓库实验，\`rebase --abort\` 已经把 HEAD 恢复到 rebase 开始前的原始分支，因此默认追加 \`git am\` 会重复应用已经存在的本地提交。建议保留 \`replayed: 0\`，取消 abort 后默认回放，改用 recovery ref 或 bundle 保存精确提交引用，patch 作为审计和跨基线恢复辅助。

## 现有实现与证据

- \`packages/main/src/git/git-service.ts:618-717\` 读取 \`orig-head\` 和 \`onto\`，导出 \`base..originalHead\` 的 patch，执行 \`rebase --abort\`，验证 HEAD 等于 \`originalHead\`，返回 \`replayed: 0\`。
- \`packages/main/tests/git-service.test.ts:1394-1433\` 的真实 rebase 测试验证本地 HEAD、文件内容和 patch 均保留，并明确断言 \`replayed === 0\`。
- merge 状态当前直接执行 \`git merge --abort\`，不保存冲突期间对文件的额外修改，也不生成精确恢复引用。
- \`docs/adr/0016-vault-config-layout-out-of-git.md:27-33,51\` 和 \`docs/tickets/DEV-083-no-config-sync.md:31-69\` 要求 \`format-patch → abort → git am --3way\`，这与当前实现和 Git abort 语义不一致。

## Git 官方语义

- [git-rebase](https://git-scm.com/docs/git-rebase) 的 \`--abort\` 会终止 rebase，并把 HEAD 重置到原始分支。
- [git-am](https://git-scm.com/docs/git-am) 的 \`--abort\` 会恢复 am 开始前的分支，并回退已经应用的补丁。
- \`git am --3way\` 发生冲突时会留下 \`rebase-apply\`，等待 \`--continue\`、\`--skip\` 或 \`--abort\`。部分应用不能计为完整成功。
- [git-format-patch](https://git-scm.com/docs/git-format-patch) 生成邮件格式补丁。普通 patch 序列不能完整表达 merge commit 图结构。
- [git-merge](https://git-scm.com/docs/git-merge) 的 \`--abort\` 尝试恢复 merge 开始前状态。冲突暂停后直接修改冲突文件的内容可能被 abort 覆盖。

## 实验结果

实验使用 Git 2.56.0.windows.2。

### Rebase abort 已保留本地提交

构造本地 commit 与远端冲突后启动 rebase。冲突时 \`.git/rebase-merge/orig-head\` 等于本地 HEAD，执行 \`git rebase --abort\` 后 HEAD 和工作树都恢复到该本地 commit。因此在同一 HEAD 上执行 \`git am\` 会重复应用本地提交，可能形成空补丁或新的冲突。

### \`git am --3way\` 可部分应用后暂停

两个 patch 中第一份成功、第二份冲突时，第一份已经形成 commit，第二份留下 \`rebase-apply\`。执行 \`git am --abort\` 会撤回第一份已应用 commit，恢复到 am 开始前的 HEAD。patch 文件仍存在，但不能把部分应用计为完成。

### Merge abort 可能覆盖暂停期间的冲突文件修改

merge 冲突后修改冲突文件，再执行 \`git merge --abort\`，文件会回到 merge 开始前版本。与冲突无关的未提交文件通常保留，但应用不能依赖这个行为保护用户内容，必须在 abort 前保存冲突文件和 index 证据。

### Merge commit 与 patch 数量不等价

\`git format-patch base..mergeCommit\` 默认输出线性父提交 patch，merge commit 本身不能作为等价的独立 patch。仅以 exported patch 数量等于 ahead commit 数量作为充分条件，会拒绝或错误处理包含 merge commit 的历史。

## 建议的恢复协议

### Rebase

1. 在 vault lease 和 single-writer queue 内重新采集状态。
2. 记录 \`originalHead\`、\`onto\`、base、冲突文件、工作树和 index 快照。
3. 创建 \`refs/nexnote/recovery/<operationId>\` 指向 \`originalHead\`，必要时同时生成 bundle。
4. 将 patch、manifest、快照摘要和操作元数据写入 \`.nexnote/.rebase-recovery/<operationId>/\`。
5. 验证 recovery ref 和 manifest 持久化成功后执行 \`git rebase --abort\`。
6. 验证 HEAD 恢复为 \`originalHead\`，rebase 状态目录消失，工作树和 index 可诊断。
7. 默认不执行 \`git am\`。返回 \`replayed: 0\`，并记录“本地提交已由 abort 原样保留”。
8. 若 HEAD 未恢复、原始提交不可达或用户明确要求跨基线重放，进入 \`blocked\`，保留 recovery ref、bundle、patch 和当前状态。

### Merge

1. abort 前保存冲突文件的字节副本、index 状态和工作树摘要。
2. 创建 recovery ref 指向 merge 开始前 HEAD，并记录 \`MERGE_HEAD\`。
3. 执行 \`git merge --abort\`。
4. 验证 HEAD、工作树、index 和 merge 状态目录。
5. 若 abort 覆盖了暂停期间修改，将备份恢复为待人工处理的冲突事件，不自动覆盖。

### 显式 patch 或 bundle 重放

只有用户或 doctor 明确选择跨基线恢复时才执行。先验证目标 HEAD、manifest 和 recovery ref，再用 \`git am --3way\` 按顺序执行。任一 patch 失败时保持 \`blocked\`，保留 \`rebase-apply\`、已应用数量和当前 patch，不自动 \`--skip\` 或 \`--abort\`。重试使用 operationId、patch hash 和 recovery ref 幂等去重。

## \`replayed: 0\` 的决策

\`replayed: 0\` 允许，且是默认 preserve-local-and-abort 路径的正确结果。它表示本地提交通过 abort 恢复，不能解释为内容丢失。建议结果增加：

- \`preservedHead\`
- \`recoveryRef\`
- \`exported\`
- \`replayed\`
- \`replayStatus: not-needed | completed | blocked\`

只有显式跨基线重放时，\`replayed\` 才应大于零。恢复成功条件是原始本地 HEAD、工作树和恢复证据可验证，而不是 patch 已回放。

## 结论

当前 \`format-patch → rebase --abort\` 基础方向可保留本地提交，但缺少 recovery ref/bundle、merge 前工作树备份、manifest、幂等重试和失败状态。默认追加 \`git am\` 会重复应用已由 abort 保留的本地 commits，并在部分 patch 失败时引入新的暂停状态。

应采用“精确引用保留为主，patch 作为审计和跨基线恢复辅助”的协议。保留 \`replayed: 0\`，并把恢复结果定义为原始 HEAD、工作树和证据是否验证通过。

## 证据来源

- \`packages/main/src/git/git-service.ts:618-717\`
- \`packages/main/tests/git-service.test.ts:1394-1433\`
- \`packages/main/src/git/git-sync-doctor.ts:627-675\`
- \`docs/adr/0016-vault-config-layout-out-of-git.md:27-33,51\`
- \`docs/tickets/DEV-083-no-config-sync.md:31-69\`
- [Git rebase documentation](https://git-scm.com/docs/git-rebase)
- [Git am documentation](https://git-scm.com/docs/git-am)
- [Git format-patch documentation](https://git-scm.com/docs/git-format-patch)
- [Git merge documentation](https://git-scm.com/docs/git-merge)
