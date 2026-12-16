package app.taskora.mobile.widgets

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone

/**
 * Android 原生 org.json.JSONObject.optString(key) 对显式 JSON null 会返回字面量 "null"
 * 而非空串。所有可空或可能为 null 的字符串字段统一经此扩展读取，避免界面出现 "null" 或过滤失真。
 */
internal fun JSONObject.optStringOrNull(key: String): String? {
    if (isNull(key)) return null
    return optString(key, "").ifEmpty { null }
}

internal fun JSONObject.optNonEmptyString(key: String, fallback: String): String =
    optStringOrNull(key) ?: fallback

internal fun JSONArray.optStringOrNull(index: Int): String? {
    if (isNull(index)) return null
    return optString(index, "").ifEmpty { null }
}

internal data class WidgetLabels(
    val today: String = "Today",
    val inbox: String = "Inbox",
    val upcoming: String = "Upcoming",
    val empty: String = "No tasks",
    val signedOut: String = "Open Taskora to sign in",
    val missingSource: String = "List no longer exists",
    val configureTitle: String = "Choose list",
    val sectionBuckets: String = "Views",
    val sectionProjects: String = "Projects",
    val sectionAreas: String = "Areas",
    val sectionTags: String = "Tags",
    val dueToday: String = "Today",
    val dueTomorrow: String = "Tomorrow",
    val dueDaysLeft: String = "{n}d left",
    val dueOverdue: String = "{n}d overdue",
    val addTask: String = "Add task",
    val calendar: String = "Calendar",
    val calendarToday: String = "Today",
    val calendarPrevious: String = "Previous month",
    val calendarNext: String = "Next month",
)

internal data class WidgetProject(
    val id: String,
    val title: String,
    val areaId: String?,
    val later: Boolean,
)

internal data class WidgetArea(
    val id: String,
    val title: String,
)

internal data class WidgetTag(
    val id: String,
    val title: String,
    val color: String?,
    val parentId: String? = null,
)

internal data class WidgetTask(
    val id: String,
    val title: String,
    val start: String,
    val scheduledDate: String?,
    val dueDate: String?,
    val reminderTime: String?,
    val projectId: String?,
    val projectTitle: String?,
    val areaId: String?,
    val areaTitle: String?,
    val effectiveAreaId: String?,
    val inLaterProject: Boolean,
    val matchedTagIds: Set<String>,
    val subtasksTotal: Int,
    val subtasksDone: Int,
    val hasNotes: Boolean,
    val hasRepeat: Boolean,
    val hasAttachments: Boolean,
    val blocked: Boolean,
)

internal data class WidgetSettledTask(
    val id: String,
    val title: String,
    val scheduledDate: String,
    val status: String,
)

internal data class WidgetCalendarEvent(
    val id: String,
    val title: String,
    val date: String,
    val color: String,
)

internal data class WidgetRepeatPreview(
    val sourceTaskId: String,
    val title: String,
    val date: String,
)

internal enum class CalendarChipKind {
    EVENT,
    TASK_ACTIVE,
    TASK_DEADLINE_URGENT,
    TASK_COMPLETED,
    TASK_CANCELLED,
    PREVIEW,
}

internal data class WidgetCalendarChip(
    val kind: CalendarChipKind,
    val title: String,
    val colorKey: String? = null,
)

internal data class WidgetCalendarDayCell(
    val dateYmd: String,
    val dayOfMonth: Int,
    val isToday: Boolean,
    val outOfMonth: Boolean,
    val chips: List<WidgetCalendarChip>,
)

internal data class WidgetCalendarMonthModel(
    val year: Int,
    val month: Int,
    val yearMonth: String,
    val todayYmd: String,
    val isCurrentMonth: Boolean,
    val periodLabel: String,
    val weekdayLabels: List<String>,
    val cells: List<WidgetCalendarDayCell>,
)

internal data class WidgetSnapshot(
    val timeZone: String,
    val theme: String,
    val language: String,
    val weekStartsOn: Int,
    val labels: WidgetLabels,
    val projects: List<WidgetProject>,
    val areas: List<WidgetArea>,
    val tags: List<WidgetTag>,
    val tasks: List<WidgetTask>,
    val calendarSettledTasks: List<WidgetSettledTask>,
    val calendarEvents: List<WidgetCalendarEvent>,
    val repeatPreviews: List<WidgetRepeatPreview>,
)

/** 列表行渲染所需的纯展示数据（视觉结构对齐应用内 TaskItem）。 */
internal data class WidgetRowItem(
    val taskId: String,
    val title: String,
    val someday: Boolean,
    val blocked: Boolean,
    val showTodayStar: Boolean,
    val dateChipText: String?,
    val hasRepeat: Boolean,
    val hasNotes: Boolean,
    val hasSubtasks: Boolean,
    val hasAttachments: Boolean,
    val contextSubtitle: String?,
    val reminderTime: String?,
    val deadlineText: String?,
    val deadlineAlert: Boolean,
)

/** 小组件头部与整体展示模型。 */
internal data class WidgetHeaderModel(
    val title: String,
    val count: Int,
    val iconRes: Int,
    val iconColor: Int,
    val route: String,
    val initialDraftJson: String?,
    val emptyText: String,
    val sourceMissing: Boolean,
)

