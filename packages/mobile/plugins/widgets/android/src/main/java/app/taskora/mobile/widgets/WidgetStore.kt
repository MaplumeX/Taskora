package app.taskora.mobile.widgets

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** 单个小组件实例的显示来源配置。 */
data class WidgetConfig(
    /** today | inbox | upcoming | project | area | tag */
    val kind: String,
    /** project / area / tag 的实体 id；Bucket 视图为 null。 */
    val sourceId: String? = null,
    /** 实体被删除或尚未拉取快照时的回退标题。 */
    val fallbackTitle: String? = null,
) {
    fun toJson(): String =
        JSONObject().apply {
            put("kind", kind)
            if (sourceId != null) put("sourceId", sourceId)
            if (fallbackTitle != null) put("fallbackTitle", fallbackTitle)
        }.toString()

    companion object {
        val DEFAULT = WidgetConfig(kind = "today")

        fun fromJson(raw: String?): WidgetConfig {
            if (raw.isNullOrBlank()) return DEFAULT
            return try {
                val obj = JSONObject(raw)
                val kind = obj.optNonEmptyString("kind", "today")
                val sourceId = obj.optStringOrNull("sourceId")
                val fallbackTitle = obj.optStringOrNull("fallbackTitle")
                WidgetConfig(kind = kind, sourceId = sourceId, fallbackTitle = fallbackTitle)
            } catch (_: Exception) {
                DEFAULT
            }
        }
    }
}

/** 桌面上勾选完成的待落库队列条目。 */
data class PendingCompletion(
    val taskId: String,
    val tappedAt: Long,
    val delivered: Boolean = false,
)

/**
 * 桌面小组件的持久化存储（独立 SharedPreferences `taskora-widgets`）。
 *
 * 存四类数据：
 * 1. JS 推送的快照（任务 / 项目 / 区域 / 标签 / 偏好 / 本地化文案）；
 * 2. 每个 appWidgetId 的来源配置；
 * 3. 待送达 / 待 JS 落库的勾选完成队列（含 recentlyCompleted 防闪烁集合）；
 * 4. App 未运行时由快速添加提交的乐观任务条目（下次快照覆盖后清理）。
 */
internal object WidgetStore {
    private const val PREFS = "taskora-widgets"
    private const val KEY_SNAPSHOT = "snapshot"
    private const val KEY_CONFIG_PREFIX = "config_"
    private const val KEY_CALENDAR_MONTH_PREFIX = "cal_month_"
    private const val KEY_PENDING_COMPLETIONS = "pendingCompletions"
    private const val KEY_RECENTLY_COMPLETED = "recentlyCompleted"
    private const val KEY_OPTIMISTIC_QUICK_ADDS = "optimisticQuickAdds"

    /** 防止最近完成集合在极少数异常下无限增长。 */
    private const val RECENT_COMPLETED_TTL_MS = 10 * 60 * 1000L

    private val lock = Any()

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // ---------------- 快照 ----------------

    fun getSnapshotRaw(context: Context): String? =
        prefs(context).getString(KEY_SNAPSHOT, null)

    /**
     * 写入 JS 推送的新快照，同时清理已被新快照吸收的乐观任务与最近完成标记。
     * 返回内容是否发生变化（未变时仍可由调用方决定是否跳过重绘）。
     */
    fun saveSnapshot(context: Context, raw: String): Boolean {
        synchronized(lock) {
            val p = prefs(context)
            val prev = p.getString(KEY_SNAPSHOT, null)
            val taskIdsInSnapshot = extractTaskIds(raw)
            val now = System.currentTimeMillis()

            // 已从新快照消失的任务不再需要防闪烁遮蔽；超时的也清理。
            val recent = readRecentlyCompleted(p)
            val prunedRecent = recent.filter { (id, ts) ->
                id in taskIdsInSnapshot && now - ts < RECENT_COMPLETED_TTL_MS
            }

            // 只要快照由 JS 推送（JS 已消费或正在同步），已出现在快照里的乐观项清除。
            val optimistic = readOptimisticQuickAdds(p)
            val remainingOptimistic = JSONArray()
            for (i in 0 until optimistic.length()) {
                val item = optimistic.optJSONObject(i) ?: continue
                val id = item.optStringOrNull("id") ?: continue
                val addedAt = item.optLong("_addedAt", 0L)
                if (id !in taskIdsInSnapshot && now - addedAt < RECENT_COMPLETED_TTL_MS) {
                    remainingOptimistic.put(item)
                }
            }

            val changed = prev != raw ||
                prunedRecent.size != recent.size ||
                remainingOptimistic.length() != optimistic.length()

            val editor = p.edit().putString(KEY_SNAPSHOT, raw)
            if (prunedRecent.isEmpty()) {
                editor.remove(KEY_RECENTLY_COMPLETED)
            } else {
                editor.putString(KEY_RECENTLY_COMPLETED, encodeRecentlyCompleted(prunedRecent))
            }
            if (remainingOptimistic.length() == 0) {
                editor.remove(KEY_OPTIMISTIC_QUICK_ADDS)
            } else {
                editor.putString(KEY_OPTIMISTIC_QUICK_ADDS, remainingOptimistic.toString())
            }
            editor.commit()
            return changed
        }
    }

