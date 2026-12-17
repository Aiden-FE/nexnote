# 冲突、自愈、诊断与旧库迁移

Stage: P5
Status: verified
Owner: Codex (2026-12-15)
Blocked by: [自动同步状态机与请求调度](P4-scheduler.md)

## 代码范围

重做 `packages/main/src/git/git-sync-doctor.ts` 和冲突事件处理，接管 `vault/vault-manager.ts`、启动恢复、诊断 IPC、界面、日志和导出。

依据[接管和观测决策](../../nexnote-sync/issues/010-rollout-and-observability.md)及[恢复协议](../../../docs/adr/0031-content-preserving-recovery-protocol.md)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 三类冲突独立记录并聚合。doctor 执行时重新入队、取锁、校验现场。恢复前保护引用和内容，默认 abort 后 replayed=0，禁止重复回放。
- [x] 通过旧库升级矩阵，包括双端配置、暂存独有版本、锁和旧进程、迁移中断。通过观测矩阵，包括证据保护、导出预览和 AI 授权边界。
- [x] 覆盖 E4–E6、E8、E11、E12。现场未变不重复失败修复，全部阻塞解除后按原计划继续同步。

## 测试证据

Windows 研发专项已验证。跨平台、成品升级和连续运行归入 P6 同一候选版复验，发布验收为 `NOT_RUN`。

### 2026-12-15 阶段记录

Windows x64、Node 22.20.0、Git 2.56.0.windows.2、seed 20261215。Vitest 首轮 Git 核心、doctor 与恢复迁移 123 通过、3 失败、1 跳过。修复系统元数据重复版本、rebase 直接使用 orig-head 后定向 3/3。最近一轮 doctor、IPC、界面与迁移、恢复、日志共 6 文件 96/96。主进程与渲染层 tsc、变更文件 eslint、diff --check 通过。仅模拟 Electron 导入。

- E6 [merge](../evidence/P5/preserve-merge-7f2ae22d-b497-4f7c-8861-07a2c848bd5e.jsonl) 与 [rebase](../evidence/P5/preserve-rebase-23c07260-5c99-4504-8f22-7bf587840da8.jsonl) 各一次，检查原始 HEAD、恢复引用、bundle、index、冲突期间修改的字节和 replayed=0。
- [双端配置](../evidence/P5/config-upgrade-1bc80dff-cd85-47a1-b0f9-a919264eb1a4.jsonl)、[暂存区](../evidence/P5/config-staged-019fd80c-0382-4ee4-bf60-af6ef04d8804.jsonl)、[迁移中断](../evidence/P5/migration-exit-691a105c-9d71-448d-a808-5fa5bc81fa2c.jsonl) 各一次，覆盖损坏配置和真实进程退出。
- [事故记录与保留](../evidence/P5/incident-restart-386df61b-d45b-4177-b6d7-4183b6768469.jsonl) 一次，验证未解决事件、关闭提示和日志轮转。AI 默认本地规则，预览和一次性确认测试 4/4。
- 尚需接通编辑冲突与故障聚合、升级和恢复其他异常窗口、诊断修复闭环及完整观测验收。P5 保持执行中。

### 2026-12-15 编辑冲突和 AI 授权

