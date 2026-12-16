package app.taskora.mobile.widgets

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * 账号时区跨天定时刷新：每天 00:00:05 刷新所有已放置的桌面小组件，让 Today /
 * Upcoming / 截止日期倒计时在不开 App 时也能自动滚到新的一天。
 */
internal object WidgetMidnightAlarm {
    const val ACTION_MIDNIGHT_REFRESH = "app.taskora.mobile.widgets.ACTION_MIDNIGHT_REFRESH"
    const val ACTION_QUICK_ADD_ENQUEUED = "app.taskora.mobile.widgets.ACTION_QUICK_ADD_ENQUEUED"
    const val EXTRA_DRAFT_JSON = "draftJson"

    private const val REQUEST_CODE = 622001

    fun schedule(context: Context, timeZoneId: String) {
        if (!TaskoraWidgetProvider.hasAnyWidgets(context)) {
            cancel(context)
            return
        }
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val triggerAt = WidgetQueries.nextMidnightMs(timeZoneId)
        val pending = pendingIntent(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC, triggerAt, pending)
        } else {
            alarmManager.set(AlarmManager.RTC, triggerAt, pending)
        }
    }

    fun cancel(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        alarmManager.cancel(pendingIntent(context))
    }

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, WidgetRefreshReceiver::class.java).setAction(ACTION_MIDNIGHT_REFRESH)
        return PendingIntent.getBroadcast(
            context,
            REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}

/**
 * 接收跨天闹钟、日期/时区变更、开机恢复以及 statusbar 快速添加乐观广播。
 */
class WidgetRefreshReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val appContext = context.applicationContext
        if (intent.action == WidgetMidnightAlarm.ACTION_QUICK_ADD_ENQUEUED) {
            intent.getStringExtra(WidgetMidnightAlarm.EXTRA_DRAFT_JSON)?.let { draft ->
                WidgetStore.recordOptimisticQuickAdd(appContext, draft)
            }
            TaskoraWidgetProvider.updateAllProviders(appContext)
            return
        }

        TaskoraWidgetProvider.updateAllProviders(appContext)
        val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(appContext))
        if (snapshot != null) {
            WidgetMidnightAlarm.schedule(appContext, snapshot.timeZone)
        }
    }
}
