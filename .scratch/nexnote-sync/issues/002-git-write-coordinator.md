# Git 操作单写入协调器与锁边界

Type: grilling
Status: resolved
Claimed by: Codex
Resolved: 2026-12-14

## Question

决定所有会改变同一 vault 的 Git 操作如何实现单写入协调。范围至少覆盖自动提交、手动提交、pull、push、sync、restore、同步医生修复和初始化/切换 vault。需要在进程内队列、vault 级跨进程锁、操作取消与锁失效恢复之间做出取舍，并定义“读取状态”是否也必须进入同一协调边界。

结论必须能阻止 `.git/index`、rebase 状态目录、工作树和引用被交错修改，同时保留自动同步默认开启。

## Answer

采用每个 vault 一个 single-writer queue，并以 vault lease 作为写入权边界。具体协议已经固化为 [ADR-0027 知识库 Git 单写入协调与租约边界](../../../docs/adr/0027-vault-git-single-writer-coordinator.md)。

- 所有应用发起的 Git 写操作和应用文件写盘都进入同一 vault 队列，严格 FIFO。排队中的自动同步请求合并为一个，禁止自动同步插队。
- 写入事务从执行前快照开始持有租约，覆盖 Git 子进程、工作树/index 变化、最终快照和结果记录。sync 是父事务，flush、fetch、整合和 push 是内部阶段。
- 租约由 OS 独占锁和 `.nexnote/sync-runtime/lease.json` 元数据表达。OS 锁释放状态是唯一权威，owner token、PID、启动时间和心跳只供诊断。无法确认所有者状态时 fail-closed。
- doctor prepare 只读，execute 重新获取租约、重新快照并入队。vault 切换等待活动事务完成，取消尚未开始的自动同步并记录原因，再切换 root 和 watcher。
- Git 子进程超时只标记 blocked，不强杀、不自动 abort。纯观察性读取可并行，但任何用于执行写操作的快照必须在同一租约内获取。

本决策保留默认自动同步，解决的是应用内部 Git 与持久化写入的顺序和所有权问题。外部 Git 进程不受该队列控制，交由快照漂移和冲突模型识别。

## Evidence

- `packages/main/src/index.ts:63` 的 `requestSingleInstanceLock()` 只提供应用实例级保护。
- `packages/main/src/git/git-service.ts:247-268`、`:354-435`、`:980-1111` 展示了自动同步、自动提交、pull、push 和 sync 的独立入口。
- `packages/main/src/git/git-service.ts:384-390` 的 flush 通过 `autoTimer` 判断是否需要执行，无法覆盖已经把定时器置空并开始运行的回调。
- `packages/main/src/index.ts:82-89` 的 vault 切换回调会直接设置 Git root 并切 watcher，现有代码没有等待 Git 操作队列。
