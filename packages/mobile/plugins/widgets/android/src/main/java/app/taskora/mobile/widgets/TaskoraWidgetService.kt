package app.taskora.mobile.widgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.view.View
import android.widget.RemoteViews
import android.widget.RemoteViewsService
import androidx.core.content.ContextCompat

/**
 * 桌面小组件 ListView 的 RemoteViewsService。
 */
class TaskoraWidgetService : RemoteViewsService() {
    override fun onGetViewFactory(intent: Intent): RemoteViewsFactory {
        val appWidgetId = intent.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        )
        return TaskoraWidgetFactory(applicationContext, appWidgetId)
    }
}

private class TaskoraWidgetFactory(
    private val context: Context,
    private val appWidgetId: Int,
) : RemoteViewsService.RemoteViewsFactory {

    private var rows: List<WidgetRowItem> = emptyList()
    private var isDark: Boolean = false

    override fun onCreate() {
        reload()
    }

    override fun onDataSetChanged() {
        reload()
    }

    override fun onDestroy() {
        rows = emptyList()
    }

    override fun getCount(): Int = rows.size

    override fun getViewAt(position: Int): RemoteViews {
        val layoutRes = if (isDark) R.layout.widget_task_item_dark else R.layout.widget_task_item_light
        val views = RemoteViews(context.packageName, layoutRes)
        val item = rows.getOrNull(position) ?: return views

        // 复选框形态：被阻塞 → 锁定态；Someday → 虚线方框；其余 → 实线圆角方框（对齐 TaskCheckbox）
        val checkboxRes = when {
            item.blocked && isDark -> R.drawable.widget_checkbox_locked_dark
            item.blocked -> R.drawable.widget_checkbox_locked_light
            item.someday && isDark -> R.drawable.widget_checkbox_someday_dark
            item.someday -> R.drawable.widget_checkbox_someday_light
            isDark -> R.drawable.widget_checkbox_dark
            else -> R.drawable.widget_checkbox_light
        }
        views.setImageViewResource(R.id.widget_item_checkbox, checkboxRes)

        // 行首标记：[黄星 或 未来短日期胶囊] [重复图标]
        views.setViewVisibility(
            R.id.widget_item_today_star,
            if (item.showTodayStar) View.VISIBLE else View.GONE,
        )
        if (!item.dateChipText.isNullOrBlank()) {
            views.setTextViewText(R.id.widget_item_date_chip, item.dateChipText)
            views.setViewVisibility(R.id.widget_item_date_chip, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.widget_item_date_chip, View.GONE)
        }
        views.setViewVisibility(
            R.id.widget_item_repeat_icon,
            if (item.hasRepeat) View.VISIBLE else View.GONE,
        )

        // 标题 + 紧贴标题的备注 / 子任务 / 附件徽标
        views.setTextViewText(R.id.widget_item_title, item.title)
        val titleColorRes = when {
            item.blocked && isDark -> R.color.widget_muted_dark
            item.blocked -> R.color.widget_muted_light
            isDark -> R.color.widget_fg_dark
            else -> R.color.widget_fg_light
        }
        views.setTextColor(R.id.widget_item_title, ContextCompat.getColor(context, titleColorRes))

        views.setViewVisibility(
            R.id.widget_item_notes_icon,
            if (item.hasNotes) View.VISIBLE else View.GONE,
        )
        views.setViewVisibility(
            R.id.widget_item_subtasks_icon,
            if (item.hasSubtasks) View.VISIBLE else View.GONE,
        )
        views.setViewVisibility(
            R.id.widget_item_attachments_icon,
            if (item.hasAttachments) View.VISIBLE else View.GONE,
        )

        // 标题下方归属小字：仅直接父级一层（Project 优先，否则 Area）
        if (!item.contextSubtitle.isNullOrBlank()) {
            views.setTextViewText(R.id.widget_item_context, item.contextSubtitle)
            views.setViewVisibility(R.id.widget_item_context, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.widget_item_context, View.GONE)
        }

        // 行尾：提醒时刻（时钟 + HH:mm）
        if (!item.reminderTime.isNullOrBlank()) {
            views.setTextViewText(R.id.widget_item_reminder_text, item.reminderTime)
            views.setViewVisibility(R.id.widget_item_reminder_group, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.widget_item_reminder_group, View.GONE)
        }

        // 行尾：截止日期（旗帜 + 倒计时，到期/逾期变红）
        if (!item.deadlineText.isNullOrBlank()) {
            val deadlineColorRes = when {
                item.deadlineAlert && isDark -> R.color.widget_deadline_dark
                item.deadlineAlert -> R.color.widget_deadline_light
                isDark -> R.color.widget_muted_dark
                else -> R.color.widget_muted_light
            }
            val deadlineColor = ContextCompat.getColor(context, deadlineColorRes)
            views.setTextViewText(R.id.widget_item_deadline, item.deadlineText)
            views.setTextColor(R.id.widget_item_deadline, deadlineColor)
            views.setInt(R.id.widget_item_deadline_icon, "setColorFilter", deadlineColor)
            views.setViewVisibility(R.id.widget_item_deadline_group, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.widget_item_deadline_group, View.GONE)
        }

        // 右侧任务内容：打开 App 并定位到该任务
        val openFillIn = Intent().apply {
            putExtra(WidgetActionActivity.EXTRA_ITEM_ACTION, WidgetActionActivity.ITEM_ACTION_OPEN_TASK)
            putExtra(WidgetActionActivity.EXTRA_TASK_ID, item.taskId)
        }
        views.setOnClickFillInIntent(R.id.widget_item_body, openFillIn)

        // 左侧勾选框：正常任务静默勾选完成；被阻塞任务禁止直接完成，改为打开任务查看阻塞原因
        val checkFillIn = if (item.blocked) {
            openFillIn
        } else {
            Intent().apply {
                putExtra(WidgetActionActivity.EXTRA_ITEM_ACTION, WidgetActionActivity.ITEM_ACTION_COMPLETE)
                putExtra(WidgetActionActivity.EXTRA_TASK_ID, item.taskId)
            }
        }
        views.setOnClickFillInIntent(R.id.widget_item_check_hit, checkFillIn)

        return views
    }

    override fun getLoadingView(): RemoteViews? = null

    override fun getViewTypeCount(): Int = 2

    override fun getItemId(position: Int): Long = position.toLong()

    override fun hasStableIds(): Boolean = false

    private fun reload() {
        val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(context))
        isDark = WidgetQueries.isDarkTheme(context, snapshot)
        rows = if (snapshot != null) {
            val config = WidgetStore.getConfig(context, appWidgetId)
            WidgetQueries.queryRows(context, snapshot, config)
        } else {
            emptyList()
        }
    }
}
