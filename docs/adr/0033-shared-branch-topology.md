# ADR-0033 共享分支拓扑与本地恢复边界

- 状态：accepted
- 日期：2026-12-14
- 触发：同步可靠性地图中的《共享分支与设备分支的拓扑取舍》

NexNote 继续让桌面设备使用当前分支的同一 upstream 远端分支，不引入默认设备分支。现有故障来自本地 Git 编排竞态，设备分支无法解决同一设备内的 timer、IPC、watcher 和派生写入重叠，反而需要设备身份、远端分支生命周期和额外合并入口。single-writer queue、vault lease、事务边界、冲突事件和恢复 ref 已覆盖当前一致性风险。

离线提交保留在当前本地分支，网络恢复后重新 fetch，按[自动同步状态机](0028-auto-sync-state-machine.md)判断分支关系。双方均有独立提交时先阻塞，用户明确选择后才执行 rebase、merge 或恢复。禁止 force push。recovery ref、bundle、patch 和 journal 只保留本地，不进入共享远端。

## 同步目标（2026-12-15 修订）

执行前绑定本地完整分支 ref、remote、远端完整分支 ref 和本地 tracking ref。例如本地 `refs/heads/desk` 可跟踪 `origin` 的 `refs/heads/main`，对应 `refs/remotes/origin/main`。pull、sync、push、doctor 及结果验证共用此绑定。常规推送显式指定目标，禁止按本地名推断远端分支或用 `push -u` 隐式改绑。

detached HEAD、无 upstream、远端分支失效、目标不唯一或执行期间绑定漂移时进入 blocked 诊断。唯一 remote 仅可辅助确定仓库，不能补造缺失的分支绑定。

## Consequences

- 旧 vault 和现有远端分支无需迁移，用户继续使用已有 upstream。
- 共享分支的真实内容冲突仍需人工处理或严格白名单自动修复。
- 设备分支暂不承担降低自冲突的职责，未来只有在共享分支通过实现后验收仍失败或产品需要多人协作时重新评估。
