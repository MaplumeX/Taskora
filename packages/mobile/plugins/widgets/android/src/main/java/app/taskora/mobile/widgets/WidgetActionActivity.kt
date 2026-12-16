package app.taskora.mobile.widgets

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle

/**
 * 列表项点击透明中转 Activity（无界面、不进最近任务、关掉系统过渡动画）。
 *
 * ListView 只允许注册一个 PendingIntent 模板，而 Android 14+ 对 BroadcastReceiver
 * 拉起 Activity 有后台启动限制（BAL）。通过 PendingIntent.getActivity 落到这里：
 * - `complete`：入队完成、立即刷新桌面小组件并触发后台直达 Sync Hub，随后立即退出（不唤起主界面）；
 * - `open_task`：在前台 Activity 上下文直接拉起 MainActivity 定位并展开该任务。
 */
class WidgetActionActivity : Activity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        disableTransition()

        val action = intent?.getStringExtra(EXTRA_ITEM_ACTION)
        val taskId = intent?.getStringExtra(EXTRA_TASK_ID)
        if (!taskId.isNullOrBlank()) {
            when (action) {
                ITEM_ACTION_COMPLETE -> handleComplete(taskId)
                ITEM_ACTION_OPEN_TASK -> handleOpenTask(taskId)
            }
        }
        finish()
        disableTransition()
    }

    private fun handleComplete(taskId: String) {
        val appContext = applicationContext
        val enqueued = WidgetStore.enqueueCompletion(appContext, taskId, System.currentTimeMillis())
        if (enqueued) {
            WidgetCompletionDelivery.schedule(appContext)
            WidgetsPlugin.notifyCompletionsAvailable()
        }
        TaskoraWidgetProvider.updateAllProviders(appContext)
    }

    private fun handleOpenTask(taskId: String) {
        val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
        launch.addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP,
        )
        launch.putExtra(WidgetsPlugin.EXTRA_LAUNCH_KIND, WidgetsPlugin.LAUNCH_KIND_REVEAL)
        launch.putExtra(WidgetsPlugin.EXTRA_LAUNCH_TARGET, taskId)
        startActivity(launch)
    }

    private fun disableTransition() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }

    companion object {
        const val ACTION_ITEM_CLICK = "app.taskora.mobile.widgets.ACTION_ITEM_CLICK"
        const val EXTRA_ITEM_ACTION = "itemAction"
        const val EXTRA_TASK_ID = "taskId"
        const val ITEM_ACTION_COMPLETE = "complete"
        const val ITEM_ACTION_OPEN_TASK = "open_task"
    }
}