- Windows 环境同上。移除聊天中的 Git 工具、提示注入及权限例外，三种权限均拒绝模型指定的修复调用。诊断只有单次预览确认后才请求 AI 解释。首次工具和界面回归 5 失败，更新错误的按钮预期后复测。
- 两种文本编辑器在保留本地前另存磁盘版本，校验读取、另存、确认期间新增输入。二进制编辑器保留每次读取的原始归档，拒绝旧 vault 会话。首次二进制 3 失败，复测 11/11。文本选择首次 5 失败，复测 5/5。
- [E4 写入冻结](../evidence/P5/conflict-freeze-d3e6359c-a4d8-4ab9-9d34-f682342b9ab2.jsonl)、[多事件解锁](../evidence/P5/incident-unlock-4f38d0bf-73d3-4146-82e9-bf56457cadf8.jsonl)、[远端重新跟踪配置](../evidence/P5/config-reintroduced-927ea997-6f4f-440b-b14d-51d2af71e40a.jsonl) 都使用临时库。远端重新跟踪时本机 HEAD、index 和配置哈希不变。
- 联合回归首次 185 通过 3 失败，修正测试中已失效的保存完成信号和旧聊天文案预期。最终 14 文件 188/188。运行命令为 `pnpm exec vitest run packages/main/tests/agent-tool-loop.test.ts packages/main/tests/agent-runtime-blockers.test.ts packages/renderer/tests/chat-approval.test.tsx packages/main/tests/sync/upstream.test.ts packages/renderer/tests/git-status-item.test.tsx packages/renderer/tests/conflict-resolution.test.ts packages/renderer/tests/source-mode-io.test.ts packages/renderer/tests/editor-dirty.test.tsx packages/renderer/tests/binary-host-session.test.ts packages/main/tests/binary-create-empty.test.ts packages/main/tests/ipc-registrar.test.ts packages/main/tests/sync/diagnostics.test.ts packages/main/tests/sync/recovery.test.ts packages/main/tests/git-sync-doctor.test.ts`。尚未执行完整发布矩阵。

### 2026-12-15 显式整合、现场确认和重复失败保护

- 同一 Windows 实验环境。模板修复和指纹测试首次 5 失败 1 通过，修复后定向 6/6。已知模板要求原始阶段字节、Git AUTO_MERGE 和工作树一致，备份后才允许继续。[手工改动](../evidence/P5/templates-edited-730ea5c7-1e4e-43b8-b45f-783f0185f2f2.jsonl)和[证明缺失](../evidence/P5/templates-missing-proof-de676c77-4aa3-49c7-88e1-0edc69daf97b.jsonl)均阻塞。修复票覆盖 index 各 stage、Git 操作标记与 vault generation。
- E11 初次因动作未实现两例失败。补齐后 [rebase 取证失败](../evidence/P5/explicit-rebase-38e6ae9b-73f4-43cb-af54-4e70afa8b95c.jsonl)，采集器把 rebase 期间的 detached HEAD 当作普通分支。改用 head-name 恢复原跟踪关系后复跑 [merge](../evidence/P5/explicit-merge-18abb3c5-a128-468a-8a7f-44c0ba6eee6a.jsonl)和 [rebase](../evidence/P5/explicit-rebase-2adc5155-619a-40dd-8556-55663fa05d01.jsonl) 均通过。验证手动选择前只报告分叉，显式整合后才报告真实冲突，保护后中止保留分叉，整合并同步后清除事故。
- [失败修复指纹跨进程存储](../evidence/P5/failed-repair-b6c3e506-bd3b-4c7e-a043-aaac709464d2.jsonl)以重新打开数据库验证，首次失败，补齐后通过。联合验证 `pnpm exec vitest run packages/main/tests/sync/explicit-integration.test.ts packages/main/tests/git-sync-doctor.test.ts packages/main/tests/sync/diagnostics.test.ts packages/main/tests/sync/recovery.test.ts` 4 文件 61/61，主进程和渲染层类型检查、变更文件 ESLint 通过。尚未完成升级锁与进程检测、故障注入和观测矩阵。

### 2026-12-15 旧库预检、提交和暂存隔离