/**
 * 小组件快照解析、账号时区日期推算、列表过滤与格式化。
 * 全部使用 java.util.Calendar / TimeZone，无条件兼容 minSdk 24。
 */
internal object WidgetQueries {
    const val SNAPSHOT_VERSION = 1

    fun parseSnapshot(raw: String?): WidgetSnapshot? {
        if (raw.isNullOrBlank()) return null
        return try {
            val root = JSONObject(raw)
            if (root.optInt("v", 0) != SNAPSHOT_VERSION) return null
            val labelsObj = root.optJSONObject("labels")
            val labels = if (labelsObj != null) {
                WidgetLabels(
                    today = labelsObj.optNonEmptyString("today", "Today"),
                    inbox = labelsObj.optNonEmptyString("inbox", "Inbox"),
                    upcoming = labelsObj.optNonEmptyString("upcoming", "Upcoming"),
                    empty = labelsObj.optNonEmptyString("empty", "No tasks"),
                    signedOut = labelsObj.optNonEmptyString("signedOut", "Open Taskora to sign in"),
                    missingSource = labelsObj.optNonEmptyString("missingSource", "List no longer exists"),
                    configureTitle = labelsObj.optNonEmptyString("configureTitle", "Choose list"),
                    sectionBuckets = labelsObj.optNonEmptyString("sectionBuckets", "Views"),
                    sectionProjects = labelsObj.optNonEmptyString("sectionProjects", "Projects"),
                    sectionAreas = labelsObj.optNonEmptyString("sectionAreas", "Areas"),
                    sectionTags = labelsObj.optNonEmptyString("sectionTags", "Tags"),
                    dueToday = labelsObj.optNonEmptyString("dueToday", "Today"),
                    dueTomorrow = labelsObj.optNonEmptyString("dueTomorrow", "Tomorrow"),
                    dueDaysLeft = labelsObj.optNonEmptyString("dueDaysLeft", "{n}d left"),
                    dueOverdue = labelsObj.optNonEmptyString("dueOverdue", "{n}d overdue"),
                    addTask = labelsObj.optNonEmptyString("addTask", "Add task"),
                    calendar = labelsObj.optNonEmptyString("calendar", "Calendar"),
                    calendarToday = labelsObj.optNonEmptyString("calendarToday", "Today"),
                    calendarPrevious = labelsObj.optNonEmptyString("calendarPrevious", "Previous month"),
                    calendarNext = labelsObj.optNonEmptyString("calendarNext", "Next month"),
                )
            } else {
                WidgetLabels()
            }

            val projects = mutableListOf<WidgetProject>()
            val projectsArr = root.optJSONArray("projects")
            if (projectsArr != null) {
                for (i in 0 until projectsArr.length()) {
                    val p = projectsArr.optJSONObject(i) ?: continue
                    val id = p.optStringOrNull("id") ?: continue
                    projects.add(
                        WidgetProject(
                            id = id,
                            title = p.optStringOrNull("title") ?: "",
                            areaId = p.optStringOrNull("areaId"),
                            later = p.optBoolean("later", false),
                        ),
                    )
                }
            }

            val areas = mutableListOf<WidgetArea>()
            val areasArr = root.optJSONArray("areas")
            if (areasArr != null) {
                for (i in 0 until areasArr.length()) {
                    val a = areasArr.optJSONObject(i) ?: continue
                    val id = a.optStringOrNull("id") ?: continue
                    areas.add(WidgetArea(id = id, title = a.optStringOrNull("title") ?: ""))
                }
            }

            val tags = mutableListOf<WidgetTag>()
            val tagsArr = root.optJSONArray("tags")
            if (tagsArr != null) {
                for (i in 0 until tagsArr.length()) {
                    val t = tagsArr.optJSONObject(i) ?: continue
                    val id = t.optStringOrNull("id") ?: continue
                    tags.add(
                        WidgetTag(
                            id = id,
                            title = t.optStringOrNull("title") ?: "",
                            color = t.optStringOrNull("color"),
                            parentId = t.optStringOrNull("parentId"),
                        ),
                    )
                }
            }

            val areaTitleById = areas.associate { it.id to it.title }
            val tasks = mutableListOf<WidgetTask>()
            val tasksArr = root.optJSONArray("tasks")
            if (tasksArr != null) {
                for (i in 0 until tasksArr.length()) {
                    val t = tasksArr.optJSONObject(i) ?: continue
                    val id = t.optStringOrNull("id") ?: continue
                    val tagSet = mutableSetOf<String>()
                    val tagArr = t.optJSONArray("matchedTagIds")
                    if (tagArr != null) {
                        for (j in 0 until tagArr.length()) {
                            tagArr.optStringOrNull(j)?.let { tagSet.add(it) }
                        }
                    }
                    val areaId = t.optStringOrNull("areaId")
                    tasks.add(
                        WidgetTask(
                            id = id,
                            title = t.optStringOrNull("title") ?: "",
                            start = t.optNonEmptyString("start", "ANYTIME"),
                            scheduledDate = t.optStringOrNull("scheduledDate"),
                            dueDate = t.optStringOrNull("dueDate"),
                            reminderTime = t.optStringOrNull("reminderTime"),
                            projectId = t.optStringOrNull("projectId"),
                            projectTitle = t.optStringOrNull("projectTitle"),
                            areaId = areaId,
                            areaTitle = t.optStringOrNull("areaTitle") ?: areaId?.let { areaTitleById[it] },
                            effectiveAreaId = t.optStringOrNull("effectiveAreaId"),
                            inLaterProject = t.optBoolean("inLaterProject", false),
                            matchedTagIds = tagSet,
                            subtasksTotal = t.optInt("subtasksTotal", 0),
                            subtasksDone = t.optInt("subtasksDone", 0),
                            hasNotes = t.optBoolean("hasNotes", false),
                            hasRepeat = t.optBoolean("hasRepeat", false),
                            hasAttachments = t.optBoolean("hasAttachments", false),
                            blocked = t.optBoolean("blocked", false),
                        ),
                    )
                }
            }

            val calendarSettledTasks = mutableListOf<WidgetSettledTask>()
            val settledArr = root.optJSONArray("calendarSettledTasks")
            if (settledArr != null) {
                for (i in 0 until settledArr.length()) {
                    val s = settledArr.optJSONObject(i) ?: continue
                    val id = s.optStringOrNull("id") ?: continue
                    val scheduledDate = s.optStringOrNull("scheduledDate") ?: continue
                    calendarSettledTasks.add(
                        WidgetSettledTask(
                            id = id,
                            title = s.optStringOrNull("title") ?: "",
                            scheduledDate = scheduledDate,
                            status = s.optNonEmptyString("status", "COMPLETED"),
                        ),
                    )
                }
            }

            val calendarEvents = mutableListOf<WidgetCalendarEvent>()
            val eventsArr = root.optJSONArray("calendarEvents")
            if (eventsArr != null) {
                for (i in 0 until eventsArr.length()) {
                    val e = eventsArr.optJSONObject(i) ?: continue
                    val id = e.optStringOrNull("id") ?: continue
                    val date = e.optStringOrNull("date") ?: continue
                    calendarEvents.add(
                        WidgetCalendarEvent(
                            id = id,
                            title = e.optStringOrNull("title") ?: "",
                            date = date,
                            color = e.optNonEmptyString("color", "blue"),
                        ),
                    )
                }
            }

            val repeatPreviews = mutableListOf<WidgetRepeatPreview>()
            val previewsArr = root.optJSONArray("repeatPreviews")
            if (previewsArr != null) {
                for (i in 0 until previewsArr.length()) {
                    val p = previewsArr.optJSONObject(i) ?: continue
                    val sourceTaskId = p.optStringOrNull("sourceTaskId") ?: continue
                    val date = p.optStringOrNull("date") ?: continue
                    repeatPreviews.add(
                        WidgetRepeatPreview(
                            sourceTaskId = sourceTaskId,
                            title = p.optStringOrNull("title") ?: "",
                            date = date,
                        ),
                    )
                }
            }

            val rawWeekStart = root.optInt("weekStartsOn", 1)
            val weekStartsOn = if (rawWeekStart == 0) 0 else 1

            WidgetSnapshot(
                timeZone = root.optNonEmptyString("timeZone", TimeZone.getDefault().id),
                theme = root.optNonEmptyString("theme", "system"),
                language = root.optNonEmptyString("language", "zh"),
                weekStartsOn = weekStartsOn,
                labels = labels,
                projects = projects,
                areas = areas,
                tags = tags,
                tasks = tasks,
                calendarSettledTasks = calendarSettledTasks,
                calendarEvents = calendarEvents,
                repeatPreviews = repeatPreviews,
            )
        } catch (_: Exception) {
            null
        }
    }

