# 无远端变化自冲突的验收标准与压力矩阵

Type: research
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

定义“其他设备没有变更、远端 ref 没有变化”场景下的健康行为与可量化门槛。需要覆盖自动提交与同步交错、定时器与 IPC 并发、confidence 派生写入、vault 切换、网络抖动、进程重启、rebase 残留和重复事件，并规定冲突率、恢复率、数据保留率与观测证据。

结论将作为实现和发布前的强制回归矩阵，不能用“偶尔通过单元测试”替代。

## Answer

采用 [无远端变化自冲突的验收标准与压力矩阵研究](../../../docs/research/self-conflict-acceptance.md) 作为实现和发布闸门。

- E0–E12 全部纳入强制矩阵，覆盖 single-writer queue、请求合并、confidence 派生写入、vault 切换、网络抖动、进程终止与重启、rebase/merge 残留、重复 watcher/IPC 事件、双设备空同步和真实跨设备冲突。
- E0–E4、E7、E9 每个场景至少 100 次，E5、E6、E8 每个故障注入点至少 50 次，E10–E12 每个场景至少 50 次，再执行 1,000 次混合随机压力并保留随机种子。
- 无远端自冲突率、Git 写入重叠率、错误 vault 写入率和空提交率必须为 0%。用户内容保留率、安全恢复率和证据完整率必须为 100%。可自动恢复的故障必须在规定窗口内 100% 回到 stable。
- 测试必须用屏障注入并保存操作序列、fetch 前后 tracking OID、HEAD、工作树/index 摘要、冲突标记、用户内容 digest、请求合并结果和恢复证据。固定 sleep 不能替代并发屏障。
- 网络失败可以进入 backoff 或 blocked，但不能丢弃请求、无限重试、重复提交或损坏 Git 状态。进程终止后必须 fail-closed，并在重启后稳定恢复或明确 blocked。
- 发布前至少在 Windows 和一个 POSIX 平台通过锁、路径、换行和 watcher 场景。现有未解释的 symlink、CRLF 或 Git 状态测试失败不得直接放行。

## Evidence

- [无远端变化自冲突的验收标准与压力矩阵研究](../../../docs/research/self-conflict-acceptance.md)
- [同步事故证据模型与复现矩阵](../../../docs/research/sync-evidence-model.md)
- `packages/main/src/git/git-service.ts`
- `packages/main/src/git/git-sync-doctor.ts`
- `packages/main/src/confidence/confidence-service.ts`
- `packages/main/src/fs/watch-service.ts`
- `packages/main/tests/git-service.test.ts`
- `packages/main/tests/git-sync-doctor.test.ts`
- `packages/main/tests/app-write-origin.test.ts`
- `packages/renderer/tests/app-origin-change.test.tsx`

