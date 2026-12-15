package app.taskora.mobile.widgets

import android.content.Context
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * 小组件勾选完成直达 Sync Hub（与 ReminderActionDelivery / QuickAddDelivery 同模式）。
 *
 * 用户在桌面勾选完成后，先入本地队列并立即刷新小组件；同时调度一个联网后的
 * 一次性任务，用 reminders 插件保存的设备后台凭据 POST `/widgets/complete`。
 * 送达后仅打已送达标记，不出队，等 JS 消费队列时统一清理；若凭据缺失、被拒或
 * 旧版 Sync Hub 返回 404，停止重试并留给 JS 下次打开 App 时落库。
 */
internal object WidgetCompletionDelivery {
    private const val TAG = "TaskoraWidgets"
    private const val WORK_NAME = "taskora-widget-complete-delivery"
    private const val TIMEOUT_MS = 15_000

    /** reminders 插件 ReminderBackground 的存储（名称与键须与之一致）。 */
    private const val BACKGROUND_PREFS = "taskora-reminders-background"
    private const val KEY_PLAN_URL = "planUrl"
    private const val KEY_TOKEN = "token"
    private const val PLAN_PATH = "/reminders/plan"

    private data class Credential(val apiBase: String, val token: String)

    private fun credential(context: Context): Credential? {
        val prefs = context.getSharedPreferences(BACKGROUND_PREFS, Context.MODE_PRIVATE)
        val planUrl = prefs.getString(KEY_PLAN_URL, null) ?: return null
        val token = prefs.getString(KEY_TOKEN, null) ?: return null
        return Credential(planUrl.removeSuffix(PLAN_PATH), token)
    }

    fun schedule(context: Context) {
        if (credential(context) == null) return
        val request = OneTimeWorkRequest.Builder(WidgetCompletionWorker::class.java)
            .setConstraints(
                Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(),
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context)
            .enqueueUniqueWork(WORK_NAME, ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    fun run(context: Context): Boolean {
        val credential = credential(context) ?: return false
        for (item in WidgetStore.undeliveredCompletions(context)) {
            val code = post(credential, item)
            when {
                code in 200..299 -> WidgetStore.markCompletionDelivered(context, item.taskId)
                code >= 500 -> return true
                else -> {
                    Log.w(TAG, "widget completion rejected by hub ($code), left for the app")
                    return false
                }
            }
        }
        return false
    }

    private fun post(credential: Credential, item: PendingCompletion): Int {
        val body = JSONObject()
            .put("taskId", item.taskId)
            .put("tappedAt", item.tappedAt)
            .toString()
        val connection = (URL("${credential.apiBase}/widgets/complete").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("Authorization", "Bearer ${credential.token}")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Accept", "application/json")
        }
        try {
            connection.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            return connection.responseCode
        } finally {
            connection.disconnect()
        }
    }
}

class WidgetCompletionWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result =
        try {
            if (WidgetCompletionDelivery.run(applicationContext)) Result.retry() else Result.success()
        } catch (_: IOException) {
            Result.retry()
        } catch (e: Exception) {
            Log.w("TaskoraWidgets", "widget completion delivery failed", e)
            Result.success()
        }
}