    /** 按快照主题与系统深浅色判定当前小组件是否用深色皮肤。 */
    fun isDarkTheme(context: Context, snapshot: WidgetSnapshot?): Boolean {
        val systemDark = (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        return when (snapshot?.theme) {
            "dark" -> true
            "light" -> false
            else -> systemDark
        }
    }

    /** 账号时区下的今天与明天（YYYY-MM-DD）。 */
    fun todayAndTomorrow(timeZoneId: String, nowMs: Long = System.currentTimeMillis()): Pair<String, String> {
        val tz = safeTimeZone(timeZoneId)
        val cal = Calendar.getInstance(tz).apply { timeInMillis = nowMs }
        val today = formatYmd(cal)
        cal.add(Calendar.DAY_OF_MONTH, 1)
        val tomorrow = formatYmd(cal)
        return today to tomorrow
    }

    /** 下一次账号时区 00:00:05 的 epoch ms，供跨天闹钟调度。 */
    fun nextMidnightMs(timeZoneId: String, nowMs: Long = System.currentTimeMillis()): Long {
        val tz = safeTimeZone(timeZoneId)
        val cal = Calendar.getInstance(tz).apply {
            timeInMillis = nowMs
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 5)
            set(Calendar.MILLISECOND, 0)
            add(Calendar.DAY_OF_MONTH, 1)
        }
        return cal.timeInMillis
    }

