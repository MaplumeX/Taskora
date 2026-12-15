const COMMANDS: &[&str] = &[
    "sync_snapshot",
    "clear_snapshot",
    "take_pending_completions",
    "take_launch_action",
    "register_listener",
    "remove_listener",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
