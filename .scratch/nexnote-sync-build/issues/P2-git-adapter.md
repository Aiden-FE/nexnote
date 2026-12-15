# GitAdapter、分支绑定与提交隔离

Stage: P2
Status: in_progress
Owner: Codex (2026-12-15)
Blocked by: [单写入协调器、租约与生命周期](P1-coordinator.md)

## 代码范围

在 `packages/main/src/git/` 提取独立 Git 执行能力，审查 `git-runtime.ts`。替换 `git-service.ts` 的目标解析、隔离 index、提交与推送路径。

依据[共享分支拓扑](../../../docs/adr/0033-shared-branch-topology.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [ ] 完整绑定本地 ref、remote、目标 ref 和 tracking ref，拒绝猜测分支、隐式改绑及强推。目标失效或漂移时安全阻塞。
- [ ] 隔离 index 只接收已登记批次，保留用户暂存区独有内容和未登记变更。校验空提交、二进制摘要、特殊路径与换行。
- [ ] 运行 E0、E10 和 E11 的 Git 场景。验证异名上游只更新既定远端分支，重复 fetch 后仍能识别落后。

## 测试证据

待提交操作前后完整 ref 和 OID、远端分支差异、工作树和 index 摘要、预期与实际提交路径。

执行记录为 `NOT_RUN`。
