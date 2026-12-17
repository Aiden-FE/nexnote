# 正式包模型凭据存储不可用

Stage: P7
Status: verified
Owner: Codex (2026-12-17)

## 现象

v0.0.39 正式版提交模型配置时持续提示“系统凭据存储不可用，无法安全保存 API Key；请启用系统钥匙串后重试”。应用启动探测失败后永久缓存 `available=false`，后续写入不再尝试真实凭据后端。

## 根因

- 正式 Windows 安装包 SHA-256 `1d42bcb977bce0d200de63eec099cc508041c5fd19253064029643efb35f7f13`。用 7-Zip 解包后，`resources/app.asar` 仅含 `@napi-rs/keyring` JavaScript 包装层，`app.asar.unpacked/node_modules/@napi-rs` 也仅有 `keyring`。`keyring-win32-x64-msvc` 及其 `.node` 文件均缺失。
- `@napi-rs/keyring` 是根 optionalDependency，其平台二进制是传递 optionalDependency。本地预览包包含两者，但正式 CI 包漏收原生层，安装后的动态导入必然失败。
- 同一代码路径还有第二个缺陷：`KeyringSecretVault` 在构造时只探测一次并冻结 `available`。后端短暂不可用或启动顺序变化时，即使随后恢复也不会重试。

## 修复与验证

- `93712e7` 将四个发行目标的原生包显式列入根 optionalDependencies：Windows x64、macOS arm64/x64、Linux x64。新增 `scripts/verify-packaged-keyring.mjs`，在发布构建中检查实际解包目录内存在非空、非链接的目标 `.node`，缺失直接阻断。
- 新门禁对真实 v0.0.39 解包目录返回失败，对本机含原生层的预览成品返回成功。门禁与发布证据测试共 93 项通过。
- 凭据层取消永久可用性缓存，写入直接执行并保留失败闭环；从不可用中恢复的回归测试先红后绿。相关测试 48 项通过，根项目类型检查通过，完整 Vitest 239 文件、2132 通过、7 跳过。
- 真实 Windows 凭据管理器完成一次性测试凭据写入、读取、删除和删除后不存在验证，清理成功。未读取或改动用户 API Key。
- 本机 `pnpm build` 因 Windows esbuild 临时文件删除被拒绝而未产出；发布流程在干净构建机上重新构建并验证，不把本地构建失败算作通过。

## 发布跟踪

- 公开提交 `1b5965a8dec8d15f66e617c5e23aa2739a86d71b`，标签 `v0.0.40`，源码与本地 `93712e7` 逐文件一致。
- 正式工作流：https://github.com/Aiden-FE/nexnote/actions/runs/49960918128
- 2026-12-17 11:10:59（北京时间）公开发布 v0.0.40。17 项公开资产摘要、更新清单与下载地址回读通过。四个构建日志均记录对应 `Packaged credential binding verified`。Windows 安装程序 SHA-256 `fc3f734e23391ec6859b1d1d26d2a6271683b576bd86c5685304c743dab524f2`。
- 不可变 QA 报告：https://github.com/Aiden-FE/nexnote/blob/655c8b4c4ec7d7224a00b7703c01ce288c99353d/docs/release/qa/v0.0.40.json，SHA-256 `70613370397c701e9ce5903f27f2dd56f8363bd5c5be704dc3d69860f4c9281f`。同步内核未改，压力记录沿用同一源码与测试的候选证据并保留原始摘要；本次正式安装器另行验证升级与同步。未做 24 小时长测。
- 从公开 Release 下载 Windows 安装包并校验 SHA-256。解包后的 `app.asar` 版本为 0.0.40，主进程含动态 `available` getter、无构造时缓存，`put` 直接调用 `setPassword`。使用该公开包的 Electron 运行时和原生绑定完成一次性测试凭据写入、读取、删除及删除后不存在检查，全部成功。
- 首轮两个计时边界断言偶发失败，各自单文件本地复跑通过，CI 只重跑这两个分片后通过。首次失败记录保留。人工实体安装、系统信任弹窗和应用内完整升级仍未验证；Windows 未签名，macOS Ad hoc 未公证，Linux 无 GPG 签名。
