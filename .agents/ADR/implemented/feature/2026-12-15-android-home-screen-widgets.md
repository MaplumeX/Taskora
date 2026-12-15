# ADR: Android 可配置桌面列表小组件

Status: implemented

## Problem

Taskora 安卓端此前只有状态栏单行常驻通知作为主界面外的轻量入口，用户无法在系统桌面直接浏览某一份任务列表（Today / Inbox / Upcoming 或特定 Project / Area / Tag）、就地勾选完成任务，或在特定列表语境下快速添加任务。

同时，Taskora 坚持前台同步模型（[the local-first engine decision](../architecture/2026-09-20-local-first-engine.md)），不在后台唤醒 WebView 或周期同步本地副本；而 Android 14+ 对 `BroadcastReceiver` 拉起 Activity 施加后台启动限制（BAL），且 `QuickAddActivity` 的数据快照原先挂在状态栏通知开关生命周期下。

## Decision

- **新增仓库内本地插件 `tauri-plugin-widgets`（`packages/mobile/plugins/widgets`）**：提供单一可自由缩放、可重新配置（`widgetFeatures="reconfigurable"`）的列表小组件 `TaskoraWidgetProvider`，添加或长按配置时经原生 `WidgetConfigActivity` 选择 `Today` / `Inbox` / `Upcoming` 或任意活跃 `Project` / `Area` / `Tag`。
- **统一快照推送 + 账号时区跨天重算**：JS 侧在登录、Engine 变更、偏好变化与回前台时，把未了结未进 Trash 的 `Task`（已按 `Position` 排序、并按 Effective Tags + Nested Tags 预展开 `matchedTagIds`）、活跃 `Project` / `Area` / `Tag`、偏好（账号时区、主题、语言）与本地化文案序列化为一份紧凑 JSON 推入原生 `SharedPreferences`。原生侧以 `AlarmManager` 预约账号时区下一个 `00:00:05` 自动重绘所有小组件，跨天无需拉起 WebView。
- **App 外勾选完成沿用后台凭据直达通路**：扩展 [out-of-app writes via background token](../architecture/2026-10-17-out-of-app-writes-via-background-token.md)，在 `Sync Hub` 新增受 `BackgroundTokenGuard` 保护的 `POST /widgets/complete`。桌面勾选时原生立即将任务写入队列与防闪烁集合并刷新所有小组件，同时经 `WorkManager` 一次性任务送达 `Sync Hub`（幂等且按勾选时刻了结、派生 `Repeat Instance`）；尚未送达的条目由 App 下次运行时绕过撤销历史直接落库。
- **复用的快速添加浮层支持初始上下文**：扩展 [Android Quick Add WebView card](../architecture/2026-10-09-android-quick-add-webview-card.md)，小组件右上角「+」通过 `EXTRA_INITIAL_DRAFT` 传入当前列表上下文（Today 预填今天、Upcoming 预填明天、Project / Area / Tag 预填对应归属或标签）。快速添加数据快照不再随关闭状态栏通知被清空（改为登出时显式清除），且提交时经应用内广播乐观更新桌面小组件。
- **列表项点击走透明中转 Activity（`WidgetActionActivity`）**：`ListView` 模板 `PendingIntent` 指向独立无界面中转 Activity（`FLAG_MUTABLE` + 显式 Intent），规避 Android 14+ BAL 限制——点击勾选框静默完成并立即退出，点击任务行直接拉起 `MainActivity` 触发 `requestTaskReveal(taskId)`；点击头部则直接拉起 `MainActivity` 触发对应路由的 `requestNavigation(path)`。
- **视觉对齐 Things 3 纸面安静感**：亮/暗双布局遵循 [Things 3 visual language](../design/2026-09-27-things3-visual-language.md) 的背景、文字、Bucket 语义色与仅属于 Deadline 的红色警示。

## Alternatives considered

- **为每个 Bucket 单独注册多个不可配置小组件**：会割裂 Project / Area / Tag 的桌面展示需求，且在系统小组件选择器里堆叠过多入口。单一可配置列表小组件对齐 Things 3 形态，覆盖所有列表。
- **定期后台拉取 Sync Hub 刷新小组件**：需开放后台凭据读取完整任务列表并引入后台轮询功耗与同步冲突边界，违背前台同步模型与受限后台凭据原则。
- **列表项点击直接走 `BroadcastReceiver`**：在 Android 14+ 与部分国产 ROM 上，从 `BroadcastReceiver` 启动 `MainActivity` 会被后台启动限制拦截；改用透明中转 Activity 彻底规避。
- **引入 Jetpack Glance**：需要新增 Compose 编译链与较大依赖体积；现有 `RemoteViews` + `RemoteViewsService` 零额外编译插件依赖、与 `statusbar` 插件保持一致，并完整兼容 `minSdk = 24`。

## Consequences

- `OutOfAppController` 现承接三类 App 外写入：`POST /reminders/actions`、`POST /quick-add`、`POST /widgets/complete`，共用同一枚设备后台凭据；若连接的 `Sync Hub` 为旧版本（返回 404），勾选完成自动留待下次打开 App 时落库。
- 状态栏通知关闭不再清空 `QUICK_ADD_DATA_KEY`，改为登出时由 `clearQuickAddData` 统一清除，确保仅使用小组件而不开状态栏通知的用户也能在快速添加浮层里选择 Project / Area / Tag。
- 跨设备在其他端修改的任务不会在不开 App 时主动推送到安卓桌面小组件；打开 App 触发前台同步后即刻刷新。
