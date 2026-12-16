# ADR: Android 桌面月历小组件

Status: implemented

## Problem

在 [Android home screen widgets](2026-12-15-android-home-screen-widgets.md) 落地后，安卓桌面只有面向单份列表的 `TaskoraWidgetProvider`，用户无法像应用内 Calendar 页面那样在桌面按月历网格鸟瞰某个月的任务分布、外部日历订阅的日程（Calendar Event）与重复任务的下次预告（Repeat Preview），也无法直接点击某一日期进入当天的完整面板。

同时，月历小组件需要继续遵循前台同步模型（不引入后台轮询与 Jetpack Glance 编译链）、兼容 `minSdk = 24` 与 Android 14+ 后台启动限制（BAL），并在尺寸变化和跨天时保持可读性与账号时区口径一致。

## Decision

- **在 `tauri-plugin-widgets` 中新增独立月历小组件 `TaskoraCalendarWidgetProvider`**：免配置即放即用（4×4 默认网格、自由缩放），复用同一份 `WidgetSnapshot` 与账号时区午夜闹钟，与列表小组件共用 `updateAllProviders` / `hasAnyWidgets` 生命周期。
- **向后兼容扩展 `WidgetSnapshot` 承载完整月历数据**：保持 `v = 1` 并新增可选字段 `weekStartsOn`、`calendarSettledTasks`（以今天为中心前后 180 天内已了结的计划日期任务）、`repeatPreviews`（复用 `@taskora/engine` 的 `buildRepeatPreviews`）以及 `calendarEvents`（联网且有启用订阅时按前 2 月至后 4 月的 6 周窗口经 REST 拉取并按账号时区展开，带 5 分钟内存缓存、回前台失效，离线或失败返回空数组不阻断快照推送，见 [calendar subscriptions](../architecture/2026-10-10-calendar-subscriptions-fetched-by-hub.md)）。
- **纯 `RemoteViews` 6×7 月历网格与动态容量**：根布局固定 6 行等权 `LinearLayout`，每次刷新经 `removeAllViews` + `addView` 填充 42 格与格内色块；依据 `OPTION_APPWIDGET_MIN_HEIGHT`（并在 `onAppWidgetOptionsChanged` 实时重算）推算每格容量（1–4 条）并按 `CalendarDayCell` 口径折叠 `+N`。格内顺序与样式对齐应用内 Calendar：外部日程（订阅色左边线）→ 活跃任务（Deadline 到期/逾期红底，其余主色浅底）→ 已了结任务（淡化，Cancelled 以 `StrikethroughSpan` 加删除线）→ `Repeat Preview`（虚线边框，原生跨天时自动隐藏不晚于今天的预告）。避免在 `RemoteViews` 中使用 `<View>`、`setAlpha` 或 `setTypeface`，全部改用 `@RemoteView` 安全视图与显式浅色文字色值。
- **翻月状态按实例持久化，点击日期直达当天面板**：每个小组件实例在 `WidgetStore` 保存手动翻月目标 `YYYY-MM`（为空表示跟随当月，跨月自然滚入时自动归空），`<` / `>` / `今天` 走显式组件广播就地重绘；点击日期格经 `PendingIntent.getActivity` 直达 `/calendar?date=YYYY-MM-DD`，点击头部直达 `/calendar` 或 `/calendar?month=YYYY-MM`。应用内 `Calendar` 页面消费 `date` / `month` 查询参数（切换月份、打开 `CalendarDaySheet` 并以 `replace: true` 清理参数），确保反复点按同一天与系统返回行为一致。

## Alternatives considered

- **在列表小组件配置页增加「月历」选项共用一个 `AppWidgetProvider`**：月历网格需要完全不同的默认尺寸（4×4 vs 4×3）、预览图、无配置即用体验与 `RemoteViews` 布局结构；拆成独立 `TaskoraCalendarWidgetProvider` 让用户在系统小组件选择器里一眼区分「Taskora 列表」与「Taskora 日历」。
- **采用「上方迷你月历圆点 + 下方当日任务列表」双栏形态**：信息密度偏向单日待办而非整月排期鸟瞰；用户明确选择对齐应用内 Calendar 的月历网格形态，便于直接对照色块查看整月安排。
- **把 42 格全部硬编码进单个静态 XML 布局**：需要维护数百个不重复 ID 且难以按条目类型切换日程左边线 / 虚线预告 / `+N` 模板；采用 6 行容器 + `removeAllViews` / `addView` 嵌套 `RemoteViews` 在可控 Binder 体积内保持布局简洁与样式保真。

## Consequences

- 列表小组件上勾选完成的任务通过 `hiddenCompletedTaskIds` 在日历小组件中即时转为已了结淡化色块，与前端 Calendar 视图一致；快速添加带计划日期的任务也通过既有乐观广播同时刷新日历小组件。
- 外部日程（Calendar Event）与已了结任务按滚动窗口写入快照（日程前 2 月至后 4 月，已了结任务前后 180 天）；翻阅窗口之外的遥远月份时仅展示仍在 `snapshot.tasks` 里的活跃任务，点进应用即可查看全量。
- 因外部日程依赖 Sync Hub REST，未打开 App 时不会在后台自动拉取外部日历更新；回到 App 前台后会主动刷新日程缓存并推送最新快照。
