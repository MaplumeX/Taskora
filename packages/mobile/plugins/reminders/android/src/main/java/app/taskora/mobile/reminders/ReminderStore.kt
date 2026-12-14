package app.taskora.mobile.reminders

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** 持久化计划中的一条提醒；id 由原生分配，同 key 跨 sync 复用。 */
data class StoredReminder(
    val key: String,
    val id: Int,
    val fireAt: Long,
    val title: String,
    val body: String,
    /** 所属任务；早期版本的记录没有该字段（空串 = 不挂操作按钮）。 */
    val taskId: String = "",
    /** 触发日 + 1 的同一时刻（「明天」临时闹钟）；0 = 未知。 */
    val snoozeTomorrowAt: Long = 0,
)

/** 通知按钮文案（JS 按当前语言提供）。 */
data class ActionLabels(
    val complete: String,
    val snooze: String,
    val snooze15: String,
    val snooze60: String,
    val snoozeTomorrow: String,
    val snoozeMore: String,
)

/**
 * 排队等 JS 应用的一次通知操作（reminder-actions spec）。
 *
 * App 不在时由送达任务直接交给 hub（android-out-of-app-writes，见
 * ReminderActionDelivery）；送达后仍留在队列里等 JS 取走、在副本上再应用
 * 一次——规则是确定性的，两边写出同一结果，而队列中的 key 在 JS 应用前
 * 继续保护 Snooze 的临时闹钟不被 sync 注销。
 */
data class PendingAction(
    val key: String,
    val taskId: String,
    val action: String,
    val firedFireAt: Long,
    val tappedAt: Long,
    /** 已送达 hub：送达任务不再重发。 */
    val delivered: Boolean = false,
)

/**
 * 当前原生计划的来源状态（local-first-v3 issue 09）：原生计划有两个写入方
 * ——App 内的 JS（按副本计算）与后台同步（取回 hub 计算的计划），据此
 * 判断谁的更新。
 */
data class PlanSource(
    /** JS 每次交付计划 +1：后台取回期间 JS 交付过，取回的计划作废。 */
    val generation: Long,
    /** JS 最近一次交付时副本还有未推送的本地写：hub 计划不含它们，后台不覆盖。 */
    val pendingLocal: Boolean,
    /** 当前计划来自后台同步时，hub 计算它时的变更日志位置；0 = 来自 JS。 */
    val backgroundCursor: Long,
)

/**
 * 提醒计划的持久化（SharedPreferences + JSON）。
 *
 * 这是原生侧的单一事实来源：JS 进程的内存会随进程消失，系统闹钟却会
 * 持续存在，两者只能靠这份持久化计划对账（ADR 2026-09-27-android-native-reminder-delivery）。所有写入走
 * commit()（同步落盘）：接收器返回后进程随时可能被回收。调用方负责加锁
 * （见 ReminderAlarms.lock）。
 */
internal object ReminderStore {
    private const val PREFS = "taskora-reminders"
    private const val KEY_PLAN = "plan"
    private const val KEY_NEXT_ID = "nextId"
    private const val KEY_CHANNEL_NAME = "channelName"
    private const val KEY_LABELS = "labels"
    private const val KEY_ACTIONS = "pendingActions"
    private const val KEY_GENERATION = "generation"
    private const val KEY_PENDING_LOCAL = "pendingLocal"
    private const val KEY_BACKGROUND_CURSOR = "backgroundCursor"

    /** 通知 id 起点：远离状态栏常驻通知的固定 id（620001）。 */
    private const val FIRST_ID = 1_000_000

    private fun prefs(context: Context): SharedPreferences =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun load(context: Context): LinkedHashMap<String, StoredReminder> {
        val plan = LinkedHashMap<String, StoredReminder>()
        val raw = prefs(context).getString(KEY_PLAN, null) ?: return plan
        try {
            val array = JSONArray(raw)
            for (i in 0 until array.length()) {
                val o = array.getJSONObject(i)
                val reminder = StoredReminder(
                    key = o.getString("key"),
                    id = o.getInt("id"),
                    fireAt = o.getLong("fireAt"),
                    title = o.getString("title"),
                    body = o.getString("body"),
                    taskId = o.optString("taskId", ""),
                    snoozeTomorrowAt = o.optLong("snoozeTomorrowAt", 0),
                )
                plan[reminder.key] = reminder
            }
        } catch (_: Exception) {
            // 损坏的计划整体丢弃：下一次 JS sync 会重建。
            plan.clear()
        }
        return plan
    }

