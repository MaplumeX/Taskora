//! Taskora 安卓桌面小组件本地插件。
//!
//! 可配置列表小组件（Today / Inbox / Upcoming / Project / Area / Tag）：
//! JS 侧把本地副本的活动快照写入原生 SharedPreferences 并触发刷新；用户在
//! 桌面上勾选完成时原生即时更新视图、入队并经后台凭据直达 Sync Hub，App
//! 启动或存活时再由 JS 消费未送达条目；点击标题或任务行经 Intent 定位到对应视图或任务。

use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

#[cfg(mobile)]
use tauri::plugin::PluginHandle;

#[cfg(target_os = "android")]
const PLUGIN_IDENTIFIER: &str = "app.taskora.mobile.widgets";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSnapshotArgs {
    /// JS 侧序列化的 WidgetSnapshot JSON。
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingWidgetCompletion {
    pub task_id: String,
    pub tapped_at: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[cfg_attr(desktop, allow(dead_code))]
struct PendingCompletionsResponse {
    items: Vec<PendingWidgetCompletion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetLaunchAction {
    /// `'navigate'`（跳到指定路由）或 `'reveal'`（定位并展开指定任务）。
    pub kind: String,
    /// 路由路径或任务 id。
    pub target: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[cfg_attr(desktop, allow(dead_code))]
struct LaunchActionResponse {
    kind: Option<String>,
    target: Option<String>,
}

/// 桌面小组件的原生侧句柄。
pub struct Widgets<R: Runtime> {
    #[cfg(mobile)]
    handle: PluginHandle<R>,
    #[cfg(desktop)]
    _marker: std::marker::PhantomData<fn() -> R>,
}

impl<R: Runtime> Widgets<R> {
    pub fn sync_snapshot(&self, args: SyncSnapshotArgs) -> Result<(), String> {
        #[cfg(mobile)]
        {
            self.handle
                .run_mobile_plugin::<()>("syncSnapshot", args)
                .map_err(|e| e.to_string())
        }
        #[cfg(desktop)]
        {
            let _ = args;
            Ok(())
        }
    }

    pub fn clear_snapshot(&self) -> Result<(), String> {
        #[cfg(mobile)]
        {
            self.handle
                .run_mobile_plugin::<()>("clearSnapshot", ())
                .map_err(|e| e.to_string())
        }
        #[cfg(desktop)]
        {
            Ok(())
        }
    }

    pub fn take_pending_completions(&self) -> Result<Vec<PendingWidgetCompletion>, String> {
        #[cfg(mobile)]
        {
            self.handle
                .run_mobile_plugin::<PendingCompletionsResponse>("takePendingCompletions", ())
                .map(|r| r.items)
                .map_err(|e| e.to_string())
        }
        #[cfg(desktop)]
        {
            Ok(Vec::new())
        }
    }

    pub fn take_launch_action(&self) -> Result<Option<WidgetLaunchAction>, String> {
        #[cfg(mobile)]
        {
            self.handle
                .run_mobile_plugin::<LaunchActionResponse>("takeLaunchAction", ())
                .map(|r| match (r.kind, r.target) {
                    (Some(kind), Some(target)) if !kind.is_empty() && !target.is_empty() => {
                        Some(WidgetLaunchAction { kind, target })
                    }
                    _ => None,
                })
                .map_err(|e| e.to_string())
        }
        #[cfg(desktop)]
        {
            Ok(None)
        }
    }
}

pub trait WidgetsExt<R: Runtime> {
    fn widgets(&self) -> &Widgets<R>;
}

impl<R: Runtime, T: Manager<R>> WidgetsExt<R> for T {
    fn widgets(&self) -> &Widgets<R> {
        self.state::<Widgets<R>>().inner()
    }
}

#[tauri::command]
async fn sync_snapshot<R: Runtime>(
    app: tauri::AppHandle<R>,
    args: SyncSnapshotArgs,
) -> Result<(), String> {
    app.widgets().sync_snapshot(args)
}

#[tauri::command]
async fn clear_snapshot<R: Runtime>(app: tauri::AppHandle<R>) -> Result<(), String> {
    app.widgets().clear_snapshot()
}

#[tauri::command]
async fn take_pending_completions<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<PendingWidgetCompletion>, String> {
    app.widgets().take_pending_completions()
}

#[tauri::command]
async fn take_launch_action<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<WidgetLaunchAction>, String> {
    app.widgets().take_launch_action()
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("widgets")
        .invoke_handler(tauri::generate_handler![
            sync_snapshot,
            clear_snapshot,
            take_pending_completions,
            take_launch_action
        ])
        .setup(|app, _api| {
            #[cfg(target_os = "android")]
            let handle = _api.register_android_plugin(PLUGIN_IDENTIFIER, "WidgetsPlugin")?;

            #[cfg(mobile)]
            app.manage(Widgets { handle });
            #[cfg(desktop)]
            app.manage(Widgets::<R> {
                _marker: std::marker::PhantomData,
            });

            Ok(())
        })
        .build()
}
