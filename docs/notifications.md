# 应用内统一通知中心

NexNote 的应用内通知只有一条渠道：主进程 `NotificationCenter` 保存收件箱并通过 IPC 广播，渲染层
`useNotificationStore` 只镜像权威列表。右下角铃铛、通知面板、未读徽标和浮层都读取同一份数据，不再各自维护
一套 toast / 计数。

## 模块如何发布

渲染层模块（React 组件或普通 store 均可）：

```ts
import { publishNotification } from '../stores/notification-store';

await publishNotification({
  source: 'git',
  severity: 'warning',
  title: '需要处理同步冲突',
  body: '本地与远端都修改了同一处，请打开同步诊断查看。',
  // 同一 dedupeKey 只收一条，适合可重复触发的后台事件。
  dedupeKey: 'git:sync-conflict:001',
});
```

主进程模块在可访问通知中心时调用同一个发布入口：

```ts
notifications.publish({
  source: 'index',
  severity: 'info',
  title: tCurrent('myFeature.notification.ready'),
  body: tCurrent('myFeature.notification.detail'),
});
```

`source` 是稳定模块标识（现有 UI 已翻译 `updates` / `vaults` / `git` / `plugins` / `index` / `editor` /
`general`，未知来源按原值显示）。`severity` 为 `info | success | warning | error | update`，缺省为 `info`。
`title` / `body` 是发布时已本地化的可读快照；`action` 目前只允许经过约束的 `open-settings` 导航。

主进程入口可直接由 `IpcServices.notifications` 注入，也可在启动组装处发布。应用级通知不随知识库切换丢失，
保存在 `nexnote-app.json` 的 `notifications` 字段，最多保留最新 `NOTIFICATION_LIMIT`（50）条。

## IPC 契约

共享契约在 `packages/shared/src/types/notification.ts` 与
`packages/shared/src/ipc/channels/notifications.ts`：

| 通道 | 请求 | 响应 |
| --- | --- | --- |
| `notifications:list` | 无 | 最近通知数组（新到在前） |
| `notifications:publish` | `NotificationDraft` | 创建或按 `dedupeKey` 命中的已有通知 |
| `notifications:markRead` | `{ id }` | 更新后的列表 |
| `notifications:markAllRead` | 无 | 更新后的列表 |
| `notifications:dismiss` | `{ id }` | 更新后的列表 |
| `notifications:clear` | 无 | 空列表 |

每次变更持久化后，主窗口收到 `notifications:changed`（`{ notifications }`）。发布内容在 IPC 入口经过运行时
校验：`source` / `title` / `body` 非空，长度上限分别 80 / 160 / 2000，`severity`、`dedupeKey` 与
`action` 白名单受约束，畸形 payload 返回 `IPC_PAYLOAD_INVALID`。通知正文不会执行 HTML；UI 以文本渲染。

## 渲染行为

- 新到通知进入收件箱，铃铛显示未读徽标；本次运行的新通知在右下角浮层提示。`update` 浮层保持到查看、关闭
  或打开通知中心；其他级别约 6 秒后仅收起浮层，仍保留未读状态。打开的面板已显示通知时不再叠加 toast。
- 更新浮层 / 收件箱条目点击「查看更新」会标记已读、关闭面板并打开「设置 → 应用更新」。普通条目的动作由
  `action` 决定；没有 action 的条目点击只标记已读。
- 面板支持逐条移除、全部已读与清空；`Escape` 或点击外部关闭，`Escape` / 关闭按钮把焦点还给铃铛。铃铛和
  面板按钮保留普通全局焦点环。启动时恢复的未读 `update` 通知仍会显示右下角浮层（避免错过检查时用户不在
  工作区），普通未读只亮徽标。
- 自动更新只在 `available`（发现严格更新的版本）与 `downloaded`（新版本下载完成）时生成通知；`checking`、
  `up-to-date`、`downloading`、`error` 等后台状态不制造用户通知。更新来源使用去重键 `updates:available:版本`
  与 `updates:downloaded:版本`。

实现位置：主进程 `packages/main/src/notifications/`（通知中心与更新映射）、
`packages/main/src/ipc/notification-handlers.ts`；渲染层 `packages/renderer/src/stores/notification-store.ts`
与 `packages/renderer/src/features/notifications/`；状态栏与欢迎页不再显示常驻版本号。

回归测试：`packages/main/tests/notification-center.test.ts`、
`packages/renderer/tests/notifications-center.test.tsx`、`packages/main/tests/ipc-registrar.test.ts` 中的通知 IPC
用例。真实 Electron 验收和截图见 [Shell 验收记录](ux/reviews/shell/validation.md#七后续反馈四项验收2026-12-25)。