    /** 合并快照任务与 App 外快速添加的乐观任务，并剔除已勾选完成的任务。 */
    fun effectiveTasks(
        context: Context,
        snapshot: WidgetSnapshot,
    ): List<WidgetTask> {
        val hiddenIds = WidgetStore.hiddenCompletedTaskIds(context)
        val existingIds = mutableSetOf<String>()
        val result = mutableListOf<WidgetTask>()

        for (task in snapshot.tasks) {
            existingIds.add(task.id)
            if (task.id !in hiddenIds) result.add(task)
        }

        val projectsById = snapshot.projects.associateBy { it.id }
        val areasById = snapshot.areas.associateBy { it.id }
        val tagParents = snapshot.tags.associate { it.id to it.parentId }
        for (draft in WidgetStore.getOptimisticQuickAdds(context)) {
            val id = draft.optStringOrNull("id") ?: continue
            if (id in existingIds || id in hiddenIds) continue
            val title = draft.optStringOrNull("title")?.trim().orEmpty()
            if (title.isEmpty()) continue
            val whenObj = draft.optJSONObject("when")
            val whenType = whenObj?.optStringOrNull("type")
            val scheduledDate = if (whenType == "date") whenObj.optStringOrNull("date") else null
            val projectId = draft.optStringOrNull("projectId")?.takeIf { it in projectsById }
            val project = projectId?.let { projectsById[it] }
            val areaId = if (projectId != null) null else draft.optStringOrNull("areaId")?.takeIf { it in areasById }
            val effectiveAreaId = project?.areaId ?: areaId
            val start = when {
                whenType == "someday" -> "SOMEDAY"
                scheduledDate != null || projectId != null || areaId != null -> "ANYTIME"
                else -> "INBOX"
            }
            val dueDate = draft.optStringOrNull("dueDate")
            val reminderTime = if (scheduledDate != null) draft.optStringOrNull("reminderTime") else null
            val tagSet = mutableSetOf<String>()
            val tagArr = draft.optJSONArray("tagIds")
            if (tagArr != null) {
                for (i in 0 until tagArr.length()) {
                    var cur: String? = tagArr.optStringOrNull(i)
                    while (cur != null && tagSet.add(cur)) {
                        cur = tagParents[cur]
                    }
                }
            }
            val subtasksCount = draft.optJSONArray("subtasks")?.length() ?: 0
            result.add(
                WidgetTask(
                    id = id,
                    title = title,
                    start = start,
                    scheduledDate = scheduledDate,
                    dueDate = dueDate,
                    reminderTime = reminderTime,
                    projectId = projectId,
                    projectTitle = project?.title,
                    areaId = areaId,
                    areaTitle = areaId?.let { areasById[it]?.title },
                    effectiveAreaId = effectiveAreaId,
                    inLaterProject = project?.later == true,
                    matchedTagIds = tagSet,
                    subtasksTotal = subtasksCount,
                    subtasksDone = 0,
                    hasNotes = !draft.optStringOrNull("notes").isNullOrBlank(),
                    hasRepeat = draft.optJSONObject("repeatRule") != null,
                    hasAttachments = false,
                    blocked = false,
                ),
            )
        }
        return result
    }

    /** 按小组件配置筛选并格式化行列表。 */
    fun queryRows(
        context: Context,
        snapshot: WidgetSnapshot,
        config: WidgetConfig,
        nowMs: Long = System.currentTimeMillis(),
    ): List<WidgetRowItem> {
        val (todayYmd, _) = todayAndTomorrow(snapshot.timeZone, nowMs)
        val all = effectiveTasks(context, snapshot)
        val filtered = when (config.kind) {
            "today" -> all.filter {
                (it.scheduledDate != null && it.scheduledDate <= todayYmd) ||
                    (it.dueDate != null && it.dueDate <= todayYmd)
            }
            "inbox" -> all.filter { it.start == "INBOX" && it.scheduledDate == null }
            "upcoming" -> all
                .filter { it.scheduledDate != null && it.scheduledDate > todayYmd }
                .sortedBy { it.scheduledDate }
            "project" -> {
                val id = config.sourceId ?: return emptyList()
                all.filter { it.projectId == id }
            }
            "area" -> {
                val id = config.sourceId ?: return emptyList()
                all.filter { it.areaId == id || (it.effectiveAreaId == id && !it.inLaterProject) }
            }
            "tag" -> {
                val id = config.sourceId ?: return emptyList()
                all.filter { id in it.matchedTagIds }
            }
            else -> emptyList()
        }

        // 与应用内 TaskItem 一致：
        // - 非日期语境视图（Project / Area / Tag）展示黄星（≤今天）与未来短日期胶囊；
        // - Today 仅对因截止日期带入、计划在以后的任务展示未来短日期胶囊（showScheduledBadge="future"）；
        // - Upcoming 扁平列表没有日分组头，行首以短日期胶囊标识计划日；
        // - 归属小字仅显示直接父级一层（projectTitle 优先，否则 areaTitle），当前视图已表达则省略。
        val showTodayStarForView = config.kind == "project" || config.kind == "area" || config.kind == "tag"
        val showFutureDateChipForView = config.kind != "inbox"

        return filtered.map { task ->
            val scheduledOnOrBeforeToday = task.scheduledDate != null && task.scheduledDate <= todayYmd
            val hasFutureScheduled = task.scheduledDate != null && task.scheduledDate > todayYmd
            val showTodayStar = showTodayStarForView && scheduledOnOrBeforeToday
            val dateChipText = if (showFutureDateChipForView && hasFutureScheduled) {
                formatShortDate(task.scheduledDate!!, snapshot.language)
            } else {
                null
            }

            val contextSubtitle = when (config.kind) {
                "project", "inbox" -> null
                "area" -> task.projectTitle
                else -> task.projectTitle ?: task.areaTitle
            }

            val (deadlineText, deadlineAlert) = formatDeadline(
                task.dueDate,
                todayYmd,
                snapshot.labels,
            )

            WidgetRowItem(
                taskId = task.id,
                title = task.title,
                someday = task.start == "SOMEDAY",
                blocked = task.blocked,
                showTodayStar = showTodayStar,
                dateChipText = dateChipText,
                hasRepeat = task.hasRepeat,
                hasNotes = task.hasNotes,
                hasSubtasks = task.subtasksTotal > 0,
                hasAttachments = task.hasAttachments,
                contextSubtitle = contextSubtitle,
                reminderTime = task.reminderTime,
                deadlineText = deadlineText,
                deadlineAlert = deadlineAlert,
            )
        }
    }

