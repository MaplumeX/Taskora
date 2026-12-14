# ADR: Tauri v2 mobile for Android

Status: implemented

## Problem

需要为 Android 提供具备全量 Local Replica 能力的移动端客户端，同时最大化复用现有 `@taskora/ui`、`@taskora/engine` 与桌面端 Rust SQLite 适配层。

## Decision

移动端选型 Tauri v2（Android 独占，iOS 不做）。`@taskora/ui` 页面与 `@taskora/engine`（纯 TS + 窄 `SqlStorage` SQL 接口）直接复用，desktop 的 rusqlite Rust command 适配器可原样搬入 Android 工程——移动端是第三个薄壳而非新 App。

## Alternatives considered

- **React Native / Expo**：UI 层全部重写、`@taskora/ui` 作废、SQLite 需换存储栈。
- **Flutter**：engine 需 FFI 或移植，共享成本最高。
- **PWA**：无常驻入口，且网页端 REST 优先不满足全量 Local Replica。

## Consequences

- Tauri 移动生态较年轻，原生能力（通知、分享目标等）需自写 Rust/Kotlin 胶水——初版范围明确不包含这些。