- 打开与启动恢复共用只读预检，持锁后复查，初始化与切换明确传递事务。使用应用单实例锁探测同 profile 进程。[初始 Git 锁](../evidence/P5/takeover-index.lock-3552390d-58a5-4716-86d6-fd63077bcd41.jsonl)、[锁内漂移](../evidence/P5/takeover-late-lock-62538e30-3d29-4f2b-b7a9-491886bfcb15.jsonl)、[单实例锁不可得的模拟](../evidence/P5/takeover-legacy-8fd6cf07-8c1c-4469-bb94-75840a59eb63.jsonl)、[重复打开](../evidence/P5/takeover-repeat-05792940-2dbb-4c46-9e6f-2d5d3dcd8055.jsonl)、[暂存表格](../evidence/P5/untrack-staged-0c82206a-cf65-46af-a23e-1341784f7a70.jsonl) 初次 5 失败，复测 5 通过。尚未实测旧版应用进程。
- 变更模板经 WriteGate 写入。停止跟踪表格时用隔离 index 提交，保留磁盘和暂存版本，3/3。[手动核对工作树](../evidence/P5/review-changes-bd01b4ef-37d3-4dcc-afd8-366d856a348a.jsonl) 首次失败，随后与 doctor 和界面合计 67/67。
- `pnpm exec vitest run packages/main/tests/git-service.test.ts packages/main/tests/ipc-registrar.test.ts packages/main/tests/sync/ packages/main/tests/git-sync-doctor.test.ts packages/main/tests/vault-session.test.ts packages/main/tests/chat-service.test.ts` 初轮 233 通过、6 失败、1 跳过，修复 2 项 IPC 旧 mock 和 4 项旧模板前提，复跑 22 文件 239 通过、1 跳过。复跑开始后新增的确认测试计入上面的 67 项。仍需补全迁移异常窗口、运行观测和自愈验证。

### 2026-12-15 中断恢复及二次审查

- `pnpm exec vitest run packages/main/tests/sync/interruption.test.ts` 先后复现 5 项传输中断和 2 项显式整合中断，全部修复后 7/7。子进程直接退出，覆盖 [fetch](../evidence/P5/exit-fetch-949077a5-556a-4f3b-b200-161a05676cf3.jsonl)、[快进前](../evidence/P5/exit-ff-before-c4139b02-e834-4386-93d0-038e87c39319.jsonl)、[快进后](../evidence/P5/exit-ff-after-7ddfa7ac-8334-4360-8c70-fdc889fb34a3.jsonl)、[配置迁移整合后](../evidence/P5/exit-migrate-after-6dd27e4d-e102-47cb-9c5c-e720e5bc4e56.jsonl)、[漂移拒绝](../evidence/P5/exit-drift-10c6acbb-148c-428f-b528-59f68438fb2a.jsonl)、[merge](../evidence/P5/exit-merge-c33a158f-eea2-47db-a594-fffac771799b.jsonl) 和 [rebase](../evidence/P5/exit-rebase-96a632ac-4940-4b57-abe3-b1de63241062.jsonl)。
- 审查后增加暂停期间派生保护、模板拒绝额外暂存文件、外部删除另存。定向 3/3，编辑器和二进制 4 文件 33/33。派生开始前移除已结束的 fetch 意图，模板 journal 重启限定为单条 .gitignore 操作。
- [关闭应用期间人工处理后重开](../evidence/P5/manual-recovery-300-6bc1fcf8-4c14-4451-9ded-3151eb5f2ada.jsonl)和[明确暂停](../evidence/P5/manual-recovery-0-bf3874da-6d3c-44e6-82f0-1aa85b1e4381.jsonl)首轮未通过。修正后 diagnostics 5/5，`pnpm test:sync` 18 文件 83/83，两端类型及 ESLint 通过。仍需完善运行观测、升级事务故障注入及旧版真实占用验证。

### 2026-12-15 运行观测

- 状态栏直达诊断，展示三类事件、调度、等待原因、上次成功时间和重试。按游标翻页查看[脱敏时间线](../evidence/P5/timeline-14db7866-d27f-45cf-bed8-54008d0e11cf.jsonl)，关闭提示只记 dismiss。界面与分页测试各先失败一次。复测 `pnpm exec vitest run packages/renderer/tests/git-status-item.test.tsx packages/renderer/tests/chat-approval.test.tsx packages/main/tests/sync/diagnostics.test.ts packages/main/tests/ipc-registrar.test.ts` 4 文件 57/57，类型与 ESLint 通过。界面验证基于 happy-dom，未替代成品冒烟。

### 2026-12-15 升级事务、诊断证据与恢复结果

