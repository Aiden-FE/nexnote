# 旧路径清除、成品验收与发布

Stage: P6
Status: verified
Owner: Codex (2026-12-15)
Blocked by: [冲突、自愈、诊断与旧库迁移](P5-recovery.md)

## 代码范围

审计桌面端源码、入口注册、构建产物及异常路径。更新 `.github/workflows/release.yml`、`scripts/release-evidence.mjs`、打包测试和升级说明。

依据[单内核交付](../../../docs/adr/0034-single-sync-engine.md)与[发布闸门](../../../docs/research/self-conflict-acceptance.md#发布闸门)。进度见[实施追踪](../README.md)。

## 验收条件

- [x] 最终验收前删除旧 GitService 编排、旧计时器、过渡适配层、旁路、影子路径和回退开关。检查故障注入后的运行记录，确保仅有新内核。
- [x] Windows 和至少一个 POSIX 平台分别通过完整矩阵及混合压力。所有支持平台完成同步成品冒烟。
- [x] 长测由用户于 2026-12-16 接受现有结果，本次研发验收免除剩余时长。原始记录保留实际时长，未完成连续 24 小时。
- [x] 对三个公开渠道验证逐项报告和产物 SHA-256，测试缺项、跳过、失败、次数不足及摘要不匹配均阻止发布。
- [x] 更新升级、诊断、恢复与故障处置文档。演练受影响库隔离、风险版本停发和修正版回归，健康库保持自动同步。

## 测试证据

2026-12-16 同步研发验收通过。长测按用户决定通过，详见[时长与决定](../evidence/P6/soak-decision-20261216.json)。[第二十四轮同步矩阵](../evidence/P6/matrix-49749437843.json)通过 Q115 的成品场景。整体 CI 因 Intel Mac 图谱帧率失败。三渠道拒绝用例使用合成证据，正式发布为 `NOT_RUN`。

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

### 2026-12-15 压力实验与跨平台修正

Windows 11 x64，Node 22.20，Git 2.56，种子 20261215。执行 `pnpm exec vitest run packages/main/tests/sync/<suite>-stress.test.ts`。设置 NEXNOTE_STRESS_ROUNDS=100，NEXNOTE_CONFLICT_ROUNDS=50。每组使用临时 bare 和两份 clone，原始事件见[证据目录](../evidence/P6/)。下列次数为本地开发验证，未与正式安装包绑定。

| suite | 观察结果 |
|---|---|
| desktop | 单库与同进程双实例各 100 轮，24 种触发顺序。首轮未固定排队与运行中 rerun 边界，增加屏障后通过。双实例不计作两个独立进程。 |
| paired | 100 轮，手动与自动各 50，含文本、二进制与本地 desk 跟踪远端 main。重复 fetch 后快进。 |
| switch | 100 轮，fetch、push、显式 rebase 阶段切库，核对 FIFO、取消和另一工作树。 |
| edit | 100 轮，独立文本和二进制事件、用户确认、单次有效 confidence 派生。 |
| conflict | merge 与 rebase 各 50 轮，先安全阻止自动整合，再显式整合。现场保留、ref、bundle 和 replayed=0 校验通过。 |
| doctor | HEAD、工作树、index、root、lease 各 50 次漂移，旧授权失效。 |
| exit | fetch、快进后、push、写入中、lease 各 50 次真实子进程终止，共 250 次。首次缺少实际文件登记回调，改用 VaultFsService 后 5/5，用时 807.69 秒。 |
| mixed | 本机 NEXNOTE_MIXED_BURSTS=40。第 8 组曾先于发送端发布检查接收端，改为发布后再触发接收端定时器。40 轮共 1,000 个输入事件，不计作 1,000 轮。 |

正式验收仅可使用同一候选版本。公开验证分支使用 Git Data API 快进独立快照，每次核对目录树一致，未修改远端 master 或创建 tag。

- [第一轮](https://github.com/Aiden-FE/nexnote/actions/runs/49488398343) 对应 15e5e8d。Ubuntu 常规矩阵通过。Windows 短路径使队列、账本、诊断、索引和回声登记指向不同身份。使用 GetShortPathNameW 设置临时目录复现，编辑器事件误报为工作树脏。c9b0ae0 在组件安全检查通过后统一物理路径，补充普通 symlink 拒绝、跨库事务拒绝和 OS 别名测试。短路径定向首轮 65 过 3 失败，补齐索引与 watcher 后 128/128。全量 pnpm test 2099 通过、7 跳过、0 失败。
- [第二轮](https://github.com/Aiden-FE/nexnote/actions/runs/49490172188) 对应 c9b0ae0。Windows 与 Ubuntu 常规矩阵 14 组通过。macOS ARM 在最后一次退出报 UNTRUSTED_JOURNAL。用写入 prepared 屏障稳定复现。398bfef 将恢复判断延至队首，持锁校验实际 journal，正常完成后不再重放。伪造 journal 仍拒绝。同步及切库 124/124，调整后重启和中断等 20/20。三渠道负例按原始事件校验失败、缺失指标、候选版本和包摘要，新增 7 种反例原先全部漏检，修复后合成测试 69/69。
- [第三轮](https://github.com/Aiden-FE/nexnote/actions/runs/49492222073) 对应 398bfef。macOS ARM 成品 268/268，Linux 首帧截图、Windows 编辑落盘与图谱性能、macOS Intel 图谱性能未通过。该轮仍不可交付。
- 在 Windows 独立 profile 运行成品，强制终止 Electron 主进程，重启并注入 resume。398bfef 恢复第一份笔记后，未编辑的第二份副本自行提交相同 .gitignore 模板，产生 ahead=1 behind=2 和 DIVERGED。b855ca7 对已有远端的普通库使用本地运行目录规则，保留已跟踪配置的专门迁移事务。共享规则缺失、部分规则、重复打开首轮 3 项失败，修复后 3/3，确认 metadata 可见且临时文件忽略。接管、迁移、Git、IPC 合计 123 通过、1 跳过。成品重启后双方内容一致。默认定时首轮等待 302881 ms，只有 1 个有效新提交。注入 resume 不计真实休眠，开发目录包不计正式升级或 24 小时验收。
- [第四轮](https://github.com/Aiden-FE/nexnote/actions/runs/49495332959) 对应 173d8a2。引入隔离 GitHub Runner 上的 0.0.36 安装升级验证，校验旧包摘要、原文件、历史、默认周期和新包摘要。发现 run-builder.mjs 丢弃首个目标参数，平台安装包缺失。第三、四轮已取消，均不计作通过。


- [第五轮](https://github.com/Aiden-FE/nexnote/actions/runs/49497155373) 对应 d6b08fc。修正构建参数、本地 exclude 和 metadata sidecar 的受信任登记。Windows 安装测试在崩溃重启后出现 INTERRUPTED_OPERATION。新增真实子进程在保存已持锁且尚未写 intent 时退出的用例。9a25309 仅在 OS 锁已获得、原进程确认退出、受信任的 profile 见证匹配且没有其他意图时恢复空保存。定向 13/13。全量 2105 通过、7 跳过，0 失败。
- [第六轮](https://github.com/Aiden-FE/nexnote/actions/runs/49500537052) 对应 9a25309。macOS ARM 完整成品通过，macOS Intel 与 Ubuntu 安装升级、崩溃重启和同步通过，图谱性能分别 16.1 和 29.1 FPS，未达到 30。Windows 成品 269/269，旧版 0.0.36 写入失败，未进入候选安装验证。本机目录包强杀时 lease 已释放，重启、切库和 300 秒自然周期成功，提交数增量为 1。
- 第二轮的混合压力已完成，两平台各 10 个独立种子各 100 轮，共 20 组通过。仅计入该轮版本的开发验证，详见[第二轮清单](../evidence/P6/ci-49490172188.json)。

### 2026-12-15 真实传输中断与资源采样

1. 94fb561 将旧库原始文件和旧版实际写入文件分开校验，保留历史祖先检查。升级失败仍使任务失败，同时继续采集独立的候选成品证据。索引刷新时相同图重复布局和中途丢失失效事件的两个反例修复后图谱及 store 测试 12/12。缩放时对全部矢量边生成同坐标缓存，检查实际视口移动及缩放结束后恢复。保留 500 节点、2,000 边、50 次滚轮、30 FPS 门槛。
2. 40bed0f 补充队列深度、最老等待时长、活动写入状态。端口含 401、403 时连接失败被误判成凭据失败的两个反例修复后通过。新增仅限回环的临时 Smart HTTP 服务，以真实 Git HTTP 503 注入故障。首次试验观察到网络错误进入 backoff，远端未变，本地 ahead=1。注入 resume 未绕过退避，30 秒探测超时。首次退避实际为 600 秒，与 1、2、4 倍决策不符，定向用例复现。98afa56 修复后协调与调度测试 16/16。
3. [第七轮](https://github.com/Aiden-FE/nexnote/actions/runs/49506004668) 对应本地 98afa56 与远端 d03b6062，目录树 780baffbc2490b90d92305f6c8d92737f3498f57。本机前一版本 265/270，窄窗口读取到 ResizeObserver 处理前的尺寸，改为等待实际布局完成。当前 270/270，缩放 141.4 FPS、105 次滚轮、2,002 条边。
4. 本机 Windows x64 从同批 NSIS 解压到临时目录复核 app.asar SHA-256 一致，未覆盖用户应用。安装包 SHA-256 为 4ba629f74c5943585e4ee66cb936e673d8cea25b73ac7b249ef7b9eb0678b84e。17:18 启动连续观察，记录真实进程句柄、RSS、uptime、队列与网络故障。系统唤醒为 Electron 注入事件，旧版目录包的长测独立统计。以上均不构成正式发布授权。

### 2026-12-15 无远端改动时的自冲突复现

- 第七轮 Windows、Ubuntu、macOS Intel 的实际安装升级、崩溃恢复、网络 503 恢复、跨副本验证通过，但图谱滚轮分别只执行 1 次，未通过性能门槛。ARM 任务取消。第五轮有 2 项取消。保留失败记录。
- Windows 本机 98afa56 长测在第一次自动退避后停止。远端未变化，本地 ahead=1，写入队列已空，诊断器标记 OPERATION_IN_PROGRESS，状态机保存 DERIVED_WRITE_BLOCKED。SQLite 中的指纹 c1abc753fd17747c4f3a310a631d65ce8427c6cbf8f3cdeacb8ccab33ab0551e 由单个 index.lock 和空的 unmerged 精确复算。对同内容文件修改 mtime 后仅调用 status 和 statusFor，实际 index 字节发生变化。模拟外部 index.lock 时派生流程将短暂锁固化为持久冲突。两个定向反例修复前均失败。
- [第八轮](https://github.com/Aiden-FE/nexnote/actions/runs/49508358107) 对应 f64f923。设置 GIT_OPTIONAL_LOCKS=0，保留 Git 强制写锁。单独 index.lock 不再登记为合并冲突，改走 LOCK_BLOCKED 的退避和探测。保留真实合并标记与未合并索引的阻断。读状态与外部锁的 2 个回归通过，实测退避首轮仅增加 1 个提交，恢复后 ahead=0、behind=0、队列为空。E9 将第二份实例迁移至独立 Node 子进程，记录并断言两端 PID 不同。3 轮定向双进程、只读和进程退出测试合计 9/9。三渠道多种子压力校验修复前 3 项失败，修复后 87/87。全量测试旧断言仍要求首次退避 2 倍，更新为逐次验证 1、2、4、4 倍。
- f64f923 本机冒烟第 43 项在读回文件时 ENOENT，测试后文件仍在。将事务暂停在旧文件已移至备份、新文件尚未独占安装时，实际读取和 stat 报不存在，真实 chokidar 在替换间隔超过 400 ms 时发出外部删除事件。两项反例均复现。f929d49 在同一路径安装完成或回滚结束后释放读者和监听器，保留后续真实外部删除事件。文件、写入、监听回归 34/34。
- [第九轮](https://github.com/Aiden-FE/nexnote/actions/runs/49510092976) 对应本地 f929d49 和公开快照 38960da4。Windows 本机安装包 SHA-256 为 1b24efdb720d3fe7ed9ff622b4957d9ce66f0498e1c9f04682e4a54d472387d8。17:41 左右开始独立连续观察，未累计其他版本时长。


### 2026-12-15 写入窗口与同步排队复核

- [第十轮](https://github.com/Aiden-FE/nexnote/actions/runs/49513333232) 对应 a226fd2。双轴审查后补防抖提交遇到 index.lock 时的保护，补齐二进制、metadata 的读取保护。E9 记录独立进程起止时间，断言区间重叠。成品在持有保存租约时终止主进程，核对原进程、租约、已确认保存内容和重启结果。发现活动中提交被当成恢复事务，后续同步未立即排队。
- [第十一轮](https://github.com/Aiden-FE/nexnote/actions/runs/49515798051) 对应 f61e72b。仅空闲队列恢复中断的提交。增加 post-commit 才遇到外部 index.lock 的反例。全量 pnpm test 2119 项通过、7 项跳过。第七至十一轮未完成的任务随版本替换主动取消，不计通过。
- [第十二轮](https://github.com/Aiden-FE/nexnote/actions/runs/49517186683) 对应 28d4429。四平台真实安装升级、崩溃恢复与定时重连完成。Ubuntu 图谱 56.5 FPS，Windows、macOS ARM 和 Intel 约 7 FPS，未放行。Windows 另有格式化保存读盘过早。仅在 UI 冒烟中启用前台调度后，同一本机包从 7.7 提高至 101.2 FPS，但重建仍曾测得 17.4 FPS，不能据此认定稳定。
- [第十三轮](https://github.com/Aiden-FE/nexnote/actions/runs/49521521230) 对应本地 a4e5468、公开快照 c5e02564，目录树 86bf6cca73da8e5413ffe12f230d39a9bc142cd1。500 个同源 watcher 触发产生 502 次调度持久化与通知，合并后为 4 次，运行中首次 rerun 和新来源仍持久化。树事件按到达顺序批处理，切库丢弃过期元数据。格式化写盘改为限时等待实际内容。定向 36/36，主进程及渲染层 tsc、改动 TS ESLint 通过。pnpm test 238 文件通过、2 跳过，2121 项通过、7 跳过、0 失败。生产构建审计 338 个源码和 98 个输出各有一套引擎、适配器和入口，发布配置 31/31。
- 本机 a4e5468 连续两次成品冒烟均 270/270，图谱 115.1 与 138.9 FPS。18:42 从独立 NSIS 提取并核对 app.asar，启动同一包 24 小时长测，安装包 SHA-256 为 5ddac1a1023aeab59addf6d1eb4929cb9f4a4380cad37b2c501d335325dc7c6f。旧版本的观察时间不累计，重复的 f61e72b 测试进程确认空闲后已主动关闭。


### 2026-12-15 逐条复核与成品复测

- 使用 [离线核验脚本](../check-validation.mjs) 复核 [第十二轮任务清单](../evidence/P6/ci-49517186683.json) 和 [矩阵摘要](../evidence/P6/matrix-49517186683.json)。原始压力日志 54 份，另有安装日志 4 份。Ubuntu 与 Windows 的单设备、双进程各完成 100 轮，分别覆盖 24 种顺序，双进程最短重叠 322 ms、1638 ms。各 10 组独立种子各 100 轮混合场景通过。4 个安装升级通过，但有 3 个 UI 失败，核验脚本返回非零。保留原始结论。
- [第十三轮清单](../evidence/P6/ci-49521521230.json) 35 个作业通过。ARM 作业取消，Intel 和 Windows 图谱仍分别为 14.5 与 28.5 FPS。a4e5468 本机 503 后在 300 秒自然退避完成一次推送，编辑、切库和空闲均收敛。旧的 28d4429 与 a4e5468 长测在替换后主动终止，未计通过。
- [第十四轮](https://github.com/Aiden-FE/nexnote/actions/runs/49524477600) 对应 be87d58，只修改 GitHub Actions 的成品启动选项，使用 Chromium 软件渲染并记录参数。未改变帧率限制与门槛。本机同一包 270/270，94.9 FPS。Windows 和 Ubuntu 分别 30.5 与 36.5，macOS ARM 与 Intel 为 20.6 和 26.0。仅调整启动选项没有解决所有问题。
- [第十五轮](https://github.com/Aiden-FE/nexnote/actions/runs/49528588044) 对应本地 f7adfd385de73a93689ba68514c68e7de5eea3a3、公开快照 7cc9e563661f313967e841f2deb0eb87bc518785，目录树 481df6dd4685e546431faaf13a97d6060b54169b。React Flow 每次 transform 更新会触发每条边的端点选择器。大图轮滚预览改为更新同一图层的 transform，结束后提交真实视口。新增 500 文件全部进入页面树、索引与图谱 ready 后的独立检查，并要求至少 2000 条边进入缩放缓存。定向 13/13，主进程和渲染 tsc、变更 TS ESLint 通过。pnpm test 238 文件通过、2 跳过，2121 测试通过、7 跳过、0 失败。冒烟 271/271，141 FPS。首次 CI Windows、Linux、ARM 的全部成品验证通过。Intel 安装升级和同步通过，但图谱 17.1 FPS，保留首次失败。
- Windows 重新生产构建，NSIS SHA-256 50c100c65b6b5d25010d91994e4d506d78b91f33cf0b922c430400e6b3104d38。逐个比较提取的 app.asar 内 98 个 out 脚本与审计过的构建文件，全部一致。node scripts/audit-sync-engine.mjs 检查源码 338 个、构建脚本 98 个，各只有一个引擎、一个适配器、一个入口，禁用标识均为 0。19:23 启动同一包持续观察。长测使用[独立核验脚本](../check-soak.mjs)，比对安装包、commit、进程 uptime、采样间隔、交替编辑、网络断开重连、内容哈希和空闲时队列，未完成的日志拒绝通过。


### 2026-12-15 已排队同步遇到晚到外部锁

- [第十五轮初次实测](../evidence/P6/matrix-49528588044-attempt1.json) Windows 和 Ubuntu 完成全部常规场景及各 1000 轮混合。Intel 单独重跑后 [37/38](../evidence/P6/ci-49528588044.json)。复核 f929d49...f7adfd3，Spec 和 Standards 独立发现同一项阻断。旧版 98afa56 与 f7adfd3 等候选均不进入下一步，f7adfd3 连续观察在替代后主动结束，未计入新版。
- [真实 Git 反例](../evidence/P6/queued-late-lock-2323fa03-2579-48f1-85a0-598624d81ced.jsonl) 在真实索引 open(wx) 之前触发 timer，先排队再写入外部 index.lock。前序提交已推进 HEAD。旧判断在 sync 入队前跳过了活动提交的恢复检查，排到队首后被 COMMIT_RECOVERY_REQUIRED 永久阻断。手动释放外部锁也没有自动探测。
- 56697de 把判定移至同步请求的 FIFO 队首，在同一 OS 租约下复核 owner、分支、HEAD、树和 index，完成受信任的提交意图恢复后继续同步，不嵌套入队。[修复后](../evidence/P6/queued-late-lock-146dab47-db80-4879-a62e-fcf372f5e5db.jsonl) 锁内容不变，返回 LOCK_BLOCKED 并退避，在释放后无需新请求即恢复。远端与 HEAD 相同，工作树干净，保留原文且只产生一个新提交。read-only-status、interruption、coordinator、scheduler、paired-stress 五组 33/33。主进程和渲染 tsc、改动 TS ESLint 通过，pnpm test 238 文件通过、2 跳过，2122 测试通过、7 跳过、0 失败。双轴只读复审 f7adfd3...56697de 未发现新增阻断。
- [第十六轮](https://github.com/Aiden-FE/nexnote/actions/runs/49545210123) 为本地 56697deccd156ed79ea221316c36ba893e7d7554、快照 5ce20e9d5f74ed2355a2b59630b20b426e481686，目录树 6722afb1748b7c01575fe7b11a4c60ffc254126f。Windows 11 x64 本机 NSIS SHA-256 04390d66651d3fb8d3729724959c72ebb78bace17ae6343d58b07abcf520854c。271 项成品冒烟全部通过，57.5 FPS。解压包的 98 个脚本与 [实际审计过的 out](../evidence/P6/audit-56697de.json) 逐字节一致。20:57 启动独立长测。此包与 CI 的安装包摘要分别保存，绝不交换证据。
- [首次 CI 清单](../evidence/P6/ci-49545210123-attempt1.json) 37/38，[矩阵摘要](../evidence/P6/matrix-49545210123-attempt1.json) 校验了 58 份 JSONL 和四平台的升级及界面报告。Ubuntu 与 Windows 双进程提交区间最短分别重叠 324、1195 毫秒。14 个常规任务和 20 个混合压力任务全部成功，覆盖 seed 20261215–20261224。各平台 1000 次混合，未发生错误写入、遗漏恢复或两端不收敛。Windows、Ubuntu、macOS ARM 成品全过。Intel 实际安装升级和同步通过，但界面性能 29.5 FPS，单独复测。


### 2026-12-16 原生平台、故障重放和持续观察

- 旧版对照 b855ca7 于 12 月 15 日约 22:15 在 72 个周期后停止。最后一次发布后远端没有改变，下一次本地编辑后 HEAD 领先 1，诊断指纹与第七轮相同，指向单独的 index.lock。未把这次观察计作长测通过。
- [第十七轮](https://github.com/Aiden-FE/nexnote/actions/runs/49561235968) Intel 虚拟屏幕约 30 Hz，空闲窗口 22–24 FPS。Windows 以 8.3 短路径运行时，三个测试用临时目录别名与真实路径比较，未触发预设屏障。本机复现三项失败。d7429d0 将比较路径规范化，同一短目录下 7/7。第十八轮原生 Intel 仍有 29.3 FPS 的失败。未变更交互规模、帧率阈值或常规启动参数。
- 第十九至二十二轮单独评估 Rosetta。先后发现机器未分配、Electron 按宿主架构下载、翻译启动超时。最终安装升级和同步通过，界面有十项失败，图谱仅 2.5 FPS。已移除 Rosetta 环境和专用超时，同步证据采用原生四平台。Windows、Linux 的前置回归与压力任务从第二十轮起均上传原始 JSONL。
- [第二十三轮](https://github.com/Aiden-FE/nexnote/actions/runs/49717213363) 原生环境对应本地 ad65788、公开快照 e72472ff97f808aa5f2d2f0bf0f97a22736084c8，目录树 f84b52d3decadb696415ed27d470e5f24ac53b05。仅在验证分支 Intel 的界面测试中采用 Chromium 152 自带的 ForceMacVSyncTimerForDebugging。首次 Windows 插件列表未就绪，Intel 图谱 8.6 FPS。复测 Windows 271/271，Intel 270/271，图谱 15.2 FPS。保留[首次结果](../evidence/P6/ci-49717213363-attempt1.json)和[复测结果](../evidence/P6/ci-49717213363.json)。GitHub 作业 37/38，整体失败，禁止据此发布。
- [逐项摘要](../evidence/P6/matrix-49717213363.json) 由 check-validation.mjs 和 verify-archives.ps1 生成。按文件名使用最新归档 ID，校验 42 份 zip 的 GitHub SHA-256，再按内容核对 140 份记录。校验器因 UI 失败返回 1。Q115 的 Windows、Ubuntu、macOS Intel 与 ARM 原生安装、从 0.0.36 到 0.0.37 的升级、持锁强杀、重启、切库、自动发布及 HTTP 503 恢复均通过，重连分别用时 308278、301472、303911、303782 ms。唤醒使用 Electron resume 注入，没有让用户操作系统休眠。两个系统分别独立完成 E0–E12 和 1000 轮混合压力。
- 本机 pnpm test 一次在编辑器工具栏测试的 unmount 清理钩子超时，首次单文件也超时。随后精确用例、整组 18 项、全量复测分别通过。未调整超时。全量 2122 通过、7 跳过、0 失败，238 文件通过、2 跳过。三渠道本地模拟闸门 87/87，发布配置 31/31。风险版本处置演练使用旧版实际自冲突和各端 isolation-drill，受影响库保留现场，健康库继续发布，解除事故后原库恢复。三个渠道以自冲突、篡改、缺失、失败、跳过或短测作为拒绝输入，验证新候选仍需重验全部证据。无公开分发、标签或合并。
- 12 月 15 日 20:57 的长测因任务暂停中断，最后采样约 10417 秒，不累计。12 月 16 日 08:16 使用同一 NSIS 和独立进程重新开始。实际构建提交 56697de，测试启动提交 d7b602b，此后仅变更 CI 和测试文件。离线复核用 7-Zip 从同一安装器读取 NexNote.exe 与 resources/app.asar，逐个比对测试目录哈希，校验子进程 PID、连续 uptime、每轮文件内容、每八轮编辑、每三十二轮网络中断和事件先后顺序。公开渠道报告与内部证据隔离。


### 2026-12-16 Windows 本机体验

- 提供桌面快捷方式「NexNote 同步体验版」。未签名 Windows x64 0.0.37，构建 56697de，NSIS SHA-256 为 `04390d66651d3fb8d3729724959c72ebb78bace17ae6343d58b07abcf520854c`。从安装包解出应用，使用独立 userData。启动检查确认版本、配置目录与欢迎页，随后正常退出。未覆盖已安装版本或打开个人笔记。
- 对照长测进程使用的目录复核，NexNote.exe、resources/app.asar 的 SHA-256 分别为 `d9319ac3b0a91286a56a5bdd8ad23a2beca3891909c9f3f74a930efb2bfcaecb` 和 `e237ee06eb14601bb48e60625f80526bb22f90f550d5e4a0e286cd5cdc399627`，两份一致。配置隔离不会隔离远端，使用同一上游会真实同步。建议克隆到新目录，避免不同版本同时打开同一工作树。
- 15:26 的长测采样显示同一进程已运行 25817 秒，71 个空闲周期、11 轮交替编辑，3 次 503 后按退避计时器恢复，无待处理事故。此处仅记录交付时进度。Intel Mac 图谱帧率未达标，保留整体 CI 失败。
- 15:28 左右本次窗口关闭，Playwright 报错 `Target page, context or browser has been closed`。最后一次采样 uptime 25879 秒，队列为空、无冲突、无事故，残留租约为 released。Windows 未发现对应崩溃记录，未确认退出原因。记录 SHA-256 为 `5c03ea3cc5a4bf824ac4af4b9c3c8ad789a33b1be62059c6dc1d2125cc4871c5`，未达到 24 小时，不累计。
- 15:30 使用 8745692 测试驱动和同一 56697de 成品在空白目录重新运行。初始强杀与持锁恢复按预期完成，开始连续计时。只对隔离长测窗口隐藏任务栏入口、记录退出码。首次隐藏后 ready-to-show 会再次显示，核实该测试目录和 PID 后重新隐藏，后续测试驱动也监听 show 事件。未改动应用代码。

### 2026-12-16 体验反馈与候选更新

- 用户从 GitHub 检出已有库后，块文档的标题、列表、正文出现行尾 ID。只读比对显示索引为 LF，工作树 234 处换行都是 CRLF，148 处行尾锚点，未发现连续双锚点。未写入、迁移或上传用户笔记。另一次自动同步成功后，下一周期远端操作失败，诊断码 REMOTE_OPERATION_FAILED，未发现冲突事故，无法由现有诊断确认失败原因。
- 复现与回归见 `packages/kernel/tests/block-id-crlf.test.ts`。预处理按 LF 拆行留下 CR，常规锚点与独立锚点均失效。对照 LF 又复现 taskItem schema 丢弃已提取的 ID。c7cdd2a 修复既有待办 ID、剪贴板及 YAML 边界。首轮 3 失败，YAML 反例单测也先失败，修复后内核 324 通过，全量 2126 通过、7 跳过。双轴检查补充围栏内异种、较短、带非空后缀的分隔行，3 条反例先失败，bbe5035 统一解析与复制的围栏判定后内核 327 通过。内核类型检查及变更文件 ESLint 通过。
- `pnpm build` 后 `node scripts/run-builder.mjs --win --x64 --publish never --config.electronDist=node_modules/electron/dist --config.directories.output=release/p6-bbe5035 --config.win.signAndEditExecutable=false --config.npmRebuild false`。[审计](../evidence/P6/audit-bbe5035.json)仍为单内核。Windows x64 本机修正版 SHA-256 为 `bb67471e8299a9392829e5e53231ee934baf3d524baef5cec827766a355cbf4d`，未签名。独立配置快捷方式「NexNote 块文档修正版」指向 bbe5035，未替换正式安装。Playwright 操作隔离 Git 库的 CRLF 块文档，打开后文件逐字节不变，编辑区不显示锚点，改标题并保存后随标题重命名，标题、父子待办和段落的四个 ID 顺序、值与数量保持不变。
- [第二十四轮](https://github.com/Aiden-FE/nexnote/actions/runs/49749437843) 验证快照 bee951a7d2fb33bd8aad6aa1495f70daeec86e70，只追加核对过的五个文件，未上传本地记录。c7cdd2a 的短时试跑在更新候选后主动停止，不参与验收。16:04 使用 bbe5035 的同一构建与测试提交开始完整长测，先前 56697de 的独立长测保留作对照，时长不相加。
- bbe5035 全量 pnpm test 用时 227.08 秒，239 个文件通过、2 个文件跳过，2129 项通过、7 项跳过、0 失败。

### 2026-12-16 长测验收决定

用户决定长测视为通过。16:10 已停止两组隔离进程，未停止用户应用。按[逐轮实测](../evidence/P6/soak-decision-20261216.json)独立保留记录。56697de 最长一轮采样跨度 7 小时 11 分 9 秒，71 个空闲周期、11 轮交替编辑、3 次断网恢复。其独立重测约 39 分钟。最终 bbe5035 样本跨度约 5 分 8 秒，完成持锁中断恢复、切库和一次 503 退避重连。各轮观测均未发现阻塞或冲突。未将分散运行合计为连续长测，未生成 24 小时成功标记。用户接受现有时长仅用于本次研发验收，保留自动发布校验与禁止公开发布的决定。

### 2026-12-16 第二十四轮结论

[运行 49749437843](https://github.com/Aiden-FE/nexnote/actions/runs/49749437843) 于上海时间 16:03:18 至 16:55:16 执行，耗时 51 分 58 秒。[作业和摘要](../evidence/P6/ci-49749437843.json)及[逐项记录](../evidence/P6/matrix-49749437843.json)绑定验证分支提交 bee951a7d2fb33bd8aad6aa1495f70daeec86e70。核验 42 份归档的 GitHub SHA-256 与 140 份文件。总体校验按预期返回 1，保留原始失败。

- Windows x64 和 Ubuntu x64 各通过 E0–E12、10 组各 100 轮混合事件。基础矩阵耗时最长的 Windows 冲突作业 26 分 34 秒，其中真实 Git 实验 25 分 22 秒。依照 ADR-0032 通过基础矩阵才执行混合压力，Windows 最慢分组 25 分 15 秒，Ubuntu 最慢分组 5 分 45 秒。当前工作流等待两平台全部基础作业，merge 与 rebase 也在同一作业内各执行 50 次。可在保留先后次序和证据校验的前提下分开两种冲突策略并行执行。
- Windows、Linux、macOS ARM 和 Intel 的升级、持锁强杀、重启、切库、注入 resume 与自动同步均通过。HTTP 503 后分别在 307751、301530、303941、305527 毫秒恢复。Windows、Linux 和 macOS ARM 产品检查各 271/271，Intel Mac 270/271，图谱 500 节点及 2000 条边交互 13.9 FPS，门槛 30。总计 37/38 作业成功。此项性能问题独立于同步研发范围，仍阻止公开发布。
- 自查确认无自动同步默认关闭、旧内核回退或替换正式安装行为。开发验收含时长豁免与模拟唤醒，保留实际用户库曾出现一次无法归因的 REMOTE_OPERATION_FAILED 反馈。未合并、打标签或发布。

## 正式交付

2026-12-16 18:40:53（北京时间）公开发布 [v0.0.39](https://github.com/Aiden-FE/nexnote/releases/tag/v0.0.39)，标签对应 3112743a5361b3bcfdd0ad27b9e6ded3b8eb3388。v0.0.38 标签保留、未发布。未合并验证分支，未更改远端 master，未改动用户知识库及已安装的应用。

- 03392db 修复 Windows 短路径及 macOS 临时目录别名导致的队列查询和索引事件问题。缩放期间在 Canvas 绘制完整图谱，结束后恢复矢量渲染。本地 pnpm test 2130 通过、7 跳过，类型及 lint 通过。
- [候选矩阵](https://github.com/Aiden-FE/nexnote/actions/runs/49763422541) 的 ARM 作业因容量不足取消，已在[独立 ARM 作业](https://github.com/Aiden-FE/nexnote/actions/runs/49766539278)补测。应用、依赖及测试与发布标签一致。见 [CI 摘要](../evidence/P6/ci-49763422541.json) 和 [验证记录](../evidence/P6/matrix-49763422541.json)。Windows 和 Linux 各通过 E0–E12、1000 轮混合事件。四平台界面各 271/271。图谱 500 节点和 2000 条边测得 Intel Mac 38.2、Apple Silicon 59.5、Windows 62.0、Linux 59.0 FPS，没有使用例外。
- [正式工作流](https://github.com/Aiden-FE/nexnote/actions/runs/49770559217) 18:03:18 至 18:40:58，37 分 40 秒，超出 5–20 分钟目标。首轮遇到 Electron 下载 HTTP 504、ARM 容量不足和 watcher 用例等待超时。只重跑未通过的作业后 18 项成功。18:33:12 进入审批。常规流程按需长测，本版未执行 24 小时长测。
- 四平台用 v0.0.37 及本次正式包验证升级、持锁强杀、重启、切库、网络失败及注入联网与唤醒事件后的自动同步。默认 300 秒，候选版另测自然退避。正式 ARM 包界面 271/271，图谱 58.5 FPS。用户接受自动化验证范围后执行 release-qa 审批。[不可变报告](https://github.com/Aiden-FE/nexnote/blob/3b96b3f7f6434f5f3528cb65a52a125edf1eb3ee/docs/release/qa/v0.0.39.json) SHA-256 为 141fc3cafe94f032acc6d81d25557b856297ebc12cf3be35c785d78513bc6d09。
- 核对 latest 稳定版、17 个资产 SHA-256、SHA256SUMS 和 3 个更新清单。发布前核验清单 SHA-512，发布后核对清单原始摘要、版本、引用与大小。Windows 安装程序 SHA-256 为 1d42bcb977bce0d200de63eec099cc508041c5fd19253064029643efb35f7f13。直接下载在本机超时，匿名 GitHub API 范围请求返回 206 和 MZ 文件头。未在本机重新下载完整安装包。
- 未人工验证实际设备安装卸载、信任弹窗、文件关联、密钥环界面和应用内完整网络升级。Windows 未签名，macOS Ad hoc 未公证，Linux 无 GPG 签名。此前真实库一次 REMOTE_OPERATION_FAILED 原因仍不确定。
