# 共享分支与设备分支的拓扑取舍

Type: grilling
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

在本地同步协议和冲突模型明确后，决定是否继续让所有桌面设备直接共享同一远端分支，或引入设备分支作为降低自冲突的过渡层。比较冲突面、用户可理解性、离线行为、自动推送语义、历史兼容和迁移成本。账号体系与服务端仲裁不在本票范围。

若继续共享分支，必须写出为什么单写入协调与恢复协议足以满足健康闭环。若采用设备分支，必须写出无需账号系统时的设备标识、合并入口和数据安全边界。

## Answer

继续让所有桌面设备使用各自当前分支的同一 upstream 远端分支，不引入默认设备分支，详细决策见 [ADR-0033 共享分支拓扑与本地恢复边界](../../../docs/adr/0033-shared-branch-topology.md)。

- 当前事故来自本地 Git 操作竞态、派生写入交错和恢复不完整，single-writer queue、vault lease、事务边界、冲突模型和恢复协议直接针对这些根因。设备分支不能消除单设备内部竞态，反而会增加设备身份、远端分支生命周期和合并入口。
- 保持现有分支和 upstream 兼容，不改写既有远端历史，不要求重新 clone，不批量创建或删除远端设备分支。
- 成功 fetch 后仅落后时自动 fast-forward。双方均有独立提交时先进入 `blocked`，等用户选择整合或恢复。整合发生内容冲突时才建立冲突事件。禁止 force push。
- 离线设备继续在本地分支提交，网络恢复后重新 fetch 并比较 tracking OID，再决定短路、push 或整合。不会因离线创建临时设备分支。
- detached HEAD、无 upstream、远端分支删除或重命名、多 remote 无法唯一确定目标时进入诊断，不自动 checkout、创建分支、改 remote 或猜测目标。
- recovery ref、bundle、patch 和 journal 只保留本地，不能推送到共享远端，也不作为设备分支使用。
- 按完整 upstream 绑定同步，唯一 remote 不能代替缺失的分支绑定。设备分支保留为未来多人协作或共享分支验收不达标时的独立评估方向。

## Evidence

- [保留 Git 编排还是重做本地同步内核](009-local-sync-engine-route.md)中的实验表明，现有 GitService 解析了 remote，但部分路径按本地分支名构造远端目标，异名上游可能被改绑。
- [同步 UX 统一与 Agent 修复入口](../../../docs/tickets/DEV-073-sync-ux-unification.md) 已确定默认 rebase、可选 merge 和禁止 force push。
- [无远端变化自冲突的验收标准与压力矩阵](../../../docs/research/self-conflict-acceptance.md) 要求双设备空同步和真实跨设备冲突分别验收。