    /** 登出时清空快照、临时队列与日历翻月状态（保留列表小组件的来源配置，重新登录后自然恢复）。 */
    fun clearSnapshot(context: Context) {
        synchronized(lock) {
            val p = prefs(context)
            val editor = p.edit()
                .remove(KEY_SNAPSHOT)
                .remove(KEY_PENDING_COMPLETIONS)
                .remove(KEY_RECENTLY_COMPLETED)
                .remove(KEY_OPTIMISTIC_QUICK_ADDS)
            for (key in p.all.keys) {
                if (key.startsWith(KEY_CALENDAR_MONTH_PREFIX)) {
                    editor.remove(key)
                }
            }
            editor.commit()
        }
    }

    // ---------------- 小组件实例配置 ----------------

    fun getConfig(context: Context, appWidgetId: Int): WidgetConfig =
        WidgetConfig.fromJson(prefs(context).getString(KEY_CONFIG_PREFIX + appWidgetId, null))

    fun saveConfig(context: Context, appWidgetId: Int, config: WidgetConfig) {
        prefs(context).edit().putString(KEY_CONFIG_PREFIX + appWidgetId, config.toJson()).commit()
    }

    fun deleteConfig(context: Context, appWidgetId: Int) {
        prefs(context).edit().remove(KEY_CONFIG_PREFIX + appWidgetId).apply()
    }

    // ---------------- 日历小组件当前浏览月份 ----------------

    /** 返回日历小组件手动翻到的月份（YYYY-MM）；null 表示自动跟随账号时区的当前月。 */
    fun getCalendarMonth(context: Context, appWidgetId: Int): String? =
        prefs(context).getString(KEY_CALENDAR_MONTH_PREFIX + appWidgetId, null)

    fun saveCalendarMonth(context: Context, appWidgetId: Int, yearMonth: String?) {
        val editor = prefs(context).edit()
        if (yearMonth.isNullOrBlank()) {
            editor.remove(KEY_CALENDAR_MONTH_PREFIX + appWidgetId)
        } else {
            editor.putString(KEY_CALENDAR_MONTH_PREFIX + appWidgetId, yearMonth)
        }
        editor.commit()
    }

    fun deleteCalendarMonth(context: Context, appWidgetId: Int) {
        prefs(context).edit().remove(KEY_CALENDAR_MONTH_PREFIX + appWidgetId).apply()
    }

    // ---------------- 勾选完成队列 ----------------

    /**
     * 入队一条小组件勾选完成；同 taskId 不重复入队。
     * 返回 true 表示新入队，false 表示已在队列中。
     */
    fun enqueueCompletion(context: Context, taskId: String, tappedAt: Long): Boolean {
        if (taskId.isBlank()) return false
        synchronized(lock) {
            val p = prefs(context)
            val list = readPendingCompletions(p).toMutableList()
            if (list.any { it.taskId == taskId }) return false
            list.add(PendingCompletion(taskId = taskId, tappedAt = tappedAt, delivered = false))
            val recent = readRecentlyCompleted(p).toMutableMap()
            recent[taskId] = tappedAt
            p.edit()
                .putString(KEY_PENDING_COMPLETIONS, encodePendingCompletions(list))
                .putString(KEY_RECENTLY_COMPLETED, encodeRecentlyCompleted(recent))
                .commit()
            return true
        }
    }

    fun undeliveredCompletions(context: Context): List<PendingCompletion> =
        synchronized(lock) {
            readPendingCompletions(prefs(context)).filter { !it.delivered }
        }

    fun markCompletionDelivered(context: Context, taskId: String) {
        synchronized(lock) {
            val p = prefs(context)
            val list = readPendingCompletions(p)
            if (list.none { it.taskId == taskId && !it.delivered }) return
            val updated = list.map {
                if (it.taskId == taskId) it.copy(delivered = true) else it
            }
            p.edit().putString(KEY_PENDING_COMPLETIONS, encodePendingCompletions(updated)).commit()
        }
    }

