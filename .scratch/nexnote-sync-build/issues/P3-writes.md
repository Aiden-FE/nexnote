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

2026-12-15，Windows x64，Git 2.56.0.windows.2、Node 22.20.0。阶段性验证，票据继续执行。

[confidence](../evidence/P3/confidence-de76d425-0609-4340-ae58-a64479bf02bf.jsonl)、[derive-failure](../evidence/P3/derive-failure-2fe25b2d-e798-4a2a-8caf-0ba5f4a13743.jsonl)、[echo](../evidence/P3/echo-b004fb39-2610-421e-9519-3225873a787a.jsonl)、[external-drift](../evidence/P3/external-drift-b074f93b-67ed-4cc5-8483-8bff02f28dc7.jsonl)、[resume-batch](../evidence/P3/resume-batch-aa48ac33-a140-413a-b3b7-7b4e2d2492cd.jsonl)

- WriteGate 接入正文写入、二进制保存与导入、元数据、创建笔记、confidence 写回。应用写入登记核对期望 SHA-256。新建笔记正文和 sidecar 共用计划。pnpm exec vitest run packages/main/tests/sync/write-gate.test.ts 和 packages/main/tests/sync/confidence.test.ts 的 E3、E8、E12 子场景各 1 次。中断为 applying 后注入异常，尚需真实进程终止。主进程 tsc 通过。
- 待接管目录操作、重命名、删除、配置、Agent 多文件操作、启动恢复和提交登记持久化。待核对派生提交前后的快照与 watcher 回声、重试协议及剩余写入旁路。完整矩阵 NOT_RUN。