    /** 构建小组件头部展示、深链路由与「+」预填上下文。 */
    fun buildHeader(
        context: Context,
        snapshot: WidgetSnapshot?,
        config: WidgetConfig,
        isDark: Boolean,
        taskCount: Int,
        nowMs: Long = System.currentTimeMillis(),
    ): WidgetHeaderModel {
        val labels = snapshot?.labels ?: defaultLabels(context)
        val primaryColor = ContextCompat.getColor(
            context,
            if (isDark) R.color.widget_primary_dark else R.color.widget_primary_light,
        )
        val mutedColor = ContextCompat.getColor(
            context,
            if (isDark) R.color.widget_muted_dark else R.color.widget_muted_light,
        )
        val todayColor = ContextCompat.getColor(
            context,
            if (isDark) R.color.widget_today_dark else R.color.widget_today_light,
        )
        val inboxColor = ContextCompat.getColor(
            context,
            if (isDark) R.color.widget_inbox_dark else R.color.widget_inbox_light,
        )
        val upcomingColor = ContextCompat.getColor(
            context,
            if (isDark) R.color.widget_upcoming_dark else R.color.widget_upcoming_light,
        )

        if (snapshot == null) {
            val (title, iconRes, iconColor, route) = when (config.kind) {
                "inbox" -> Quad(labels.inbox, R.drawable.ic_widget_inbox, inboxColor, "/inbox")
                "upcoming" -> Quad(labels.upcoming, R.drawable.ic_widget_upcoming, upcomingColor, "/upcoming")
                "project" -> Quad(
                    config.fallbackTitle ?: labels.today,
                    R.drawable.ic_widget_project,
                    primaryColor,
                    "/today",
                )
                "area" -> Quad(
                    config.fallbackTitle ?: labels.today,
                    R.drawable.ic_widget_area,
                    mutedColor,
                    "/today",
                )
                "tag" -> Quad(
                    config.fallbackTitle ?: labels.today,
                    R.drawable.ic_widget_tag,
                    mutedColor,
                    "/today",
                )
                else -> Quad(labels.today, R.drawable.ic_widget_today, todayColor, "/today")
            }
            return WidgetHeaderModel(
                title = title,
                count = 0,
                iconRes = iconRes,
                iconColor = iconColor,
                route = route,
                initialDraftJson = null,
                emptyText = labels.signedOut,
                sourceMissing = false,
            )
        }

        val (todayYmd, tomorrowYmd) = todayAndTomorrow(snapshot.timeZone, nowMs)

        return when (config.kind) {
            "inbox" -> WidgetHeaderModel(
                title = labels.inbox,
                count = taskCount,
                iconRes = R.drawable.ic_widget_inbox,
                iconColor = inboxColor,
                route = "/inbox",
                initialDraftJson = null,
                emptyText = labels.empty,
                sourceMissing = false,
            )
            "upcoming" -> WidgetHeaderModel(
                title = labels.upcoming,
                count = taskCount,
                iconRes = R.drawable.ic_widget_upcoming,
                iconColor = upcomingColor,
                route = "/upcoming",
                initialDraftJson = JSONObject().put("scheduledDate", tomorrowYmd).toString(),
                emptyText = labels.empty,
                sourceMissing = false,
            )
            "project" -> {
                val project = snapshot.projects.firstOrNull { it.id == config.sourceId }
                if (project != null) {
                    WidgetHeaderModel(
                        title = project.title,
                        count = taskCount,
                        iconRes = R.drawable.ic_widget_project,
                        iconColor = primaryColor,
                        route = "/projects/${project.id}",
                        initialDraftJson = JSONObject().put("projectId", project.id).toString(),
                        emptyText = labels.empty,
                        sourceMissing = false,
                    )
                } else {
                    WidgetHeaderModel(
                        title = config.fallbackTitle ?: labels.missingSource,
                        count = 0,
                        iconRes = R.drawable.ic_widget_project,
                        iconColor = mutedColor,
                        route = "/today",
                        initialDraftJson = null,
                        emptyText = labels.missingSource,
                        sourceMissing = true,
                    )
                }
            }
            "area" -> {
                val area = snapshot.areas.firstOrNull { it.id == config.sourceId }
                if (area != null) {
                    WidgetHeaderModel(
                        title = area.title,
                        count = taskCount,
                        iconRes = R.drawable.ic_widget_area,
                        iconColor = mutedColor,
                        route = "/areas/${area.id}",
                        initialDraftJson = JSONObject().put("areaId", area.id).toString(),
                        emptyText = labels.empty,
                        sourceMissing = false,
                    )
                } else {
                    WidgetHeaderModel(
                        title = config.fallbackTitle ?: labels.missingSource,
                        count = 0,
                        iconRes = R.drawable.ic_widget_area,
                        iconColor = mutedColor,
                        route = "/today",
                        initialDraftJson = null,
                        emptyText = labels.missingSource,
                        sourceMissing = true,
                    )
                }
            }
            "tag" -> {
                val tag = snapshot.tags.firstOrNull { it.id == config.sourceId }
                if (tag != null) {
                    WidgetHeaderModel(
                        title = tag.title,
                        count = taskCount,
                        iconRes = R.drawable.ic_widget_tag,
                        iconColor = parseHexColor(tag.color) ?: mutedColor,
                        route = "/tags/${tag.id}",
                        initialDraftJson = JSONObject()
                            .put("tagIds", JSONArray().put(tag.id))
                            .toString(),
                        emptyText = labels.empty,
                        sourceMissing = false,
                    )
                } else {
                    WidgetHeaderModel(
                        title = config.fallbackTitle ?: labels.missingSource,
                        count = 0,
                        iconRes = R.drawable.ic_widget_tag,
                        iconColor = mutedColor,
                        route = "/today",
                        initialDraftJson = null,
                        emptyText = labels.missingSource,
                        sourceMissing = true,
                    )
                }
            }
            else -> WidgetHeaderModel(
                title = labels.today,
                count = taskCount,
                iconRes = R.drawable.ic_widget_today,
                iconColor = todayColor,
                route = "/today",
                initialDraftJson = JSONObject().put("scheduledDate", todayYmd).toString(),
                emptyText = labels.empty,
                sourceMissing = false,
            )
        }
    }

