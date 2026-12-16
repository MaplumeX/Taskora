package app.taskora.mobile.widgets

import android.app.Activity
import android.content.Intent
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class SyncSnapshotArgs {
    lateinit var data: String
}

/**
 * 桌面小组件 Tauri 插件桥：
 * - syncSnapshot / clearSnapshot：同步与清空快照、刷新桌面小组件与跨天闹钟；
 * - takePendingCompletions：取走桌面勾选完成队列（仅未送达 Sync Hub 的条目）；
 * - takeLaunchAction：取走冷启动点击小组件带来的导航/定位意图；
 * - 事件 `completions-available` / `launch-action`：App 存活时实时推送给 JS。
 */
@TauriPlugin
class WidgetsPlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        const val EXTRA_LAUNCH_KIND = "app.taskora.mobile.widgets.LAUNCH_KIND"
        const val EXTRA_LAUNCH_TARGET = "app.taskora.mobile.widgets.LAUNCH_TARGET"
        const val LAUNCH_KIND_NAVIGATE = "navigate"
        const val LAUNCH_KIND_REVEAL = "reveal"

        @Volatile
        private var instance: WidgetsPlugin? = null
        @Volatile
        private var activityRef: Activity? = null

        fun notifyCompletionsAvailable() {
            val act = activityRef ?: return
            act.runOnUiThread {
                instance?.trigger("completions-available", JSObject())
            }
        }
    }

    @Volatile
    private var launchKind: String? = null
    @Volatile
    private var launchTarget: String? = null

    override fun load(webView: android.webkit.WebView) {
        super.load(webView)
        instance = this
        activityRef = activity
        captureLaunchAction(activity.intent)
    }

    override fun onDestroy() {
        if (instance === this) {
            instance = null
            activityRef = null
        }
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val captured = captureLaunchAction(intent) ?: return
        val payload = JSObject()
        payload.put("kind", captured.first)
        payload.put("target", captured.second)
        trigger("launch-action", payload)
    }

    private fun captureLaunchAction(intent: Intent?): Pair<String, String>? {
        val kind = intent?.getStringExtra(EXTRA_LAUNCH_KIND) ?: return null
        val target = intent.getStringExtra(EXTRA_LAUNCH_TARGET) ?: return null
        intent.removeExtra(EXTRA_LAUNCH_KIND)
        intent.removeExtra(EXTRA_LAUNCH_TARGET)
        if (kind.isBlank() || target.isBlank()) return null
        launchKind = kind
        launchTarget = target
        return kind to target
    }

    @Command
    fun syncSnapshot(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SyncSnapshotArgs::class.java)
            val appContext = activity.applicationContext
            val changed = WidgetStore.saveSnapshot(appContext, args.data)
            val snapshot = WidgetQueries.parseSnapshot(args.data)
            if (snapshot != null) {
                WidgetMidnightAlarm.schedule(appContext, snapshot.timeZone)
            }
            if (changed) {
                TaskoraWidgetProvider.updateAllProviders(appContext)
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("failed to sync widget snapshot: ${e.message}")
        }
    }

    @Command
    fun clearSnapshot(invoke: Invoke) {
        try {
            val appContext = activity.applicationContext
            WidgetStore.clearSnapshot(appContext)
            WidgetMidnightAlarm.cancel(appContext)
            TaskoraWidgetProvider.updateAllProviders(appContext)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("failed to clear widget snapshot: ${e.message}")
        }
    }

    @Command
    fun takePendingCompletions(invoke: Invoke) {
        try {
            val items = WidgetStore.drainPendingCompletions(activity.applicationContext)
            val array = JSONArray()
            for (item in items) {
                array.put(
                    JSONObject()
                        .put("taskId", item.taskId)
                        .put("tappedAt", item.tappedAt),
                )
            }
            val result = JSObject()
            result.put("items", array)
            invoke.resolve(result)
        } catch (e: Exception) {
            invoke.reject("failed to take pending widget completions: ${e.message}")
        }
    }

    @Command
    fun takeLaunchAction(invoke: Invoke) {
        val kind = launchKind
        val target = launchTarget
        launchKind = null
        launchTarget = null
        val result = JSObject()
        result.put("kind", kind)
        result.put("target", target)
        invoke.resolve(result)
    }
}