    /**
     * JS 取走全部待落库的勾选完成（取出即清空队列）。
     * 已送达 hub 的不再交给 JS（由副本 pull 收敛，避免旧数据覆盖别处改动）；
     * 但其 taskId 仍留在 recentlyCompleted 中，防止 pull 完成前在桌面闪回。
     */
    fun drainPendingCompletions(context: Context): List<PendingCompletion> {
        synchronized(lock) {
            val p = prefs(context)
            val list = readPendingCompletions(p)
            if (list.isNotEmpty()) {
                p.edit().remove(KEY_PENDING_COMPLETIONS).commit()
            }
            return list.filter { !it.delivered }
        }
    }

    /** 渲染小组件时应立即隐藏的 taskId 集合（含队列中与刚完成待 pull 的任务）。 */
    fun hiddenCompletedTaskIds(context: Context): Set<String> {
        synchronized(lock) {
            val p = prefs(context)
            val now = System.currentTimeMillis()
            val ids = mutableSetOf<String>()
            for (item in readPendingCompletions(p)) ids.add(item.taskId)
            for ((id, ts) in readRecentlyCompleted(p)) {
                if (now - ts < RECENT_COMPLETED_TTL_MS) ids.add(id)
            }
            return ids
        }
    }

    // ---------------- 快速添加乐观条目 ----------------

    fun recordOptimisticQuickAdd(context: Context, draftJson: String) {
        val draft = try {
            JSONObject(draftJson)
        } catch (_: Exception) {
            return
        }
        val title = draft.optStringOrNull("title")?.trim().orEmpty()
        val id = draft.optStringOrNull("id").orEmpty()
        if (title.isEmpty() || id.isEmpty()) return

        synchronized(lock) {
            val p = prefs(context)
            val list = readOptimisticQuickAdds(p)
            // 同 id 去重
            for (i in 0 until list.length()) {
                if (list.optJSONObject(i)?.optStringOrNull("id") == id) return
            }
            draft.put("_addedAt", System.currentTimeMillis())
            list.put(draft)
            p.edit().putString(KEY_OPTIMISTIC_QUICK_ADDS, list.toString()).commit()
        }
    }

    fun getOptimisticQuickAdds(context: Context): List<JSONObject> {
        synchronized(lock) {
            val arr = readOptimisticQuickAdds(prefs(context))
            val result = mutableListOf<JSONObject>()
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { result.add(it) }
            }
            return result
        }
    }

    // ---------------- 序列化辅助 ----------------

    private fun extractTaskIds(snapshotRaw: String): Set<String> {
        val ids = mutableSetOf<String>()
        try {
            val arr = JSONObject(snapshotRaw).optJSONArray("tasks") ?: return ids
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.optStringOrNull("id")?.let { ids.add(it) }
            }
        } catch (_: Exception) {
            // 忽略解析异常
        }
        return ids
    }

    private fun readPendingCompletions(p: SharedPreferences): List<PendingCompletion> {
        val raw = p.getString(KEY_PENDING_COMPLETIONS, null) ?: return emptyList()
        val result = mutableListOf<PendingCompletion>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val obj = arr.optJSONObject(i) ?: continue
                val taskId = obj.optStringOrNull("taskId") ?: continue
                result.add(
                    PendingCompletion(
                        taskId = taskId,
                        tappedAt = obj.optLong("tappedAt", 0L),
                        delivered = obj.optBoolean("delivered", false),
                    ),
                )
            }
        } catch (_: Exception) {
            return emptyList()
        }
        return result
    }

    private fun encodePendingCompletions(list: List<PendingCompletion>): String {
        val arr = JSONArray()
        for (item in list) {
            arr.put(
                JSONObject()
                    .put("taskId", item.taskId)
                    .put("tappedAt", item.tappedAt)
                    .put("delivered", item.delivered),
            )
        }
        return arr.toString()
    }

    private fun readRecentlyCompleted(p: SharedPreferences): Map<String, Long> {
        val raw = p.getString(KEY_RECENTLY_COMPLETED, null) ?: return emptyMap()
        val result = mutableMapOf<String, Long>()
        try {
            val obj = JSONObject(raw)
            val keys = obj.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                result[key] = obj.optLong(key, 0L)
            }
        } catch (_: Exception) {
            return emptyMap()
        }
        return result
    }

    private fun encodeRecentlyCompleted(map: Map<String, Long>): String {
        val obj = JSONObject()
        for ((k, v) in map) obj.put(k, v)
        return obj.toString()
    }

    private fun readOptimisticQuickAdds(p: SharedPreferences): JSONArray {
        val raw = p.getString(KEY_OPTIMISTIC_QUICK_ADDS, null) ?: return JSONArray()
        return try {
            JSONArray(raw)
        } catch (_: Exception) {
            JSONArray()
        }
    }
}
