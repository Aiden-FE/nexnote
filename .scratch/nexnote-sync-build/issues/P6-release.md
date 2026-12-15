# 旧路径清除、成品验收与发布

Stage: P6
Status: in_progress
Owner: Codex (2026-12-15)
Blocked by: [冲突、自愈、诊断与旧库迁移](P5-recovery.md)

## 代码范围

审计桌面端源码、入口注册、构建产物及异常路径。更新 `.github/workflows/release.yml`、`scripts/release-evidence.mjs`、打包测试和升级说明。

依据[单内核交付](../../../docs/adr/0034-single-sync-engine.md)与[发布闸门](../../../docs/research/self-conflict-acceptance.md#发布闸门)。进度见[实施追踪](../README.md)。

## 验收条件

- [ ] 最终验收前删除旧 GitService 编排、旧计时器、过渡适配层、旁路、影子路径和回退开关。检查故障注入后的运行记录，确保仅有新内核。
- [ ] Windows 和至少一个 POSIX 平台分别通过完整矩阵及混合压力。所有支持平台完成成品冒烟，首次对外发布前完成 24 小时连续测试。
- [ ] 对三个公开渠道验证逐项报告和产物 SHA-256，测试缺项、跳过、失败、次数不足及摘要不匹配均阻止发布。
- [ ] 更新升级、诊断、恢复与故障处置文档。演练受影响库隔离、风险版本停发和修正版回归，健康库保持自动同步。

## 测试证据

待提交旧路径清除审计、按平台和候选包绑定的结构化报告、长测时间线、拒绝发布反例、用户文档与处置演练记录。

执行记录为 `NOT_RUN`。

### 2026-12-15 单内核和进程中断

Windows 11 x64，Node 22.20.0，Git 2.56.0.windows.2，seed 20261215。沿用 P5 临时库。默认自动同步仍为 300 秒。清除旧的中止分支、布局提交判定、独立冲突重试和错误提示，仅保留防抖提交和安全中止。首次 2 个反例失败，`pnpm exec vitest run packages/main/tests/git-service.test.ts packages/main/tests/git-sync-doctor.test.ts packages/renderer/tests/git-status-item.test.tsx` 修复后 139 通过、1 个 Windows 不支持的 symlink 用例跳过。

双轴审查后增补 [Markdown 标题](../evidence/P6/setext-8048d87e-328d-47dd-b173-3025fc1c71bd.jsonl)、[残留操作](../evidence/P6/legacy-patch-f29f95e0-d1d9-4a37-b7fb-f4cc6733534f.jsonl)和长时间外部锁释放的定时、联网、重启探测。首轮 5 失败，补齐后 `pnpm exec vitest run packages/main/tests/sync/takeover.test.ts packages/main/tests/sync/scheduler.test.ts -t 'prolonged lease|setext|legacy patches'` 5/5。普通提交在真实 [index 更新前](../evidence/P6/local-commit-before-index-f64e7949-3c01-4175-be70-f76612cc82b5.jsonl)或[更新后](../evidence/P6/local-commit-after-index-14263334-788b-44c8-8273-de18f869c9f5.jsonl)退出，恢复时只对齐已证明的目标，发现[其他暂存操作](../evidence/P6/local-commit-drift-18c3f616-c0e6-415a-9bbc-b62685ae125e.jsonl)时安全停止。`pnpm exec vitest run packages/main/tests/sync/interruption.test.ts -t 'journaled local'` 首轮 3 失败，补齐提交意图后 3/3。

`pnpm test` 首轮 2063 通过、10 失败、7 跳过。更新过期 IPC、编辑器事务、写入登记、翻译检查和测试服务注入，编辑器超时单独重跑通过。第二轮 2078 通过、2 失败、7 跳过。拒绝提交的 hook 在 HEAD 与 index 都未变化时保留原批次并撤销空意图。进程中断测试在并行写源码时读取不完整 TS，此后全量运行冻结应用源码。第三轮 2079 通过、1 失败、7 跳过。源码编辑器在断言前已保存合法输入，改用实际保存完成信号校验准确内容与次数，`pnpm exec vitest run packages/renderer/tests/source-slash-menu.test.tsx` 40/40。

第四轮全量 `pnpm test` 226 文件通过、2 文件跳过，2080 项通过、7 项跳过、0 失败。用时 216.52 秒。主进程与渲染层 tsc、变更文件 ESLint 通过。跳过项不计入发布验收。

### 2026-12-15 构建与发布验证

- 首次 `pnpm build` 失败，Windows esbuild 读取临时文件后清理返回 Access is denied，调整 TEMP 仍失败。在本机用进程级 Node preload 提高 esbuild 输入的内存阈值至 256 MiB，未修改仓库工具依赖，重新执行生产构建通过。对 fc5f3d5 的 `out` 执行 `node scripts/audit-sync-engine.mjs`，见[静态审计](../evidence/P6/audit.json)。335 个源码和 98 个输出文件各一组 SyncEngine、GitAdapter 和启动点，禁用标识零匹配。此记录不替代安装后运行时审计。
- 发布先保留同一批 preflight 文件，再通过 release-qa 保护环境读取不可变证据。提交的 tag 与渠道必须一致。beta 与 alpha 声明为预发布。对外上传前再次验证同一份原始记录、run ID、完整 commit、渠道和每个安装包 SHA-256。只提供总体通过的旧报告初次误放行，修复后 `pnpm exec vitest run packages/main/tests/release-policy.test.ts` 6/6。`node scripts/verify-release-config.mjs` 31/31。
- `node --test scripts/sync-release-gate.test.mjs` 使用合成记录和占位安装包，审查后增加缺失证据、注入点缺失和篡改原始记录。缺项反例首次未被拒绝。生成器首次运行发现冒烟升级与矩阵升级共用标识，分开后 48/48。覆盖 3 渠道，缺失 E1、缺失一个平台、999 次混合、短于 24 小时、缺失 E8 子阶段、跳过、失败、替换文件、跨运行挪用或内容篡改均被拒绝。没有上传、签发或发布。
- [用户升级与恢复指南](../../../docs/desktop-sync-recovery.md)包含故障隔离和停发步骤。完整成品验收、连续运行和风险版本处置演练仍须绑定实际候选包。

### 2026-12-15 Windows 目录包实测

- 下载并校验 dugite 3.2.3 清单指定 Git 2.53.0-4，SHA-256 `7b76bc5c32c0d7c5984efdc2a8a32697cf1e8a43bc55176fbf9869c0ee995130`。Electron 44.2.0 ABI 149。执行 `node scripts/run-builder.mjs --win --x64 --dir --publish never --config.electronDist=node_modules/electron/dist --config.directories.output=release/p6-local --config.win.signAndEditExecutable=false --config.npmRebuild false` 后使用 `node scripts/ci-smoke.mjs` 启动成品，临时 userData 和测试 vault。
- 首轮 258/268，改用平台对应 Ctrl/Meta、保留更多菜单宽度、等待重命名写入完成，验证内部目录不可见。实际 Git 验证改为读取新 HEAD 的笔记并确认外部文件仍未提交。重建后 [268/268](../evidence/P6/windows-smoke.json)。此包是本地未签名目录包，包含 e2a82c8 后尚未提交的两处 UI 和冒烟调整。未执行安装器升级和 24 小时运行，不作为公开渠道绑定报告。已将 SQLite 切回 Node ABI 127。