- Windows x64、Node 22.20.0、Git 2.56.0.windows.2、seed 20261215。运行 `node scripts/test-sync-instance-lock.mjs`，两个真实 Electron 44.2.0 进程复现[同 profile 实例锁](../evidence/P5/instance-lock.jsonl)。覆盖旧版使用的单实例协议，未安装历史发行包，不涵盖不同 profile 启动的旧程序。
- 迁移中断首轮 3 失败、1 通过，另有一次重复 fetch 反例。锁内持久化升级意图，核对目标、原始配置、模板、index、HEAD 和备份。运行 `pnpm exec vitest run packages/main/tests/sync/migration.test.ts packages/main/tests/sync/interruption.test.ts`，16/16。覆盖接收端[干净](../evidence/P5/config-upgrade-clean-ef8daaeb-2a01-4347-afa3-b4c2e12fbd64.jsonl)、[修改](../evidence/P5/config-upgrade-modified-a640ca2c-0edc-43c5-b1b7-3be3859c105b.jsonl)、[损坏](../evidence/P5/config-upgrade-corrupt-046e12fc-79a7-4cca-8f27-873df19a306c.jsonl)三种配置，以及[备份](../evidence/P5/upgrade-backup-5042a3d7-fcdd-499b-bab3-7d2cfae7dddb.jsonl)、[写规则后](../evidence/P5/upgrade-after-rules-a38cba37-2859-4c1a-a56d-4c6ff02b6c0b.jsonl)、[更新 index 前](../evidence/P5/upgrade-before-index-c3ffc63d-c770-41d3-bd61-3ae057c7146e.jsonl)和[更新后](../evidence/P5/upgrade-after-index-4f6af5a4-4c15-43cf-b76c-804daeed00de.jsonl)退出的重启验证。
- [两库按容量轮转](../evidence/P5/capacity-44f5fda2-21e8-49b0-8e15-4a48916681b6.jsonl)初次失败，补齐可控容量和事务内 ENOSPC 注入后通过。开库及每 1024 条事件检查保留策略，未解决事件和备份单独保护。时间线按事件保留关闭记录，按 Git 优先顺序展示。注入 fetch 期间新标记，分别检查[跟踪未变](../evidence/P5/fetch-anomaly-true-bb0827b1-2fd1-495c-9bd7-bd260855b3e3.jsonl)和[跟踪变化](../evidence/P5/fetch-anomaly-false-1c6864fc-eb39-425f-907c-979c94f02093.jsonl)。关闭提示、分类门槛和拒绝虚假修复成功首轮 4 失败，复测 4/4。旧 mock 修正后 `pnpm exec vitest run packages/main/tests/git-service.test.ts packages/main/tests/ipc-registrar.test.ts packages/main/tests/sync/ packages/main/tests/git-sync-doctor.test.ts packages/main/tests/vault-session.test.ts packages/main/tests/chat-service.test.ts packages/renderer/tests/git-status-item.test.tsx packages/renderer/tests/chat-approval.test.tsx` 25 文件 283 通过，1 个 POSIX symlink 测试在 Windows 跳过。
- [旧 patch 与残留操作](../evidence/P5/legacy-patch-bc724242-4fdd-4e0c-bca0-0ed9b12928a9.jsonl)先复现 CHERRY_PICK_HEAD 误解锁，修复后 1/1。只记录历史恢复目录存在，不读取或执行 patch。[merge](../evidence/P5/preserve-merge-d7a0a1c2-928e-4d99-8558-8775da29c161.jsonl)和 [rebase](../evidence/P5/preserve-rebase-9487f946-c823-4cef-b868-32a42ab2282a.jsonl)恢复优化及目录提示首轮 3 失败，复跑 3/3。原提交树内的 blob 通过 bundle 保留，其他 index 内容另外导出。

- 收尾 `pnpm exec vitest run packages/renderer/tests/git-status-item.test.tsx packages/main/tests/sync/recovery.test.ts packages/main/tests/sync/takeover.test.ts packages/main/tests/git-sync-doctor.test.ts`，4 文件 81/81。验证预览与下载 Blob 字节一致，AI 预览不调用模型。主进程和渲染层 tsc、变更文件 ESLint 通过。