    fun save(context: Context, plan: Map<String, StoredReminder>) {
        val array = JSONArray()
        for (reminder in plan.values) {
            array.put(
                JSONObject()
                    .put("key", reminder.key)
                    .put("id", reminder.id)
                    .put("fireAt", reminder.fireAt)
                    .put("title", reminder.title)
                    .put("body", reminder.body)
                    .put("taskId", reminder.taskId)
                    .put("snoozeTomorrowAt", reminder.snoozeTomorrowAt),
            )
        }
        prefs(context).edit().putString(KEY_PLAN, array.toString()).commit()
    }

    fun allocateId(context: Context): Int {
        val prefs = prefs(context)
        val id = prefs.getInt(KEY_NEXT_ID, FIRST_ID)
        // 溢出回绕到起点：届时早期 id 早已随提醒触发而退役。
        val next = if (id >= Int.MAX_VALUE - 1) FIRST_ID else id + 1
        prefs.edit().putInt(KEY_NEXT_ID, next).commit()
        return id
    }

    fun channelName(context: Context): String? = prefs(context).getString(KEY_CHANNEL_NAME, null)

    fun setChannelName(context: Context, name: String) {
        prefs(context).edit().putString(KEY_CHANNEL_NAME, name).commit()
    }

    fun labels(context: Context): ActionLabels? {
        val raw = prefs(context).getString(KEY_LABELS, null) ?: return null
        return try {
            val o = JSONObject(raw)
            ActionLabels(
                complete = o.getString("complete"),
                snooze = o.getString("snooze"),
                snooze15 = o.getString("snooze15"),
                snooze60 = o.getString("snooze60"),
                snoozeTomorrow = o.getString("snoozeTomorrow"),
                snoozeMore = o.getString("snoozeMore"),
            )
        } catch (_: Exception) {
            null
        }
    }

    fun setLabels(context: Context, labels: ActionLabels) {
        val o = JSONObject()
            .put("complete", labels.complete)
            .put("snooze", labels.snooze)
            .put("snooze15", labels.snooze15)
            .put("snooze60", labels.snooze60)
            .put("snoozeTomorrow", labels.snoozeTomorrow)
            .put("snoozeMore", labels.snoozeMore)
        prefs(context).edit().putString(KEY_LABELS, o.toString()).commit()
    }

    fun pendingActions(context: Context): MutableList<PendingAction> {
        val actions = mutableListOf<PendingAction>()
        val raw = prefs(context).getString(KEY_ACTIONS, null) ?: return actions
        try {
            val array = JSONArray(raw)
            for (i in 0 until array.length()) {
                val o = array.getJSONObject(i)
                actions.add(
                    PendingAction(
                        key = o.getString("key"),
                        taskId = o.getString("taskId"),
                        action = o.getString("action"),
                        firedFireAt = o.getLong("firedFireAt"),
                        tappedAt = o.getLong("tappedAt"),
                        delivered = o.optBoolean("delivered", false),
                    ),
                )
            }
        } catch (_: Exception) {
            actions.clear()
        }
        return actions
    }

    fun savePendingActions(context: Context, actions: List<PendingAction>) {
        val array = JSONArray()
        for (action in actions) {
            array.put(
                JSONObject()
                    .put("key", action.key)
                    .put("taskId", action.taskId)
                    .put("action", action.action)
                    .put("firedFireAt", action.firedFireAt)
                    .put("tappedAt", action.tappedAt)
                    .put("delivered", action.delivered),
            )
        }
        prefs(context).edit().putString(KEY_ACTIONS, array.toString()).commit()
    }

    fun planSource(context: Context): PlanSource {
        val prefs = prefs(context)
        return PlanSource(
            generation = prefs.getLong(KEY_GENERATION, 0),
            pendingLocal = prefs.getBoolean(KEY_PENDING_LOCAL, false),
            backgroundCursor = prefs.getLong(KEY_BACKGROUND_CURSOR, 0),
        )
    }

    fun savePlanSource(context: Context, source: PlanSource) {
        prefs(context).edit()
            .putLong(KEY_GENERATION, source.generation)
            .putBoolean(KEY_PENDING_LOCAL, source.pendingLocal)
            .putLong(KEY_BACKGROUND_CURSOR, source.backgroundCursor)
            .commit()
    }
}
