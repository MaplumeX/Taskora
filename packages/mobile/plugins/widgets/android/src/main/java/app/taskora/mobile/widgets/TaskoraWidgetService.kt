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

        views.setTextViewText(R.id.widget_item_title, item.title)

        if (!item.meta.isNullOrBlank()) {
            views.setTextViewText(R.id.widget_item_meta, item.meta)
            views.setViewVisibility(R.id.widget_item_meta, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.widget_item_meta, View.GONE)
        }

        if (!item.deadlineText.isNullOrBlank()) {
            views.setTextViewText(R.id.widget_item_deadline, item.deadlineText)
            val colorRes = when {
                item.deadlineAlert && isDark -> R.color.widget_deadline_dark
                item.deadlineAlert -> R.color.widget_deadline_light
                isDark -> R.color.widget_muted_dark
                else -> R.color.widget_muted_light
            }
            views.setTextColor(R.id.widget_item_deadline, ContextCompat.getColor(context, colorRes))
            views.setViewVisibility(R.id.widget_item_deadline, View.VISIBLE)
        } else {
            views.setViewVisibility(R.id.widget_item_deadline, View.GONE)
        }

        // 左侧勾选框：静默勾选完成
        val completeFillIn = Intent().apply {
            putExtra(WidgetActionActivity.EXTRA_ITEM_ACTION, WidgetActionActivity.ITEM_ACTION_COMPLETE)
            putExtra(WidgetActionActivity.EXTRA_TASK_ID, item.taskId)
        }
        views.setOnClickFillInIntent(R.id.widget_item_check_hit, completeFillIn)

        // 右侧任务内容：打开 App 并定位到该任务
        val openFillIn = Intent().apply {
            putExtra(WidgetActionActivity.EXTRA_ITEM_ACTION, WidgetActionActivity.ITEM_ACTION_OPEN_TASK)
            putExtra(WidgetActionActivity.EXTRA_TASK_ID, item.taskId)
        }
        views.setOnClickFillInIntent(R.id.widget_item_body, openFillIn)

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
