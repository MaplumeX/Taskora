package app.taskora.mobile.widgets

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.ContextCompat

/**
 * Taskora 安卓桌面列表小组件（AppWidgetProvider）。
 *
 * 每个实例独立绑定一个来源配置（Today / Inbox / Upcoming / Project / Area / Tag），
 * 从 WidgetStore 读取统一快照并按账号时区实时过滤。支持亮/暗/跟随系统主题、自由
 * 缩放尺寸、列表滚动、直接勾选完成、点击定位到任务与带上下文的快速添加。
 */
class TaskoraWidgetProvider : AppWidgetProvider() {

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

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        val appContext = context.applicationContext
        for (appWidgetId in appWidgetIds) {
            WidgetStore.deleteConfig(appContext, appWidgetId)
        }
        if (!hasAnyWidgets(appContext)) {
            WidgetMidnightAlarm.cancel(appContext)
        }
    }

    override fun onDisabled(context: Context) {
        val appContext = context.applicationContext
        if (!hasAnyWidgets(appContext)) {
            WidgetMidnightAlarm.cancel(appContext)
        }
    }

    companion object {
        private const val QUICK_ADD_ACTIVITY_CLASS = "app.taskora.mobile.statusbar.QuickAddActivity"
        private const val EXTRA_INITIAL_DRAFT = "initialDraft"
        private const val REQ_HEADER_BASE = 623000
        private const val REQ_ADD_BASE = 624000
        private const val REQ_TEMPLATE_BASE = 625000

        fun hasWidgets(context: Context): Boolean {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(ComponentName(context, TaskoraWidgetProvider::class.java))
            return ids.isNotEmpty()
        }

        fun hasAnyWidgets(context: Context): Boolean =
            hasWidgets(context) || TaskoraCalendarWidgetProvider.hasWidgets(context)

        fun updateAllProviders(context: Context) {
            updateAll(context)
            TaskoraCalendarWidgetProvider.updateAll(context)
        }

        fun updateAll(context: Context) {
            val appContext = context.applicationContext
            val manager = AppWidgetManager.getInstance(appContext)
            val ids = manager.getAppWidgetIds(ComponentName(appContext, TaskoraWidgetProvider::class.java))
            if (ids.isEmpty()) return
            for (id in ids) {
                updateWidget(appContext, manager, id)
            }
        }

        fun updateWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int,
        ) {
            val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(context))
            val config = WidgetStore.getConfig(context, appWidgetId)
            val isDark = WidgetQueries.isDarkTheme(context, snapshot)
            val rows = if (snapshot != null) {
                WidgetQueries.queryRows(context, snapshot, config)
            } else {
                emptyList()
            }
            val header = WidgetQueries.buildHeader(
                context = context,
                snapshot = snapshot,
                config = config,
                isDark = isDark,
                taskCount = rows.size,
            )

            val layoutRes = if (isDark) R.layout.widget_list_dark else R.layout.widget_list_light
            val views = RemoteViews(context.packageName, layoutRes)

            val primaryColor = ContextCompat.getColor(
                context,
                if (isDark) R.color.widget_primary_dark else R.color.widget_primary_light,
            )

            views.setImageViewResource(R.id.widget_header_icon, header.iconRes)
            views.setInt(R.id.widget_header_icon, "setColorFilter", header.iconColor)
            views.setTextViewText(R.id.widget_header_title, header.title)
            if (header.count > 0) {
                views.setTextViewText(R.id.widget_header_count, header.count.toString())
                views.setViewVisibility(R.id.widget_header_count, View.VISIBLE)
            } else {
                views.setTextViewText(R.id.widget_header_count, "")
                views.setViewVisibility(R.id.widget_header_count, View.GONE)
            }

            views.setInt(R.id.widget_btn_add, "setColorFilter", primaryColor)
            views.setTextViewText(R.id.widget_empty_text, header.emptyText)

            // 点击头部打开对应 Bucket / Project / Area / Tag
            launchMainPendingIntent(
                context = context,
                requestCode = REQ_HEADER_BASE + appWidgetId,
                kind = WidgetsPlugin.LAUNCH_KIND_NAVIGATE,
                target = header.route,
            )?.let {
                views.setOnClickPendingIntent(R.id.widget_header_open, it)
            }

            // 点击「+」带当前列表上下文拉起快速添加浮层（未登录时打开主应用登录）
            val addIntent = if (snapshot != null) {
                quickAddPendingIntent(context, appWidgetId, header.initialDraftJson)
            } else {
                launchMainPendingIntent(
                    context = context,
                    requestCode = REQ_ADD_BASE + appWidgetId,
                    kind = WidgetsPlugin.LAUNCH_KIND_NAVIGATE,
                    target = "/today",
                )
            }
            addIntent?.let { views.setOnClickPendingIntent(R.id.widget_btn_add, it) }

            // 绑定可滚动任务列表；URI 携带 widgetId 与主题标记避免复用旧主题工厂
            val serviceIntent = Intent(context, TaskoraWidgetService::class.java).apply {
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
                data = Uri.parse("taskora-widget://list/$appWidgetId?dark=$isDark")
            }
            @Suppress("DEPRECATION")
            views.setRemoteAdapter(R.id.widget_task_list, serviceIntent)
            views.setEmptyView(R.id.widget_task_list, R.id.widget_empty_text)

            // 列表项模板 PendingIntent：指向透明中转 Activity（API 31+ 必须 FLAG_MUTABLE + 显式 Intent）
            val templateIntent = Intent(context, WidgetActionActivity::class.java).apply {
                action = WidgetActionActivity.ACTION_ITEM_CLICK
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
            }
            val templateFlags = PendingIntent.FLAG_UPDATE_CURRENT or
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            val templatePending = PendingIntent.getActivity(
                context,
                REQ_TEMPLATE_BASE + appWidgetId,
                templateIntent,
                templateFlags,
            )
            views.setPendingIntentTemplate(R.id.widget_task_list, templatePending)

            appWidgetManager.updateAppWidget(appWidgetId, views)
            @Suppress("DEPRECATION")
            appWidgetManager.notifyAppWidgetViewDataChanged(appWidgetId, R.id.widget_task_list)
        }

        private fun launchMainPendingIntent(
            context: Context,
            requestCode: Int,
            kind: String,
            target: String,
        ): PendingIntent? {
            val intent = context.packageManager
                .getLaunchIntentForPackage(context.packageName)
                ?.apply {
                    addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK or
                            Intent.FLAG_ACTIVITY_SINGLE_TOP or
                            Intent.FLAG_ACTIVITY_CLEAR_TOP,
                    )
                    putExtra(WidgetsPlugin.EXTRA_LAUNCH_KIND, kind)
                    putExtra(WidgetsPlugin.EXTRA_LAUNCH_TARGET, target)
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
                REQ_ADD_BASE + appWidgetId,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }
    }
}
