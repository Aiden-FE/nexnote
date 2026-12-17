# 应用写盘与派生写入事务

Stage: P3
Status: verified
Owner: Codex (2026-12-15)
Blocked by: [GitAdapter、分支绑定与提交隔离](P2-git-adapter.md)

## 代码范围

接入 `packages/main/src/fs/`、`ipc/fs-handlers.ts`、`confidence/confidence-service.ts`、配置、Agent、二进制编辑与 sidecar 写入。检查 `packages/renderer/src/binary-host/session.ts` 的保存边界。

依据[派生写入事务](../../../docs/adr/0029-derived-write-transaction-boundary.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 盘点并接管全部应用写入口，Git 操作期间允许内存编辑，写盘排队并关联父操作。多文件变更按 journal 和指纹验证，外部漂移拒绝覆盖。
- [x] confidence 在稳定源提交后至多产生一次独立派生提交。watcher 回声不得再次触发写入，必要派生失败时保留源提交并阻止不完整推送。
- [x] 运行 E3、E8、E12 对应场景，覆盖中途断电、重复事件、外部编辑、文本和二进制的两份内容。

## 测试证据

2026-12-15，Windows x64，Git 2.56.0.windows.2、Node 22.20.0。阶段性验证，票据继续执行。

[confidence](../evidence/P3/confidence-de76d425-0609-4340-ae58-a64479bf02bf.jsonl)、[derive-failure](../evidence/P3/derive-failure-2fe25b2d-e798-4a2a-8caf-0ba5f4a13743.jsonl)、[echo](../evidence/P3/echo-b004fb39-2610-421e-9519-3225873a787a.jsonl)、[external-drift](../evidence/P3/external-drift-b074f93b-67ed-4cc5-8483-8bff02f28dc7.jsonl)、[resume-batch](../evidence/P3/resume-batch-aa48ac33-a140-413a-b3b7-7b4e2d2492cd.jsonl)

- WriteGate 接入正文写入、二进制保存与导入、元数据、创建笔记、confidence 写回。应用写入登记核对期望 SHA-256。新建笔记正文和 sidecar 共用计划。pnpm exec vitest run packages/main/tests/sync/write-gate.test.ts 和 packages/main/tests/sync/confidence.test.ts 的 E3、E8、E12 子场景各 1 次。中断为 applying 后注入异常，尚需真实进程终止。主进程 tsc 通过。
- 待接管目录操作、重命名、删除、配置、Agent 多文件操作、启动恢复和提交登记持久化。待核对派生提交前后的快照与 watcher 回声、重试协议及剩余写入旁路。完整矩阵 NOT_RUN。

### 2026-12-15 第二轮

- 在相同 Windows 环境使用 21 个 Vitest 文件，205/205 通过。主进程与渲染层 tsc、修改文件 eslint、diff --check 通过。Electron 仅模拟导入，未验证成品。
- 各一次 [重开旧库](../evidence/P3/stale-session-9feefc69-3167-4013-8809-ad79eb4ffe39.jsonl)、[过期正文](../evidence/P3/stale-editor-0703b3c9-263a-4d24-8c82-17ac5b997ede.jsonl)、[硬链接不可用](../evidence/P3/no-links-7c97c10f-3716-4256-9c48-85e153c3b510.jsonl)、[目录改名](../evidence/P3/rename-plan-3ec0443d-4e6f-4c69-92c3-34849923d616.jsonl)。前三项和目录漏登记均先复现再修复。目录链接越界测试在 Windows 上用 junction，原 symlink 需要额外权限。
- 编辑器提交载入正文的 SHA-256，改名时合并正文、目录、链接和 sidecar。Agent 写入校验读取时的正文。配置损坏保留原件，设置写入、Chat、Docx 和二进制导入通过写入计划。每个文件安装后登记来源，watcher 异步核对字节。补正无远端与未设置 upstream 的分类。
- 尚需完成持久化、启动恢复、派生验证及正式压力矩阵。当前不关闭 P3。


### 2026-12-15 阶段验收

- Windows x64、Node 22.20.0、Git 2.56.0.windows.2、seed 20261215。pnpm test:sync 10 文件 39/39，联合回归 21 文件 208/208（含重复场景，不相加）。主进程、渲染层 tsc 和修改文件 eslint 通过。Vitest 使用 Electron 导入替代目录。
- E8 独立 Node 进程实际退出，分别在 [发布前](../evidence/P3/pre-journal-07834bf7-cb02-44d3-a512-5e58c7c765b0.jsonl)、[中途](../evidence/P3/mid-write-exit-129c2e91-a190-4374-8300-ba183b30099b.jsonl)、[清理后](../evidence/P3/post-journal-0222ff38-9e24-48de-b67a-d7e12e95696a.jsonl) 重开。通过 profile 计划与 owner 复核，重新登记未提交批次。E12 [旧句柄漂移](../evidence/P3/backup-drift-a3a183bd-fd3f-470f-909b-04beba20dcd7.jsonl)、[恢复前漂移](../evidence/P3/restore-drift-2406504a-01ff-41eb-90b7-a2a3296cca3e.jsonl)、回收站、同路径编辑与二进制指纹均通过。E3 的派生重试、伪装标题、重复刷新、失败阻止 push 通过。以上为最后一轮专项各一次，详细见 [JSONL](../evidence/P3/)。
- 复审后补上 journal 发布窗口、回收站排除、备份漂移与恢复入口。早期 active-manual 和 active-timer 实验因测试把计时器被取走误当作批次已完成，断言提前退出并导致清理 EBUSY，已改为等待实际提交结束。保留失败证据。
- 此处只确认开发阶段回归。冲突处置和无法自动恢复的现场交 P5，完整次数、断电存储可靠性、跨平台与成品验收仍待 P6。