    /** 构建 6×7 月历网格模型（与前端 Calendar / CalendarDayCell 口径一致）。 */
    fun buildCalendarMonth(
        context: Context,
        snapshot: WidgetSnapshot,
        viewedYearMonth: String?,
        nowMs: Long = System.currentTimeMillis(),
    ): WidgetCalendarMonthModel {
        val (todayYmd, _) = todayAndTomorrow(snapshot.timeZone, nowMs)
        val todayParts = parseYearMonth(todayYmd.take(7)) ?: (2026 to 1)
        val (year, month) = parseYearMonth(viewedYearMonth) ?: todayParts
        val isCurrentMonth = (year == todayParts.first && month == todayParts.second)
        val yearMonth = formatYearMonth(year, month)

        // 构建 42 个日期格（6 周 × 7 天），对齐 buildMonthCells(anchor, weekStartsOn)
        val cursor = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
            clear()
            set(year, month - 1, 1, 0, 0, 0)
        }
        val firstDow0 = cursor.get(Calendar.DAY_OF_WEEK) - 1 // 0=周日..6=周六
        val shift = (firstDow0 - snapshot.weekStartsOn + 7) % 7
        cursor.add(Calendar.DAY_OF_MONTH, -shift)

        val gridDates = ArrayList<Triple<String, Int, Boolean>>(42)
        for (i in 0 until 42) {
            val ymd = formatYmd(cursor)
            val cellMonth = cursor.get(Calendar.MONTH) + 1
            val dayOfMonth = cursor.get(Calendar.DAY_OF_MONTH)
            gridDates.add(Triple(ymd, dayOfMonth, cellMonth != month))
            cursor.add(Calendar.DAY_OF_MONTH, 1)
        }
        val gridFrom = gridDates.first().first
        val gridTo = gridDates.last().first

        // 按日期分桶：1. 外部日程 -> 2. 活跃任务（含乐观快速添加） -> 3. 已了结任务（含列表小组件刚勾选完成） -> 4. 重复下次预告
        val eventsByDate = HashMap<String, MutableList<WidgetCalendarChip>>()
        for (ev in snapshot.calendarEvents) {
            if (ev.date < gridFrom || ev.date > gridTo) continue
            eventsByDate.getOrPut(ev.date) { mutableListOf() }.add(
                WidgetCalendarChip(
                    kind = CalendarChipKind.EVENT,
                    title = ev.title.ifBlank { "—" },
                    colorKey = ev.color,
                ),
            )
        }

        val hiddenCompletedIds = WidgetStore.hiddenCompletedTaskIds(context)
        val seenTaskIds = HashSet<String>()
        val activeByDate = HashMap<String, MutableList<WidgetCalendarChip>>()
        val settledByDate = HashMap<String, MutableList<WidgetCalendarChip>>()

