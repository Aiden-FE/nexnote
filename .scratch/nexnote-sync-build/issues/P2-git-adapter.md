# GitAdapter、分支绑定与提交隔离

Stage: P2
Status: verified
Owner: Codex (2026-12-15)
Blocked by: [单写入协调器、租约与生命周期](P1-coordinator.md)

## 代码范围

在 `packages/main/src/git/` 提取独立 Git 执行能力，审查 `git-runtime.ts`。替换 `git-service.ts` 的目标解析、隔离 index、提交与推送路径。

依据[共享分支拓扑](../../../docs/adr/0033-shared-branch-topology.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 完整绑定本地 ref、remote、目标 ref 和 tracking ref，拒绝猜测分支、隐式改绑及强推。目标失效或漂移时安全阻塞。
- [x] 隔离 index 只接收已登记批次，保留用户暂存区独有内容和未登记变更。校验空提交、二进制摘要、特殊路径与换行。
- [x] 运行 E0、E10 和 E11 的 Git 场景。验证异名上游只更新既定远端分支，重复 fetch 后仍能识别落后。

## 测试证据

2026-12-15，Windows x64，Git 2.56.0.windows.2、Node 22.20.0、pnpm 11.7.0。GitAdapter 固定 upstream 与端点，手动和自动提交核对登记批次、实际 blob 和真实 index。复审补测外部 git add，发现 reset 覆盖暂存版本，已改用 index.lock 下比较、独立副本对齐与原子替换。提交期间出现漂移会保留新暂存版本并阻塞。

[active-manual](../evidence/P2/review/active-manual-5433513f-d72f-4f10-a56b-e961d97344cf.jsonl)、[active-timer](../evidence/P2/review/active-timer-41ed449b-dc4e-41ac-88f4-feecfc31b273.jsonl)、[batch](../evidence/P2/review/batch-04fefa3b-61b7-400d-afd9-9e7f31b8766c.jsonl)、[batch](../evidence/P2/review/batch-95181a00-7ef6-489b-a482-8d814e2dd386.jsonl)、[behind](../evidence/P2/review/behind-b5f8f12f-9b9a-4292-8d14-26e49d41ba72.jsonl)、[clean](../evidence/P2/review/clean-882dfc52-d505-499b-861c-b0bd46597ec4.jsonl)、[deleted](../evidence/P2/review/deleted-de91ab34-07b5-4054-8a77-6a1bc69fb431.jsonl)、[desk](../evidence/P2/review/desk-2b138003-529b-458a-9efa-b2a3be9e9cc2.jsonl)、[detached](../evidence/P2/review/detached-0d8a358a-9537-486e-8951-6c59399576da.jsonl)、[diverged](../evidence/P2/review/diverged-b6ab710a-61cd-4312-ada3-08ba6e7a7551.jsonl)、[drift](../evidence/P2/review/drift-9dbe7648-4d26-47f7-bb80-ed098ee78317.jsonl)、[fs-register](../evidence/P2/review/fs-register-7a589323-73a1-4818-8821-ef05b1916d33.jsonl)、[index-drift](../evidence/P2/review/index-drift-ec84419d-44c9-4a2a-a69c-3a01564909d5.jsonl)、[index-drift](../evidence/P2/review/index-drift-f28d31a4-4d5a-4737-a2d8-52c964fff913.jsonl)、[unset](../evidence/P2/review/unset-05566768-15e3-4807-b69c-119f8b3495e1.jsonl)

- pnpm exec vitest run packages/main/tests/sync/upstream.test.ts packages/main/tests/sync/race.test.ts packages/main/tests/sync/batch.test.ts packages/main/tests/git-sync-doctor.test.ts 60/60。另跑 batch.test.ts 3/3（新增生产写盘入口 1 项）。E0 干净同步、E10 异名推送和重复 fetch、E11 分叉阻塞均各 1 次。显式 merge 的真实冲突另在 Git 套件验证。恢复交互和压力次数由 P5/P6 跟进。
- pnpm exec vitest run packages/main/tests/git-service.test.ts packages/main/tests/network-proxy-git.test.ts，74 通过，Windows 文件 symlink 和 git-http-backend 场景共 3 项跳过。pnpm exec tsc -p packages/main 通过。P3 继续接管其他写盘和重启恢复。
