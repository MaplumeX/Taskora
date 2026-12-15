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
    val effectiveAreaId: String?,
    val inLaterProject: Boolean,
    val matchedTagIds: Set<String>,
    val subtasksTotal: Int,
    val subtasksDone: Int,
)

internal data class WidgetSnapshot(
    val timeZone: String,
    val theme: String,
    val language: String,
    val labels: WidgetLabels,
    val projects: List<WidgetProject>,
    val areas: List<WidgetArea>,
    val tags: List<WidgetTag>,
    val tasks: List<WidgetTask>,
)

/** 列表行渲染所需的纯展示数据。 */
internal data class WidgetRowItem(
    val taskId: String,
    val title: String,
    val meta: String?,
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
                    today = labelsObj.optString("today", "Today"),
                    inbox = labelsObj.optString("inbox", "Inbox"),
                    upcoming = labelsObj.optString("upcoming", "Upcoming"),
                    empty = labelsObj.optString("empty", "No tasks"),
                    signedOut = labelsObj.optString("signedOut", "Open Taskora to sign in"),
                    missingSource = labelsObj.optString("missingSource", "List no longer exists"),
                    configureTitle = labelsObj.optString("configureTitle", "Choose list"),
                    sectionBuckets = labelsObj.optString("sectionBuckets", "Views"),
                    sectionProjects = labelsObj.optString("sectionProjects", "Projects"),
                    sectionAreas = labelsObj.optString("sectionAreas", "Areas"),
                    sectionTags = labelsObj.optString("sectionTags", "Tags"),
                    dueToday = labelsObj.optString("dueToday", "Today"),
                    dueTomorrow = labelsObj.optString("dueTomorrow", "Tomorrow"),
                    dueDaysLeft = labelsObj.optString("dueDaysLeft", "{n}d left"),
                    dueOverdue = labelsObj.optString("dueOverdue", "{n}d overdue"),
                    addTask = labelsObj.optString("addTask", "Add task"),
                )
            } else {
                WidgetLabels()
            }

            val projects = mutableListOf<WidgetProject>()
            val projectsArr = root.optJSONArray("projects")
            if (projectsArr != null) {
                for (i in 0 until projectsArr.length()) {
                    val p = projectsArr.optJSONObject(i) ?: continue
                    val id = p.optString("id")
                    if (id.isEmpty()) continue
                    projects.add(
                        WidgetProject(
                            id = id,
                            title = p.optString("title"),
                            areaId = p.optString("areaId").ifEmpty { null },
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
                    val id = a.optString("id")
                    if (id.isEmpty()) continue
                    areas.add(WidgetArea(id = id, title = a.optString("title")))
                }
            }

            val tags = mutableListOf<WidgetTag>()
            val tagsArr = root.optJSONArray("tags")
            if (tagsArr != null) {
                for (i in 0 until tagsArr.length()) {
                    val t = tagsArr.optJSONObject(i) ?: continue
                    val id = t.optString("id")
                    if (id.isEmpty()) continue
                    tags.add(
                        WidgetTag(
                            id = id,
                            title = t.optString("title"),
                            color = t.optString("color").ifEmpty { null },
                            parentId = t.optString("parentId").ifEmpty { null },
                        ),
                    )
                }
            }

            val tasks = mutableListOf<WidgetTask>()
            val tasksArr = root.optJSONArray("tasks")
            if (tasksArr != null) {
                for (i in 0 until tasksArr.length()) {
                    val t = tasksArr.optJSONObject(i) ?: continue
                    val id = t.optString("id")
                    if (id.isEmpty()) continue
                    val tagSet = mutableSetOf<String>()
                    val tagArr = t.optJSONArray("matchedTagIds")
                    if (tagArr != null) {
                        for (j in 0 until tagArr.length()) {
                            tagArr.optString(j).takeIf { it.isNotEmpty() }?.let { tagSet.add(it) }
                        }
                    }
                    tasks.add(
                        WidgetTask(
                            id = id,
                            title = t.optString("title"),
                            start = t.optString("start", "ANYTIME"),
                            scheduledDate = t.optString("scheduledDate").ifEmpty { null },
                            dueDate = t.optString("dueDate").ifEmpty { null },
                            reminderTime = t.optString("reminderTime").ifEmpty { null },
                            projectId = t.optString("projectId").ifEmpty { null },
                            projectTitle = t.optString("projectTitle").ifEmpty { null },
                            areaId = t.optString("areaId").ifEmpty { null },
                            effectiveAreaId = t.optString("effectiveAreaId").ifEmpty { null },
                            inLaterProject = t.optBoolean("inLaterProject", false),
                            matchedTagIds = tagSet,
                            subtasksTotal = t.optInt("subtasksTotal", 0),
                            subtasksDone = t.optInt("subtasksDone", 0),
                        ),
                    )
                }
            }

            WidgetSnapshot(
                timeZone = root.optString("timeZone").ifEmpty { TimeZone.getDefault().id },
                theme = root.optString("theme", "system"),
                language = root.optString("language", "zh"),
                labels = labels,
                projects = projects,
                areas = areas,
                tags = tags,
                tasks = tasks,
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
        val tagParents = snapshot.tags.associate { it.id to it.parentId }
        for (draft in WidgetStore.getOptimisticQuickAdds(context)) {
            val id = draft.optString("id")
            if (id.isEmpty() || id in existingIds || id in hiddenIds) continue
            val title = draft.optString("title").trim()
            if (title.isEmpty()) continue
            val whenObj = draft.optJSONObject("when")
            val whenType = whenObj?.optString("type")
            val scheduledDate = if (whenType == "date") whenObj.optString("date").ifEmpty { null } else null
            val projectId = draft.optString("projectId").ifEmpty { null }?.takeIf { it in projectsById }
            val project = projectId?.let { projectsById[it] }
            val areaId = if (projectId != null) null else draft.optString("areaId").ifEmpty { null }
            val effectiveAreaId = project?.areaId ?: areaId
            val start = when {
                whenType == "someday" -> "SOMEDAY"
                scheduledDate != null || projectId != null || areaId != null -> "ANYTIME"
                else -> "INBOX"
            }
            val dueDate = draft.optString("dueDate").ifEmpty { null }
            val reminderTime = if (scheduledDate != null) draft.optString("reminderTime").ifEmpty { null } else null
            val tagSet = mutableSetOf<String>()
            val tagArr = draft.optJSONArray("tagIds")
            if (tagArr != null) {
                for (i in 0 until tagArr.length()) {
                    var cur: String? = tagArr.optString(i).ifEmpty { null }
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
                    effectiveAreaId = effectiveAreaId,
                    inLaterProject = project?.later == true,
                    matchedTagIds = tagSet,
                    subtasksTotal = subtasksCount,
                    subtasksDone = 0,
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
        val (todayYmd, tomorrowYmd) = todayAndTomorrow(snapshot.timeZone, nowMs)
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

        val showProjectSubtitle = config.kind != "project" && config.kind != "inbox"
        val showUpcomingDate = config.kind == "upcoming"

        return filtered.map { task ->
            val metaParts = mutableListOf<String>()
            if (showUpcomingDate && task.scheduledDate != null) {
                metaParts.add(
                    formatShortDate(
                        task.scheduledDate,
                        todayYmd,
                        tomorrowYmd,
                        snapshot.labels,
                        snapshot.language,
                    ),
                )
            }
            if (showProjectSubtitle && !task.projectTitle.isNullOrBlank()) {
                metaParts.add(task.projectTitle)
            }
            if (!task.reminderTime.isNullOrBlank()) {
                metaParts.add(task.reminderTime)
            }
            if (task.subtasksTotal > 0) {
                metaParts.add("${task.subtasksDone}/${task.subtasksTotal}")
            }

            val (deadlineText, deadlineAlert) = formatDeadline(
                task.dueDate,
                todayYmd,
                tomorrowYmd,
                snapshot.labels,
            )

            WidgetRowItem(
                taskId = task.id,
                title = task.title,
                meta = if (metaParts.isEmpty()) null else metaParts.joinToString(" · "),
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

    fun parseHexColor(raw: String?): Int? {
        if (raw.isNullOrBlank()) return null
        return try {
            Color.parseColor(raw)
        } catch (_: Exception) {
            null
        }
    }

    private fun defaultLabels(context: Context): WidgetLabels {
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

    private fun formatShortDate(
        ymd: String,
        todayYmd: String,
        tomorrowYmd: String,
        labels: WidgetLabels,
        language: String,
    ): String {
        if (ymd == todayYmd) return labels.dueToday
        if (ymd == tomorrowYmd) return labels.dueTomorrow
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

    private fun formatDeadline(
        dueYmd: String?,
        todayYmd: String,
        tomorrowYmd: String,
        labels: WidgetLabels,
    ): Pair<String?, Boolean> {
        if (dueYmd.isNullOrBlank()) return null to false
        if (dueYmd == todayYmd) return labels.dueToday to true
        if (dueYmd == tomorrowYmd) return labels.dueTomorrow to false
        val diff = daysBetweenYmd(todayYmd, dueYmd) ?: return dueYmd to (dueYmd <= todayYmd)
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