        for (task in snapshot.tasks) {
            seenTaskIds.add(task.id)
            val date = task.scheduledDate ?: continue
            if (date < gridFrom || date > gridTo) continue
            val label = task.title.ifBlank { "—" }
            if (task.id in hiddenCompletedIds) {
                // 在列表小组件刚勾选完成的任务，在日历网格里立即转为已了结淡化色块（与前端一致）
                settledByDate.getOrPut(date) { mutableListOf() }.add(
                    WidgetCalendarChip(kind = CalendarChipKind.TASK_COMPLETED, title = label),
                )
            } else {
                val urgent = task.dueDate != null && task.dueDate <= todayYmd
                activeByDate.getOrPut(date) { mutableListOf() }.add(
                    WidgetCalendarChip(
                        kind = if (urgent) CalendarChipKind.TASK_DEADLINE_URGENT else CalendarChipKind.TASK_ACTIVE,
                        title = label,
                    ),
                )
            }
        }

        // 合并 App 外快速添加的乐观任务
        for (draft in WidgetStore.getOptimisticQuickAdds(context)) {
            val id = draft.optStringOrNull("id") ?: continue
            if (id in seenTaskIds) continue
            val whenObj = draft.optJSONObject("when")
            if (whenObj?.optStringOrNull("type") != "date") continue
            val date = whenObj.optStringOrNull("date") ?: continue
            if (date < gridFrom || date > gridTo) continue
            val title = draft.optStringOrNull("title")?.trim().orEmpty()
            if (title.isEmpty()) continue
            seenTaskIds.add(id)
            if (id in hiddenCompletedIds) {
                settledByDate.getOrPut(date) { mutableListOf() }.add(
                    WidgetCalendarChip(kind = CalendarChipKind.TASK_COMPLETED, title = title),
                )
            } else {
                val dueDate = draft.optStringOrNull("dueDate")
                val urgent = dueDate != null && dueDate <= todayYmd
                activeByDate.getOrPut(date) { mutableListOf() }.add(
                    WidgetCalendarChip(
                        kind = if (urgent) CalendarChipKind.TASK_DEADLINE_URGENT else CalendarChipKind.TASK_ACTIVE,
                        title = title,
                    ),
                )
            }
        }

        for (task in snapshot.calendarSettledTasks) {
            if (task.id in seenTaskIds) continue
            if (task.scheduledDate < gridFrom || task.scheduledDate > gridTo) continue
            val kind = if (task.status == "CANCELLED") {
                CalendarChipKind.TASK_CANCELLED
            } else {
                CalendarChipKind.TASK_COMPLETED
            }
            settledByDate.getOrPut(task.scheduledDate) { mutableListOf() }.add(
                WidgetCalendarChip(kind = kind, title = task.title.ifBlank { "—" }),
            )
        }

        val previewsByDate = HashMap<String, MutableList<WidgetCalendarChip>>()
        for (preview in snapshot.repeatPreviews) {
            // 跨天未开 App 时，不晚于今天的下次预告自动隐藏（对齐 CONTEXT.md）
            if (preview.date <= todayYmd) continue
            if (preview.date < gridFrom || preview.date > gridTo) continue
            previewsByDate.getOrPut(preview.date) { mutableListOf() }.add(
                WidgetCalendarChip(
                    kind = CalendarChipKind.PREVIEW,
                    title = preview.title.ifBlank { "—" },
                ),
            )
        }

        val cells = gridDates.map { (ymd, dayOfMonth, outOfMonth) ->
            val chips = ArrayList<WidgetCalendarChip>()
            eventsByDate[ymd]?.let { chips.addAll(it) }
            activeByDate[ymd]?.let { chips.addAll(it) }
            settledByDate[ymd]?.let { chips.addAll(it) }
            previewsByDate[ymd]?.let { chips.addAll(it) }
            WidgetCalendarDayCell(
                dateYmd = ymd,
                dayOfMonth = dayOfMonth,
                isToday = ymd == todayYmd,
                outOfMonth = outOfMonth,
                chips = chips,
            )
        }

