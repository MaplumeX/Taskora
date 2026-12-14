# ADR: Android Keystore session token storage

Status: archived
Archived: 2026-12-14

## Problem

> Status: superseded by [the Android plaintext session storage fallback](../../implemented/architecture/2026-09-22-android-session-storage-plaintext.md)（真机登录崩溃且无法定位，退回应用私有目录明文存储）。

移动端登录令牌不能明文落盘：root 设备、备份提取都能读到应用私有目录，需要对齐桌面端 [the Windows DPAPI session file decision](../../implemented/architecture/2026-09-15-windows-dpapi-session-file.md) 的威胁模型——设备越权读取文件也应不可解密。

## Decision

用 Android Keystore 生成不可导出的 AES 密钥加密令牌后写入应用私有目录，解锁在 Rust 侧经 JNI 完成。

## Alternatives considered

- **仅靠 `/data/data` 沙箱**：root / 备份提取面前明文裸奔。
- **社区 secure-storage 插件**：引入不可控依赖做同一件事。

## Consequences

该方案在首个真机版本上因 JNI 路径崩溃且当时无 USB 调试条件定位根因，已由 [the Android plaintext session storage fallback](../../implemented/architecture/2026-09-22-android-session-storage-plaintext.md) 取代。
