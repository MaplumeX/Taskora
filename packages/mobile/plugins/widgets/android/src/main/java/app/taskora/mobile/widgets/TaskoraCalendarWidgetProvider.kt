package app.taskora.mobile.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.text.SpannableString
import android.text.Spanned
import android.text.style.StrikethroughSpan
import android.text.style.StyleSpan
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat
import org.json.JSONObject

/**
 * Taskora 安卓桌面月历网格小组件（AppWidgetProvider）。
 *
 * 视觉与数据口径对齐应用内 Calendar 页面：
 * - 6 行 × 7 列月历网格，按账号偏好 weekStartsOn（周一/周日）排布；
 * - 格内按「日程（订阅色左边线）→ 活跃任务（Deadline 到期/逾期红底，其余主色浅底）→
 *   已了结任务（Completed / Cancelled 淡化，Cancelled 带删除线）→ Repeat Preview（虚线边框）」
 *   依次展示色块，超出按小组件高度动态算出的容量后折叠为 `+N`；
 * - 顶部支持 `<` / `>` 翻月与「今天」一键回到当月，右上角「+」带今天日期拉起快速添加；
 * - 点击任一日期格通过 PendingIntent.getActivity 直达 `/calendar?date=YYYY-MM-DD`，
 *   规避 Android 14+ BAL 限制并在应用内直接打开当天面板（CalendarDaySheet）。
 */
class TaskoraCalendarWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray,
    ) {
        val appContext = context.applicationContext
        for (appWidgetId in appWidgetIds) {
            updateWidget(appContext, appWidgetManager, appWidgetId)
        }
        val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(appContext))
        if (snapshot != null) {
            WidgetMidnightAlarm.schedule(appContext, snapshot.timeZone)
        }
    }

    override fun onAppWidgetOptionsChanged(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetId: Int,
        newOptions: Bundle,
    ) {
        updateWidget(context.applicationContext, appWidgetManager, appWidgetId, newOptions)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        val appContext = context.applicationContext
        for (appWidgetId in appWidgetIds) {
            WidgetStore.deleteCalendarMonth(appContext, appWidgetId)
        }
        if (!TaskoraWidgetProvider.hasAnyWidgets(appContext)) {
            WidgetMidnightAlarm.cancel(appContext)
        }
    }

    override fun onDisabled(context: Context) {
        val appContext = context.applicationContext
        if (!TaskoraWidgetProvider.hasAnyWidgets(appContext)) {
            WidgetMidnightAlarm.cancel(appContext)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = intent.action ?: return
        if (action != ACTION_PREV_MONTH && action != ACTION_NEXT_MONTH && action != ACTION_TODAY_MONTH) {
            return
        }
        val appContext = context.applicationContext
        val appWidgetId = intent.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        )
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) return
        val manager = AppWidgetManager.getInstance(appContext)
        val activeIds = manager.getAppWidgetIds(
            ComponentName(appContext, TaskoraCalendarWidgetProvider::class.java),
        )
        if (appWidgetId !in activeIds) return

        val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(appContext)) ?: return
        val (todayYmd, _) = WidgetQueries.todayAndTomorrow(snapshot.timeZone)
        val todayYm = todayYmd.take(7)

        when (action) {
            ACTION_TODAY_MONTH -> {
                WidgetStore.saveCalendarMonth(appContext, appWidgetId, null)
            }
            ACTION_PREV_MONTH, ACTION_NEXT_MONTH -> {
                val delta = if (action == ACTION_PREV_MONTH) -1 else 1
                val baseYm = WidgetStore.getCalendarMonth(appContext, appWidgetId) ?: todayYm
                val (baseYear, baseMonth) = WidgetQueries.parseYearMonth(baseYm)
                    ?: WidgetQueries.parseYearMonth(todayYm)
                    ?: return
                val (nextYear, nextMonth) = WidgetQueries.shiftYearMonth(baseYear, baseMonth, delta)
                val nextYm = WidgetQueries.formatYearMonth(nextYear, nextMonth)
                WidgetStore.saveCalendarMonth(
                    appContext,
                    appWidgetId,
                    if (nextYm == todayYm) null else nextYm,
                )
            }
        }
        updateWidget(appContext, manager, appWidgetId)
    }

    companion object {
        private const val ACTION_PREV_MONTH = "app.taskora.mobile.widgets.ACTION_CAL_PREV_MONTH"
        private const val ACTION_NEXT_MONTH = "app.taskora.mobile.widgets.ACTION_CAL_NEXT_MONTH"
        private const val ACTION_TODAY_MONTH = "app.taskora.mobile.widgets.ACTION_CAL_TODAY_MONTH"
        private const val QUICK_ADD_ACTIVITY_CLASS = "app.taskora.mobile.statusbar.QuickAddActivity"
        private const val EXTRA_INITIAL_DRAFT = "initialDraft"

        private const val REQ_CAL_HEADER_BASE = 630000
        private const val REQ_CAL_ADD_BASE = 631000
        private const val REQ_CAL_PREV_BASE = 632000
        private const val REQ_CAL_NEXT_BASE = 633000
        private const val REQ_CAL_TODAY_BASE = 634000
        private const val REQ_CAL_DAY_BASE = 640000

        private val WEEKDAY_VIEW_IDS = intArrayOf(
            R.id.widget_calendar_weekday_0,
            R.id.widget_calendar_weekday_1,
            R.id.widget_calendar_weekday_2,
            R.id.widget_calendar_weekday_3,
            R.id.widget_calendar_weekday_4,
            R.id.widget_calendar_weekday_5,
            R.id.widget_calendar_weekday_6,
        )

        private val ROW_VIEW_IDS = intArrayOf(
            R.id.widget_calendar_row_0,
            R.id.widget_calendar_row_1,
            R.id.widget_calendar_row_2,
            R.id.widget_calendar_row_3,
            R.id.widget_calendar_row_4,
            R.id.widget_calendar_row_5,
        )

        fun hasWidgets(context: Context): Boolean {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                ComponentName(context, TaskoraCalendarWidgetProvider::class.java),
            )
            return ids.isNotEmpty()
        }

        fun updateAll(context: Context) {
            val appContext = context.applicationContext
            val manager = AppWidgetManager.getInstance(appContext)
            val ids = manager.getAppWidgetIds(
                ComponentName(appContext, TaskoraCalendarWidgetProvider::class.java),
            )
            if (ids.isEmpty()) return
            for (id in ids) {
                updateWidget(appContext, manager, id)
            }
        }

        fun updateWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int,
            optionsOverride: Bundle? = null,
        ) {
            val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(context))
            val isDark = WidgetQueries.isDarkTheme(context, snapshot)
            val labels = snapshot?.labels ?: WidgetQueries.defaultLabels(context)

            val layoutRes = if (isDark) R.layout.widget_calendar_dark else R.layout.widget_calendar_light
            val views = RemoteViews(context.packageName, layoutRes)

            val primaryColor = ContextCompat.getColor(
                context,
                if (isDark) R.color.widget_primary_dark else R.color.widget_primary_light,
            )
            val calendarColor = ContextCompat.getColor(
                context,
                if (isDark) R.color.widget_calendar_dark else R.color.widget_calendar_light,
            )
            val mutedColor = ContextCompat.getColor(
                context,
                if (isDark) R.color.widget_muted_dark else R.color.widget_muted_light,
            )

            views.setInt(R.id.widget_calendar_header_icon, "setColorFilter", calendarColor)
            views.setInt(R.id.widget_calendar_btn_prev, "setColorFilter", mutedColor)
            views.setInt(R.id.widget_calendar_btn_next, "setColorFilter", mutedColor)
            views.setInt(R.id.widget_calendar_btn_add, "setColorFilter", primaryColor)
            views.setContentDescription(R.id.widget_calendar_btn_prev, labels.calendarPrevious)
            views.setContentDescription(R.id.widget_calendar_btn_next, labels.calendarNext)
            views.setContentDescription(R.id.widget_calendar_btn_add, labels.addTask)
            views.setTextViewText(R.id.widget_calendar_btn_today, labels.calendarToday)

            if (snapshot == null) {
                views.setTextViewText(R.id.widget_calendar_title, labels.calendar)
                views.setViewVisibility(R.id.widget_calendar_btn_prev, View.GONE)
                views.setViewVisibility(R.id.widget_calendar_btn_next, View.GONE)
                views.setViewVisibility(R.id.widget_calendar_btn_today, View.GONE)
                views.setViewVisibility(R.id.widget_calendar_body, View.GONE)
                views.setTextViewText(R.id.widget_calendar_signed_out, labels.signedOut)
                views.setViewVisibility(R.id.widget_calendar_signed_out, View.VISIBLE)

                val signInPending = launchMainPendingIntent(
                    context = context,
                    requestCode = REQ_CAL_HEADER_BASE + appWidgetId,
                    route = "/calendar",
                )
                if (signInPending != null) {
                    views.setOnClickPendingIntent(R.id.widget_calendar_header_open, signInPending)
                    views.setOnClickPendingIntent(R.id.widget_calendar_btn_add, signInPending)
                    views.setOnClickPendingIntent(R.id.widget_calendar_signed_out, signInPending)
                }
                appWidgetManager.updateAppWidget(appWidgetId, views)
                return
            }

            val viewedYm = WidgetStore.getCalendarMonth(context, appWidgetId)
            val model = WidgetQueries.buildCalendarMonth(context, snapshot, viewedYm)
            // 跨月自然滚到所浏览的月份后，自动清掉固定月份以便下月继续跟随今天。
            if (model.isCurrentMonth && viewedYm != null) {
                WidgetStore.saveCalendarMonth(context, appWidgetId, null)
            }

            views.setTextViewText(R.id.widget_calendar_title, model.periodLabel)
            views.setViewVisibility(R.id.widget_calendar_btn_prev, View.VISIBLE)
            views.setViewVisibility(R.id.widget_calendar_btn_next, View.VISIBLE)
            views.setViewVisibility(
                R.id.widget_calendar_btn_today,
                if (model.isCurrentMonth) View.GONE else View.VISIBLE,
            )
            views.setViewVisibility(R.id.widget_calendar_body, View.VISIBLE)
            views.setViewVisibility(R.id.widget_calendar_signed_out, View.GONE)

            // 头部点击打开应用内 Calendar（非当月携带 ?month=YYYY-MM）
            val headerRoute = if (model.isCurrentMonth) "/calendar" else "/calendar?month=${model.yearMonth}"
            launchMainPendingIntent(
                context = context,
                requestCode = REQ_CAL_HEADER_BASE + appWidgetId,
                route = headerRoute,
            )?.let {
                views.setOnClickPendingIntent(R.id.widget_calendar_header_open, it)
            }

            // 翻月与回今天按钮
            views.setOnClickPendingIntent(
                R.id.widget_calendar_btn_prev,
                monthNavPendingIntent(context, appWidgetId, ACTION_PREV_MONTH, REQ_CAL_PREV_BASE + appWidgetId),
            )
            views.setOnClickPendingIntent(
                R.id.widget_calendar_btn_next,
                monthNavPendingIntent(context, appWidgetId, ACTION_NEXT_MONTH, REQ_CAL_NEXT_BASE + appWidgetId),
            )
            views.setOnClickPendingIntent(
                R.id.widget_calendar_btn_today,
                monthNavPendingIntent(context, appWidgetId, ACTION_TODAY_MONTH, REQ_CAL_TODAY_BASE + appWidgetId),
            )

            // 右上角「+」带今天日期拉起快速添加
            val draftJson = JSONObject().put("scheduledDate", model.todayYmd).toString()
            views.setOnClickPendingIntent(
                R.id.widget_calendar_btn_add,
                quickAddPendingIntent(context, appWidgetId, draftJson),
            )

            // 星期标题行
            for (i in 0 until 7) {
                views.setTextViewText(WEEKDAY_VIEW_IDS[i], model.weekdayLabels.getOrElse(i) { "" })
            }

            // 按当前小组件高度推算每格可放色块行数（含 +N 行）
            val options = optionsOverride ?: appWidgetManager.getAppWidgetOptions(appWidgetId)
            val capacity = computeCellCapacity(options)
            val cellLayoutRes = if (isDark) {
                R.layout.widget_calendar_cell_dark
            } else {
                R.layout.widget_calendar_cell_light
            }

            for (row in 0 until 6) {
                val rowViewId = ROW_VIEW_IDS[row]
                views.removeAllViews(rowViewId)
                for (col in 0 until 7) {
                    val cellIndex = row * 7 + col
                    val cell = model.cells[cellIndex]
                    val cellViews = buildCellViews(
                        context = context,
                        appWidgetId = appWidgetId,
                        cellIndex = cellIndex,
                        cell = cell,
                        cellLayoutRes = cellLayoutRes,
                        capacity = capacity,
                        isDark = isDark,
                    )
                    views.addView(rowViewId, cellViews)
                }
            }

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }

        private fun computeCellCapacity(options: Bundle?): Int {
            val minHeightDp = options?.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 0) ?: 0
            if (minHeightDp <= 0) return 2
            val gridHeightDp = (minHeightDp - 68).coerceAtLeast(100)
            val rowHeightDp = gridHeightDp / 6f
            return ((rowHeightDp - 18f) / 14f).toInt().coerceIn(1, 4)
        }

        private fun buildCellViews(
            context: Context,
            appWidgetId: Int,
            cellIndex: Int,
            cell: WidgetCalendarDayCell,
            cellLayoutRes: Int,
            capacity: Int,
            isDark: Boolean,
        ): RemoteViews {
            val cellViews = RemoteViews(context.packageName, cellLayoutRes)

            // 日期号 + 今天高亮圆标（对齐 CalendarDayCell）
            val dayLabel: CharSequence = if (cell.isToday) {
                SpannableString(cell.dayOfMonth.toString()).apply {
                    setSpan(StyleSpan(Typeface.BOLD), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            } else {
                cell.dayOfMonth.toString()
            }
            cellViews.setTextViewText(R.id.widget_calendar_cell_day, dayLabel)

            if (cell.isToday) {
                val todayBg = if (isDark) {
                    R.drawable.widget_calendar_today_circle_dark
                } else {
                    R.drawable.widget_calendar_today_circle_light
                }
                cellViews.setInt(R.id.widget_calendar_cell_day, "setBackgroundResource", todayBg)
                cellViews.setTextColor(R.id.widget_calendar_cell_day, Color.WHITE)
            } else {
                cellViews.setInt(R.id.widget_calendar_cell_day, "setBackgroundResource", 0)
                val dayColorRes = when {
                    cell.outOfMonth && isDark -> R.color.widget_cal_out_text_dark
                    cell.outOfMonth -> R.color.widget_cal_out_text_light
                    isDark -> R.color.widget_muted_dark
                    else -> R.color.widget_muted_light
                }
                cellViews.setTextColor(
                    R.id.widget_calendar_cell_day,
                    ContextCompat.getColor(context, dayColorRes),
                )
            }

            // 色块列表（超出 capacity 时保留 capacity - 1 条 + "+N"）
            cellViews.removeAllViews(R.id.widget_calendar_cell_chips)
            val overflow = cell.chips.size > capacity
            val visible = if (overflow) {
                cell.chips.take((capacity - 1).coerceAtLeast(0))
            } else {
                cell.chips
            }
            val hiddenCount = cell.chips.size - visible.size

            for (chip in visible) {
                cellViews.addView(
                    R.id.widget_calendar_cell_chips,
                    buildChipViews(context, chip, isDark, cell.outOfMonth),
                )
            }
            if (hiddenCount > 0) {
                val moreLayout = if (isDark) {
                    R.layout.widget_calendar_chip_more_dark
                } else {
                    R.layout.widget_calendar_chip_more_light
                }
                val moreViews = RemoteViews(context.packageName, moreLayout)
                moreViews.setTextViewText(R.id.widget_calendar_chip_more_text, "+$hiddenCount")
                if (cell.outOfMonth) {
                    val outColor = ContextCompat.getColor(
                        context,
                        if (isDark) R.color.widget_cal_out_text_dark else R.color.widget_cal_out_text_light,
                    )
                    moreViews.setTextColor(R.id.widget_calendar_chip_more_text, outColor)
                }
                cellViews.addView(R.id.widget_calendar_cell_chips, moreViews)
            }

            // 点击日期格直达应用内 /calendar?date=YYYY-MM-DD 打开当天面板
            launchMainPendingIntent(
                context = context,
                requestCode = REQ_CAL_DAY_BASE + appWidgetId * 64 + cellIndex,
                route = "/calendar?date=${cell.dateYmd}",
            )?.let {
                cellViews.setOnClickPendingIntent(R.id.widget_calendar_cell_root, it)
            }

            return cellViews
        }

        private fun buildChipViews(
            context: Context,
            chip: WidgetCalendarChip,
            isDark: Boolean,
            outOfMonth: Boolean,
        ): RemoteViews {
            if (chip.kind == CalendarChipKind.EVENT) {
                val layoutRes = if (isDark) {
                    R.layout.widget_calendar_chip_event_dark
                } else {
                    R.layout.widget_calendar_chip_event_light
                }
                val chipViews = RemoteViews(context.packageName, layoutRes)
                chipViews.setTextViewText(R.id.widget_calendar_chip_event_text, chip.title)
                val barColor = WidgetQueries.calendarEventColorInt(context, chip.colorKey)
                val effectiveBarColor = if (outOfMonth) applyAlpha(barColor, 0.45f) else barColor
                chipViews.setInt(R.id.widget_calendar_chip_event_bar, "setBackgroundColor", effectiveBarColor)
                val textColor = ContextCompat.getColor(
                    context,
                    when {
                        outOfMonth && isDark -> R.color.widget_cal_out_text_dark
                        outOfMonth -> R.color.widget_cal_out_text_light
                        isDark -> R.color.widget_fg_dark
                        else -> R.color.widget_fg_light
                    },
                )
                chipViews.setTextColor(R.id.widget_calendar_chip_event_text, textColor)
                return chipViews
            }

            val layoutRes = if (isDark) {
                R.layout.widget_calendar_chip_dark
            } else {
                R.layout.widget_calendar_chip_light
            }
            val chipViews = RemoteViews(context.packageName, layoutRes)

            val bgRes = when (chip.kind) {
                CalendarChipKind.TASK_DEADLINE_URGENT -> if (isDark) {
                    R.drawable.widget_calendar_chip_deadline_dark
                } else {
                    R.drawable.widget_calendar_chip_deadline_light
                }
                CalendarChipKind.TASK_COMPLETED, CalendarChipKind.TASK_CANCELLED -> if (isDark) {
                    R.drawable.widget_calendar_chip_settled_dark
                } else {
                    R.drawable.widget_calendar_chip_settled_light
                }
                CalendarChipKind.PREVIEW -> if (isDark) {
                    R.drawable.widget_calendar_chip_preview_dark
                } else {
                    R.drawable.widget_calendar_chip_preview_light
                }
                else -> if (isDark) {
                    R.drawable.widget_calendar_chip_task_dark
                } else {
                    R.drawable.widget_calendar_chip_task_light
                }
            }
            chipViews.setInt(R.id.widget_calendar_chip_text, "setBackgroundResource", bgRes)

            val textColorRes = when {
                outOfMonth && isDark -> R.color.widget_cal_out_text_dark
                outOfMonth -> R.color.widget_cal_out_text_light
                chip.kind == CalendarChipKind.TASK_COMPLETED ||
                    chip.kind == CalendarChipKind.TASK_CANCELLED ||
                    chip.kind == CalendarChipKind.PREVIEW ->
                    if (isDark) R.color.widget_muted_dark else R.color.widget_muted_light
                isDark -> R.color.widget_fg_dark
                else -> R.color.widget_fg_light
            }
            chipViews.setTextColor(
                R.id.widget_calendar_chip_text,
                ContextCompat.getColor(context, textColorRes),
            )

            val label: CharSequence = if (chip.kind == CalendarChipKind.TASK_CANCELLED) {
                SpannableString(chip.title).apply {
                    setSpan(StrikethroughSpan(), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
                }
            } else {
                chip.title
            }
            chipViews.setTextViewText(R.id.widget_calendar_chip_text, label)
            return chipViews
        }

        private fun applyAlpha(color: Int, factor: Float): Int {
            val alpha = (Color.alpha(color) * factor).toInt().coerceIn(0, 255)
            return Color.argb(alpha, Color.red(color), Color.green(color), Color.blue(color))
        }

        private fun monthNavPendingIntent(
            context: Context,
            appWidgetId: Int,
            action: String,
            requestCode: Int,
        ): PendingIntent {
            val intent = Intent(context, TaskoraCalendarWidgetProvider::class.java).apply {
                this.action = action
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                data = Uri.parse("taskora-widget://calendar/$appWidgetId/nav/$action")
            }
            return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun launchMainPendingIntent(
            context: Context,
            requestCode: Int,
            route: String,
        ): PendingIntent? {
            val intent = context.packageManager
                .getLaunchIntentForPackage(context.packageName)
                ?.apply {
                    addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP or
                            Intent.FLAG_ACTIVITY_CLEAR_TOP,
                    )
                    putExtra(WidgetsPlugin.EXTRA_LAUNCH_KIND, WidgetsPlugin.LAUNCH_KIND_NAVIGATE)
                    putExtra(WidgetsPlugin.EXTRA_LAUNCH_TARGET, route)
                } ?: return null
            return PendingIntent.getActivity(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        private fun quickAddPendingIntent(
            context: Context,
            appWidgetId: Int,
            initialDraftJson: String?,
        ): PendingIntent {
            val intent = Intent().apply {
                setClassName(context.packageName, QUICK_ADD_ACTIVITY_CLASS)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (!initialDraftJson.isNullOrBlank()) {
                    putExtra(EXTRA_INITIAL_DRAFT, initialDraftJson)
                }
            }
            return PendingIntent.getActivity(
                context,
                REQ_CAL_ADD_BASE + appWidgetId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
