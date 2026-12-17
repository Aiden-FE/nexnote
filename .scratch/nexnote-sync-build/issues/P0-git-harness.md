# 真实 Git 测试与故障复现

Stage: P0
Status: verified
Owner: Codex (2026-12-15)
无前置实施票。

## 代码范围

在 `packages/main/tests/` 建立真实 Git 临时仓库、bare remote、双 clone、双进程和可控屏障。复用测试设施，隔离 Git 配置和用户目录。通过 `package.json` 提供无需网络或凭据的独立测试入口。

依据[隔离实验](../../nexnote-sync/issues/009-local-sync-engine-route.md)和[证据模型](../../../docs/research/sync-evidence-model.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 屏障暂停在自动提交计时器已清空、commit 尚未完成处。手动和定时同步分别触发，记录旧版 WORKTREE_DIRTY、HEAD 和远端 OID。区分工作树脏与真实 unmerged index。
- [x] 本地 desk 跟踪 origin/main，记录推错分支与改绑。另一组用例先 fetch 不整合，再次 fetch 时 behind=1，核对文件确实补齐。
- [x] 固化[双端配置删除实验](../../nexnote-sync/issues/010-rollout-and-observability.md)并验证两端原始字节。即使 Git 状态干净也要识别缺失文件。
- [x] 同一种子和屏障顺序可重新运行，失败保留阶段证据。将旧版行为记录为基线，新内核复用相同输入验证预期结果。最终不依赖旧实现。

## 测试证据

2026-12-15，Windows x64，Git 2.56.0.windows.2，Node 22.20.0，pnpm 11.7.0。执行 pnpm test:sync，5/5 通过。pnpm exec tsc -p packages/main、pnpm exec eslint packages/main/tests/sync 通过。独立测试使用临时 HOME 和本地 file transport。默认种子 20261215 决定初始正文，屏障顺序固定。可用 NEXNOTE_SYNC_SEED 和 NEXNOTE_SYNC_EVIDENCE 指定输入和输出目录，默认输出到系统临时目录 nexnote-evidence。

[behind](../evidence/P0/behind-e34012a9-661f-42ff-b636-1256dadf35cc.jsonl)、[config](../evidence/P0/config-b9988c41-8cea-4747-96e1-cbb8ec4798de.jsonl)、[desk](../evidence/P0/desk-e2613bc6-c680-4ef3-87f4-012f81ff0b2e.jsonl)、[manual](../evidence/P0/manual-86810296-8e2a-474a-a65a-93ee19a198c4.jsonl)、[timer](../evidence/P0/timer-241d49db-ceb6-468b-acad-2e3cb469bb34.jsonl)

- 手动、定时各 1 次。自动提交排队 → 独立进程 pre-commit 屏障 → pending=false → sync 报 WORKTREE_DIRTY → 释放 → 重试成功。观测窗口内 HEAD、tracking 和 bare main 均为 aea9cb6，未合并项为空。
- 异名上游 1 次。desk 推错到新分支并改绑。重复 fetch 1 次。原先落后 1 个提交，成功补齐。
- 双端配置 1 次。两机初始原始字节相同，移除跟踪后 A 保留，B 快进丢失，状态干净。

仅用于确认历史行为。P2、P4、P5 分别用相同输入替换旧版探针，要求保持绑定、等待提交、保留两机配置。完整发布矩阵 NOT_RUN。
复审后补测 [Config 迁移](../evidence/P0/config-0b603728-ae18-4597-8c26-675aaf4ed73a.jsonl) 1 次。A 在取消跟踪时才新增忽略规则，两端正文未变，B 仍丢失配置。补充失败后的逐项独立取证。类型检查前置修复单列在 eb4b4b1。