        return WidgetCalendarMonthModel(
            year = year,
            month = month,
            yearMonth = yearMonth,
            todayYmd = todayYmd,
            isCurrentMonth = isCurrentMonth,
            periodLabel = formatCalendarPeriodLabel(year, month, snapshot.language),
            weekdayLabels = narrowWeekdayLabels(snapshot.weekStartsOn, snapshot.language),
            cells = cells,
        )
    }

    fun parseYearMonth(ym: String?): Pair<Int, Int>? {
        if (ym.isNullOrBlank()) return null
        val parts = ym.split("-")
        if (parts.size != 2) return null
        val y = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (y < 1970 || y > 2999 || m !in 1..12) return null
        return y to m
    }

    fun formatYearMonth(year: Int, month: Int): String =
        String.format(Locale.US, "%04d-%02d", year, month)

    fun shiftYearMonth(year: Int, month: Int, deltaMonths: Int): Pair<Int, Int> {
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
            clear()
            set(year, month - 1, 1, 0, 0, 0)
            add(Calendar.MONTH, deltaMonths)
        }
        return cal.get(Calendar.YEAR) to (cal.get(Calendar.MONTH) + 1)
    }

    fun formatCalendarPeriodLabel(year: Int, month: Int, language: String): String {
        return if (language.startsWith("zh")) {
            "${year}年${month}月"
        } else {
            val months = arrayOf(
                "January", "February", "March", "April", "May", "June",
                "July", "August", "September", "October", "November", "December",
            )
            val m = months.getOrNull(month - 1) ?: month.toString()
            "$m $year"
        }
    }

    fun narrowWeekdayLabels(weekStartsOn: Int, language: String): List<String> {
        val base = if (language.startsWith("zh")) {
            listOf("日", "一", "二", "三", "四", "五", "六")
        } else {
            listOf("S", "M", "T", "W", "T", "F", "S")
        }
        val start = if (weekStartsOn == 0) 0 else 1
        return List(7) { idx -> base[(start + idx) % 7] }
    }

    /** 日历订阅颜色键（对齐 packages/ui/src/components/calendar/calendarColors.ts）。 */
    fun calendarEventColorInt(context: Context, colorKey: String?): Int {
        val resId = when (colorKey) {
            "green" -> R.color.widget_cal_sub_green
            "orange" -> R.color.widget_cal_sub_orange
            "purple" -> R.color.widget_cal_sub_purple
            "red" -> R.color.widget_cal_sub_red
            "teal" -> R.color.widget_cal_sub_teal
            "pink" -> R.color.widget_cal_sub_pink
            "yellow" -> R.color.widget_cal_sub_yellow
            else -> R.color.widget_cal_sub_blue
        }
        return ContextCompat.getColor(context, resId)
    }

    fun parseHexColor(raw: String?): Int? {
        if (raw.isNullOrBlank()) return null
        return try {
            Color.parseColor(raw)
        } catch (_: Exception) {
            null
        }
    }

    fun defaultLabels(context: Context): WidgetLabels {
        val isZh = Locale.getDefault().language.startsWith("zh")
        return if (isZh) {
            WidgetLabels(
                today = "今天",
                inbox = "收件箱",
                upcoming = "计划",
                empty = "暂无待办事项",
                signedOut = "打开 Taskora 登录以查看任务",
                missingSource = "此列表已不存在",
                configureTitle = context.getString(R.string.widget_config_title),
                sectionBuckets = "视图",
                sectionProjects = "项目",
                sectionAreas = "区域",
                sectionTags = "标签",
                dueToday = "今天",
                dueTomorrow = "明天",
                dueDaysLeft = "还剩 {n} 天",
                dueOverdue = "逾期 {n} 天",
                addTask = "添加任务",
                calendar = "日历",
                calendarToday = "今天",
                calendarPrevious = "上个月",
                calendarNext = "下个月",
            )
        } else {
            WidgetLabels(configureTitle = context.getString(R.string.widget_config_title))
        }
    }

    private fun safeTimeZone(id: String): TimeZone {
        val tz = TimeZone.getTimeZone(id)
        return if (tz.id == "GMT" && id != "GMT" && id != "UTC" && id != "Etc/UTC") {
            TimeZone.getDefault()
        } else {
            tz
        }
    }

    private fun formatYmd(cal: Calendar): String =
        String.format(
            Locale.US,
            "%04d-%02d-%02d",
            cal.get(Calendar.YEAR),
            cal.get(Calendar.MONTH) + 1,
            cal.get(Calendar.DAY_OF_MONTH),
        )

    /** 行内计划日期短绝对格式（对齐应用内 TaskDateBadge：如 "9月2日" / "Sep 2"）。 */
    private fun formatShortDate(
        ymd: String,
        language: String,
    ): String {
        val parts = ymd.split("-")
        if (parts.size != 3) return ymd
        val month = parts[1].toIntOrNull() ?: return ymd
        val day = parts[2].toIntOrNull() ?: return ymd
        return if (language.startsWith("zh")) {
            "${month}月${day}日"
        } else {
            val months = arrayOf(
                "Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
            )
            val m = months.getOrNull(month - 1) ?: return ymd
            "$m $day"
        }
    }

    /** 截止日期倒计时（对齐应用内 formatDeadlineCountdown：今天 / 还剩 x 天 / 逾期 x 天）。 */
    private fun formatDeadline(
        dueYmd: String?,
        todayYmd: String,
        labels: WidgetLabels,
    ): Pair<String?, Boolean> {
        if (dueYmd.isNullOrBlank()) return null to false
        if (dueYmd == todayYmd) return labels.dueToday to true
        val diff = daysBetweenYmd(todayYmd, dueYmd) ?: return null to false
        return when {
            diff < 0 -> labels.dueOverdue.replace("{n}", (-diff).toString()) to true
            diff == 0 -> labels.dueToday to true
            else -> labels.dueDaysLeft.replace("{n}", diff.toString()) to false
        }
    }

    private fun daysBetweenYmd(fromYmd: String, toYmd: String): Int? {
        val a = ymdToUtcDay(fromYmd) ?: return null
        val b = ymdToUtcDay(toYmd) ?: return null
        return (b - a).toInt()
    }

    private fun ymdToUtcDay(ymd: String): Long? {
        val parts = ymd.split("-")
        if (parts.size != 3) return null
        val y = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        val d = parts[2].toIntOrNull() ?: return null
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply {
            clear()
            set(y, m - 1, d, 0, 0, 0)
        }
        return cal.timeInMillis / 86_400_000L
    }

    private data class Quad<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)
}
