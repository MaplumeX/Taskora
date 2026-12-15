package app.taskora.mobile.widgets

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.ImageView
import android.widget.ListView
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.util.Locale

/**
 * 小组件来源配置页：添加小组件或长按重新配置时选择 Today / Inbox / Upcoming
 * 或任意活跃 Project / Area / Tag。风格跟随 Things 3 亮/暗主题。
 */
class WidgetConfigActivity : Activity() {

    private sealed class Row {
        data class Section(val title: String) : Row()
        data class Option(
            val config: WidgetConfig,
            val label: String,
            val iconRes: Int,
            val iconColor: Int,
            val selected: Boolean,
        ) : Row()
    }

    private var appWidgetId: Int = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // 用户按返回键时取消添加小组件（Android AppWidget 约定）。
        setResult(RESULT_CANCELED)

        appWidgetId = intent?.extras?.getInt(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }

        WindowCompat.setDecorFitsSystemWindows(window, false)
        setContentView(R.layout.activity_widget_config)

        val snapshot = WidgetQueries.parseSnapshot(WidgetStore.getSnapshotRaw(applicationContext))
        val currentConfig = WidgetStore.getConfig(applicationContext, appWidgetId)
        val isDark = WidgetQueries.isDarkTheme(this, snapshot)

        val bgColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_bg_dark else R.color.widget_bg_light,
        )
        val fgColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_fg_dark else R.color.widget_fg_light,
        )
        val mutedColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_muted_dark else R.color.widget_muted_light,
        )
        val primaryColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_primary_dark else R.color.widget_primary_light,
        )
        val todayColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_today_dark else R.color.widget_today_light,
        )
        val inboxColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_inbox_dark else R.color.widget_inbox_light,
        )
        val upcomingColor = ContextCompat.getColor(
            this,
            if (isDark) R.color.widget_upcoming_dark else R.color.widget_upcoming_light,
        )

        val root = findViewById<View>(R.id.config_root)
        val titleView = findViewById<TextView>(R.id.config_title)
        val listView = findViewById<ListView>(R.id.config_list)

        root.setBackgroundColor(bgColor)
        titleView.setTextColor(fgColor)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !isDark
            isAppearanceLightNavigationBars = !isDark
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        val labels = snapshot?.labels ?: fallbackLabels()
        titleView.text = labels.configureTitle

        val rows = mutableListOf<Row>()
        rows.add(Row.Section(labels.sectionBuckets))
        rows.add(
            Row.Option(
                config = WidgetConfig(kind = "today"),
                label = labels.today,
                iconRes = R.drawable.ic_widget_today,
                iconColor = todayColor,
                selected = currentConfig.kind == "today",
            ),
        )
        rows.add(
            Row.Option(
                config = WidgetConfig(kind = "inbox"),
                label = labels.inbox,
                iconRes = R.drawable.ic_widget_inbox,
                iconColor = inboxColor,
                selected = currentConfig.kind == "inbox",
            ),
        )
        rows.add(
            Row.Option(
                config = WidgetConfig(kind = "upcoming"),
                label = labels.upcoming,
                iconRes = R.drawable.ic_widget_upcoming,
                iconColor = upcomingColor,
                selected = currentConfig.kind == "upcoming",
            ),
        )

        if (snapshot != null) {
            if (snapshot.projects.isNotEmpty()) {
                rows.add(Row.Section(labels.sectionProjects))
                for (project in snapshot.projects) {
                    rows.add(
                        Row.Option(
                            config = WidgetConfig(
                                kind = "project",
                                sourceId = project.id,
                                fallbackTitle = project.title,
                            ),
                            label = project.title,
                            iconRes = R.drawable.ic_widget_project,
                            iconColor = primaryColor,
                            selected = currentConfig.kind == "project" && currentConfig.sourceId == project.id,
                        ),
                    )
                }
            }
            if (snapshot.areas.isNotEmpty()) {
                rows.add(Row.Section(labels.sectionAreas))
                for (area in snapshot.areas) {
                    rows.add(
                        Row.Option(
                            config = WidgetConfig(
                                kind = "area",
                                sourceId = area.id,
                                fallbackTitle = area.title,
                            ),
                            label = area.title,
                            iconRes = R.drawable.ic_widget_area,
                            iconColor = mutedColor,
                            selected = currentConfig.kind == "area" && currentConfig.sourceId == area.id,
                        ),
                    )
                }
            }
            if (snapshot.tags.isNotEmpty()) {
                rows.add(Row.Section(labels.sectionTags))
                for (tag in snapshot.tags) {
                    rows.add(
                        Row.Option(
                            config = WidgetConfig(
                                kind = "tag",
                                sourceId = tag.id,
                                fallbackTitle = tag.title,
                            ),
                            label = tag.title,
                            iconRes = R.drawable.ic_widget_tag,
                            iconColor = WidgetQueries.parseHexColor(tag.color) ?: mutedColor,
                            selected = currentConfig.kind == "tag" && currentConfig.sourceId == tag.id,
                        ),
                    )
                }
            }
        }

        val inflater = LayoutInflater.from(this)
        listView.adapter = object : BaseAdapter() {
            override fun getCount(): Int = rows.size
            override fun getItem(position: Int): Row = rows[position]
            override fun getItemId(position: Int): Long = position.toLong()
            override fun getViewTypeCount(): Int = 2
            override fun getItemViewType(position: Int): Int = when (rows[position]) {
                is Row.Section -> 0
                is Row.Option -> 1
            }

            override fun isEnabled(position: Int): Boolean = rows[position] is Row.Option

            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                return when (val row = rows[position]) {
                    is Row.Section -> {
                        val view = convertView ?: inflater.inflate(R.layout.item_widget_config_section, parent, false)
                        val text = view.findViewById<TextView>(R.id.config_section_title)
                        text.text = row.title
                        text.setTextColor(mutedColor)
                        view
                    }
                    is Row.Option -> {
                        val view = convertView ?: inflater.inflate(R.layout.item_widget_config_option, parent, false)
                        val icon = view.findViewById<ImageView>(R.id.config_option_icon)
                        val label = view.findViewById<TextView>(R.id.config_option_label)
                        val check = view.findViewById<ImageView>(R.id.config_option_check)
                        icon.setImageResource(row.iconRes)
                        icon.setColorFilter(row.iconColor)
                        label.text = row.label
                        label.setTextColor(fgColor)
                        if (row.selected) {
                            check.visibility = View.VISIBLE
                            check.setColorFilter(primaryColor)
                        } else {
                            check.visibility = View.GONE
                        }
                        view
                    }
                }
            }
        }

        listView.setOnItemClickListener { _, _, position, _ ->
            val option = rows.getOrNull(position) as? Row.Option ?: return@setOnItemClickListener
            applySelection(option.config, snapshot)
        }
    }

    private fun applySelection(config: WidgetConfig, snapshot: WidgetSnapshot?) {
        val appContext = applicationContext
        WidgetStore.saveConfig(appContext, appWidgetId, config)
        TaskoraWidgetProvider.updateWidget(
            appContext,
            AppWidgetManager.getInstance(appContext),
            appWidgetId,
        )
        if (snapshot != null) {
            WidgetMidnightAlarm.schedule(appContext, snapshot.timeZone)
        }
        val resultValue = Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
        setResult(RESULT_OK, resultValue)
        finish()
    }

    private fun fallbackLabels(): WidgetLabels {
        val isZh = Locale.getDefault().language.startsWith("zh")
        return if (isZh) {
            WidgetLabels(
                today = "今天",
                inbox = "收件箱",
                upcoming = "计划",
                configureTitle = getString(R.string.widget_config_title),
                sectionBuckets = "视图",
                sectionProjects = "项目",
                sectionAreas = "区域",
                sectionTags = "标签",
            )
        } else {
            WidgetLabels(configureTitle = getString(R.string.widget_config_title))
        }
    }
}
