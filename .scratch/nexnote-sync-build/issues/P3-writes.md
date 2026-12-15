# 应用写盘与派生写入事务

Stage: P3
Status: in_progress
Owner: Codex (2026-12-15)
Blocked by: [GitAdapter、分支绑定与提交隔离](P2-git-adapter.md)

## 代码范围

接入 `packages/main/src/fs/`、`ipc/fs-handlers.ts`、`confidence/confidence-service.ts`、配置、Agent、二进制编辑与 sidecar 写入。检查 `packages/renderer/src/binary-host/session.ts` 的保存边界。

依据[派生写入事务](../../../docs/adr/0029-derived-write-transaction-boundary.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [ ] 盘点并接管全部应用写入口，Git 操作期间允许内存编辑，写盘排队并关联父操作。多文件变更按 journal 和指纹验证，外部漂移拒绝覆盖。
- [ ] confidence 在稳定源提交后至多产生一次独立派生提交。watcher 回声不得再次触发写入，必要派生失败时保留源提交并阻止不完整推送。
- [ ] 运行 E3、E8、E12 对应场景，覆盖中途断电、重复事件、外部编辑、文本和二进制的两份内容。

## 测试证据

待提交入口清单、写入批次及父操作、journal 阶段、文件指纹、源和派生提交关系、崩溃后逐文件校验。

执行记录为 `NOT_RUN`。
