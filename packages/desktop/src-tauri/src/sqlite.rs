//! Tauri 侧 SQLite — Local Replica 的原生存储（ADR 2026-09-20-local-first-engine）。
//!
//! webview 中的 Engine（`packages/desktop/src/engine/tauri-storage.ts`）
//! 通过 IPC 命令在这条连接上执行 SQL：
//! - `sql_use_db`：按登录用户切换副本文件（多账号隔离）；
//! - `sql_exec`：批量语句（DDL / BEGIN / COMMIT）；
//! - `sql_all`：查询，行以 JSON 对象返回（列为键）；
//! - `sql_run`：写语句，返回受影响行数。
//!
//! 连接按用户惰性打开于应用数据目录的 `taskora-<user>.db`，WAL 模式
//! （登录前不打开任何库；quick-add 不碰 db）。SQLite 文件即用户数据
//! 的可导出载体（数据主权，ADR 2026-09-20-local-first-engine）。状态注册见 `manage_state`，
//! IPC 命令统一在 `lib.rs` 注册。

use rusqlite::types::Value as SqlValue;
use rusqlite::{Connection, DatabaseName, OpenFlags};
use serde::Deserialize;
use serde_json::{Map, Number, Value as Json};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;

/// 旧版单用户库（V2 之前）：首个登录用户迁移继承，之后改名为
/// `taskora.db.legacy`，不再被自动使用（多账号不能互事数据）。
const LEGACY_DB: &str = "taskora.db";
const LEGACY_MIGRATED_DB: &str = "taskora.db.legacy";
const BUSY_TIMEOUT_MS: u64 = 5_000;

/// 当前用户的单条副本连接状态。
struct ConnSlot {
    user: String,
    conn: Option<Connection>,
}

/// 批量写单条语句载荷（`sql_batch`）。
#[derive(Deserialize)]
pub struct SqlStatement {
    pub sql: String,
    #[serde(default)]
    pub params: Vec<Json>,
}

// Dual WAL connections keep concurrent UI reads off the write lock while `sql_write_all`
// preserves read-your-writes inside open write transactions.
// See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
pub struct ReplicaDb {
    dir: PathBuf,
    write: Mutex<ConnSlot>,
    read: Mutex<ConnSlot>,
}

impl ReplicaDb {
    fn new(dir: PathBuf) -> Self {
        ReplicaDb {
            dir,
            write: Mutex::new(ConnSlot {
                user: String::new(),
                conn: None,
            }),
            read: Mutex::new(ConnSlot {
                user: String::new(),
                conn: None,
            }),
        }
    }

    /// 切换到某用户的副本库；重复切换同一用户为 no-op（幂等）。
    /// 锁顺序固定为 write → read，避免死锁；切库前先释放旧句柄，避免 Windows 文件锁冲突。
    fn use_user(&self, user: &str) -> Result<(), String> {
        let mut write = self
            .write
            .lock()
            .map_err(|_| "Replica write db lock failed".to_string())?;
        let mut read = self
            .read
            .lock()
            .map_err(|_| "Replica read db lock failed".to_string())?;
        if write.user == user && read.user == user {
            if let (Some(write_conn), Some(_)) = (write.conn.as_ref(), read.conn.as_ref()) {
                // 连接比 webview 活得久：页面在 BEGIN 与 COMMIT 之间重载（崩溃
                // 恢复、整页刷新）留下的事务没人会再提交。不回滚的话，新 Engine
                // 的每次 BEGIN 都失败，事务外的写落进这个永不提交的事务里。
                // 只有 Engine 装配时调用这里，此刻不可能有它自己的事务。
                if !write_conn.is_autocommit() {
                    write_conn
                        .execute_batch("ROLLBACK")
                        .map_err(|e| format!("failed to roll back abandoned transaction: {e}"))?;
                }
                return Ok(());
            }
        }
        // 先关闭旧连接再打开新库（同一用户异常缺失只读连接时也重建配对连接）。
        read.conn = None;
        write.conn = None;
        let (write_conn, read_conn) = open_user_connections(&self.dir, user)
            .map_err(|e| format!("failed to open replica db: {e}"))?;
        *write = ConnSlot {
            user: user.to_owned(),
            conn: Some(write_conn),
        };
        *read = ConnSlot {
            user: user.to_owned(),
            conn: Some(read_conn),
        };
        Ok(())
    }

    fn with_write_conn<T>(
        &self,
        run: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let slot = self
            .write
            .lock()
            .map_err(|_| "Replica write db lock failed".to_string())?;
        let conn = slot
            .conn
            .as_ref()
            .ok_or_else(|| "Replica db not opened (no signed-in user)".to_string())?;
        run(conn)
    }

    fn with_read_conn<T>(
        &self,
        run: impl FnOnce(&Connection) -> Result<T, String>,
    ) -> Result<T, String> {
        let slot = self
            .read
            .lock()
            .map_err(|_| "Replica read db lock failed".to_string())?;
        let conn = slot
            .conn
            .as_ref()
            .ok_or_else(|| "Replica db not opened (no signed-in user)".to_string())?;
        run(conn)
    }
}

/// user id → 安全文件名片段：只保留 [A-Za-z0-9_-]，其余替换为 '_'。
fn sanitize_user_key(user: &str) -> String {
    user.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

fn open_user_connection(dir: &Path, user: &str) -> Result<Connection, Box<dyn std::error::Error>> {
    std::fs::create_dir_all(dir)?;
    let path = dir.join(format!("taskora-{}.db", sanitize_user_key(user)));
    migrate_legacy_db(dir, &path)?;
    let conn = Connection::open(&path)?;
    conn.busy_timeout(Duration::from_millis(BUSY_TIMEOUT_MS))?;
    conn.pragma_update(Some(DatabaseName::Main), "journal_mode", "WAL")?;
    conn.pragma_update(Some(DatabaseName::Main), "foreign_keys", "ON")?;
    Ok(conn)
}

fn open_user_connections(
    dir: &Path,
    user: &str,
) -> Result<(Connection, Connection), Box<dyn std::error::Error>> {
    let write_conn = open_user_connection(dir, user)?;
    let path = dir.join(format!("taskora-{}.db", sanitize_user_key(user)));
    let read_conn = Connection::open_with_flags(
        &path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    read_conn.busy_timeout(Duration::from_millis(BUSY_TIMEOUT_MS))?;
    Ok((write_conn, read_conn))
}

fn query_all(
    conn: &Connection,
    sql: &str,
    params: Vec<Json>,
) -> Result<Vec<Map<String, Json>>, String> {
    let mut statement = conn.prepare_cached(sql).map_err(|e| e.to_string())?;
    let columns: Vec<String> = statement
        .column_names()
        .iter()
        .map(|name| name.to_string())
        .collect();
    let sql_params: Vec<SqlValue> = params.into_iter().map(json_to_sql).collect();
    let mut rows = statement
        .query(rusqlite::params_from_iter(sql_params.iter()))
        .map_err(|e| e.to_string())?;

    let mut result = Vec::new();
    while let Some(row) = rows.next().map_err(|e| e.to_string())? {
        let mut object = Map::with_capacity(columns.len());
        for (index, name) in columns.iter().enumerate() {
            let value = match row.get_ref(index).map_err(|e| e.to_string())? {
                rusqlite::types::ValueRef::Null => Json::Null,
                rusqlite::types::ValueRef::Integer(i) => Json::Number(Number::from(i)),
                rusqlite::types::ValueRef::Real(f) => {
                    Number::from_f64(f).map(Json::Number).unwrap_or(Json::Null)
                }
                rusqlite::types::ValueRef::Text(t) => {
                    Json::String(String::from_utf8_lossy(t).to_string())
                }
                rusqlite::types::ValueRef::Blob(_) => Json::Null, // 副本不使用 BLOB
            };
            object.insert(name.clone(), value);
        }
        result.push(object);
    }
    Ok(result)
}

fn run_batch_on(conn: &Connection, statements: Vec<SqlStatement>) -> Result<Vec<i64>, String> {
    if statements.is_empty() {
        return Ok(Vec::new());
    }
    let execute_statements = |conn: &Connection, stmts: Vec<SqlStatement>| -> Result<Vec<i64>, String> {
        let mut results = Vec::with_capacity(stmts.len());
        for item in stmts {
            let mut stmt = conn.prepare_cached(&item.sql).map_err(|e| e.to_string())?;
            let sql_params: Vec<SqlValue> = item.params.into_iter().map(json_to_sql).collect();
            let changes = stmt
                .execute(rusqlite::params_from_iter(sql_params.iter()))
                .map_err(|e| e.to_string())?;
            results.push(changes as i64);
        }
        Ok(results)
    };
    if conn.is_autocommit() {
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        let results = execute_statements(&tx, statements)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(results)
    } else {
        execute_statements(conn, statements)
    }
}

/// legacy 一次性迁移：用户库不存在且 `taskora.db` 存在时，复制（含
/// WAL 边车）为该用户库，并把旧主文件改名为 `taskora.db.legacy`，
/// 后续账号不再继承。任一步失败则保留原状（下次重试）。
fn migrate_legacy_db(dir: &Path, user_db: &Path) -> Result<(), Box<dyn std::error::Error>> {
    if user_db.exists() {
        return Ok(());
    }
    let legacy = dir.join(LEGACY_DB);
    if !legacy.exists() {
        return Ok(());
    }
    std::fs::copy(&legacy, user_db)?;
    let wal = dir.join(format!("{LEGACY_DB}-wal"));
    if wal.exists() {
        let _ = std::fs::copy(
            &wal,
            dir.join(format!(
                "{}-wal",
                user_db.file_name().unwrap_or_default().to_string_lossy()
            )),
        );
    }
    std::fs::rename(&legacy, dir.join(LEGACY_MIGRATED_DB))?;
    Ok(())
}

/// 按登录用户切换副本数据库（多账号隔离）。
#[tauri::command(async)]
pub fn sql_use_db(db: tauri::State<ReplicaDb>, user: String) -> Result<(), String> {
    db.use_user(&user)
}

#[tauri::command(async)]
pub fn sql_exec(db: tauri::State<ReplicaDb>, sql: String) -> Result<(), String> {
    db.with_write_conn(|conn| conn.execute_batch(&sql).map_err(|e| e.to_string()))
}

#[tauri::command(async)]
pub fn sql_all(
    db: tauri::State<ReplicaDb>,
    sql: String,
    params: Vec<Json>,
) -> Result<Vec<Map<String, Json>>, String> {
    db.with_read_conn(|conn| query_all(conn, &sql, params))
}

#[tauri::command(async)]
pub fn sql_write_all(
    db: tauri::State<ReplicaDb>,
    sql: String,
    params: Vec<Json>,
) -> Result<Vec<Map<String, Json>>, String> {
    db.with_write_conn(|conn| query_all(conn, &sql, params))
}

#[tauri::command(async)]
pub fn sql_run(db: tauri::State<ReplicaDb>, sql: String, params: Vec<Json>) -> Result<i64, String> {
    db.with_write_conn(|conn| {
        let mut stmt = conn.prepare_cached(&sql).map_err(|e| e.to_string())?;
        let sql_params: Vec<SqlValue> = params.into_iter().map(json_to_sql).collect();
        let changes = stmt
            .execute(rusqlite::params_from_iter(sql_params.iter()))
            .map_err(|e| e.to_string())?;
        Ok(changes as i64)
    })
}

#[tauri::command(async)]
pub fn sql_batch(
    db: tauri::State<ReplicaDb>,
    statements: Vec<SqlStatement>,
) -> Result<Vec<i64>, String> {
    db.with_write_conn(|conn| run_batch_on(conn, statements))
}

fn json_to_sql(value: Json) -> SqlValue {
    match value {
        Json::Null => SqlValue::Null,
        Json::Bool(b) => SqlValue::Integer(if b { 1 } else { 0 }),
        Json::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else {
                n.as_f64().map(SqlValue::Real).unwrap_or(SqlValue::Null)
            }
        }
        Json::String(s) => SqlValue::Text(s),
        // Engine 对复合值（tagIds 等）自行 JSON 序列化后再绑定
        _ => SqlValue::Null,
    }
}

/// 在 setup 阶段注册 ReplicaDb 状态。
///
/// 注意：`tauri::Builder::setup` 与 `invoke_handler` 都是「替换」语义，
/// 逆置的注册会覆盖先前的 —— 因此本模块不再链 Builder，而是在
/// `lib.rs` 的唯一 setup 中调用此函数；IPC 命令也在 `lib.rs` 的唯一
/// `generate_handler!` 列表里注册（与 session 命令同处）。
pub fn manage_state(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data dir: {e}"))?;
    app.manage(ReplicaDb::new(dir));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn opens_a_database_per_user() {
        let dir = dir();
        let conn = open_user_connection(dir.path(), "user-1").unwrap();
        conn.execute_batch("CREATE TABLE t(x)").unwrap();
        drop(conn);
        assert!(dir.path().join("taskora-user-1.db").exists());
        assert!(!dir.path().join("taskora-user-2.db").exists());
        // 另一用户拿到独立空库
        let other = open_user_connection(dir.path(), "user-2").unwrap();
        assert!(other.prepare("SELECT x FROM t").is_err());
    }

    #[test]
    fn migrates_legacy_db_exactly_once() {
        let dir = dir();
        let legacy = Connection::open(dir.path().join(LEGACY_DB)).unwrap();
        legacy
            .execute_batch("CREATE TABLE t(x); INSERT INTO t VALUES (42);")
            .unwrap();
        drop(legacy);

        // 第一个登录的用户继承 legacy 数据
        let conn = open_user_connection(dir.path(), "user-1").unwrap();
        let value: i64 = conn
            .query_row("SELECT x FROM t", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, 42);
        drop(conn);

        // legacy 只迁移一次:原文件改名为 .legacy,不再被自动使用
        assert!(!dir.path().join(LEGACY_DB).exists());
        assert!(dir.path().join(LEGACY_MIGRATED_DB).exists());

        // 第二个账号拿到空库,不继承第一个账号的数据
        let other = open_user_connection(dir.path(), "user-2").unwrap();
        assert!(other.prepare("SELECT x FROM t").is_err());
    }

    #[test]
    fn migration_survives_a_wal_sidecar() {
        let dir = dir();
        let legacy = Connection::open(dir.path().join(LEGACY_DB)).unwrap();
        legacy.pragma_update(None, "journal_mode", "WAL").unwrap();
        legacy
            .execute_batch("CREATE TABLE t(x); INSERT INTO t VALUES (7);")
            .unwrap();
        drop(legacy); // WAL checkpoint happens on drop

        let conn = open_user_connection(dir.path(), "user-1").unwrap();
        let value: i64 = conn
            .query_row("SELECT x FROM t", [], |row| row.get(0))
            .unwrap();
        assert_eq!(value, 7);
    }

    #[test]
    fn reusing_the_connection_rolls_back_an_abandoned_transaction() {
        let dir = dir();
        let db = ReplicaDb::new(dir.path().to_path_buf());
        db.use_user("user-1").unwrap();
        db.with_write_conn(|conn| {
            conn.execute_batch("CREATE TABLE t(x); BEGIN; INSERT INTO t VALUES (1);")
                .map_err(|e| e.to_string())
        })
        .unwrap();

        // 页面重载后新 Engine 重新选库：遗留事务被回滚，新事务能开始
        db.use_user("user-1").unwrap();
        db.with_write_conn(|conn| {
            assert!(conn.is_autocommit());
            let count: i64 = conn
                .query_row("SELECT COUNT(*) FROM t", [], |row| row.get(0))
                .unwrap();
            assert_eq!(count, 0);
            conn.execute_batch("BEGIN; COMMIT;")
                .map_err(|e| e.to_string())
        })
        .unwrap();
    }

    #[test]
    fn wal_read_connection_sees_committed_snapshot_without_blocking_on_open_write_tx() {
        let dir = dir();
        let db = ReplicaDb::new(dir.path().to_path_buf());
        db.use_user("user-1").unwrap();
        db.with_write_conn(|conn| {
            conn.execute_batch("CREATE TABLE t(id TEXT PRIMARY KEY, v INTEGER); INSERT INTO t VALUES ('a', 1);")
                .map_err(|e| e.to_string())
        })
        .unwrap();

        // 写连接持事务未提交时，读连接可读到旧快照且不争写锁；写连接内读可见未提交行
        db.with_write_conn(|write_conn| {
            write_conn
                .execute_batch("BEGIN; INSERT INTO t VALUES ('b', 2);")
                .map_err(|e| e.to_string())?;
            let read_rows = db.with_read_conn(|read_conn| {
                query_all(read_conn, "SELECT id, v FROM t ORDER BY id", vec![])
            })?;
            assert_eq!(read_rows.len(), 1);
            let write_rows = query_all(write_conn, "SELECT id, v FROM t ORDER BY id", vec![])?;
            assert_eq!(write_rows.len(), 2);
            write_conn.execute_batch("COMMIT").map_err(|e| e.to_string())
        })
        .unwrap();

        let after_commit = db
            .with_read_conn(|read_conn| {
                query_all(read_conn, "SELECT id, v FROM t ORDER BY id", vec![])
            })
            .unwrap();
        assert_eq!(after_commit.len(), 2);
    }

    #[test]
    fn sql_batch_commits_atomically_and_rolls_back_on_error() {
        let dir = dir();
        let db = ReplicaDb::new(dir.path().to_path_buf());
        db.use_user("user-1").unwrap();
        db.with_write_conn(|conn| {
            conn.execute_batch("CREATE TABLE t(id TEXT PRIMARY KEY, v INTEGER);")
                .map_err(|e| e.to_string())
        })
        .unwrap();

        let changes = db
            .with_write_conn(|conn| {
                run_batch_on(
                    conn,
                    vec![
                        SqlStatement {
                            sql: "INSERT INTO t VALUES (?, ?)".into(),
                            params: vec![Json::String("a".into()), Json::Number(1.into())],
                        },
                        SqlStatement {
                            sql: "INSERT INTO t VALUES (?, ?)".into(),
                            params: vec![Json::String("b".into()), Json::Number(2.into())],
                        },
                    ],
                )
            })
            .unwrap();
        assert_eq!(changes, vec![1, 1]);

        // 主键冲突时整批回滚，第一条写入也不得残留
        let err = db
            .with_write_conn(|conn| {
                run_batch_on(
                    conn,
                    vec![
                        SqlStatement {
                            sql: "INSERT INTO t VALUES (?, ?)".into(),
                            params: vec![Json::String("c".into()), Json::Number(3.into())],
                        },
                        SqlStatement {
                            sql: "INSERT INTO t VALUES (?, ?)".into(),
                            params: vec![Json::String("a".into()), Json::Number(9.into())],
                        },
                    ],
                )
            })
            .unwrap_err();
        assert!(err.contains("UNIQUE"));

        let rows = db
            .with_read_conn(|conn| query_all(conn, "SELECT id FROM t ORDER BY id", vec![]))
            .unwrap();
        assert_eq!(rows.len(), 2);
    }

    #[test]
    fn sanitizes_unsafe_user_ids_into_safe_file_names() {
        let dir = dir();
        let conn = open_user_connection(dir.path(), "../evil/id").unwrap();
        drop(conn);
        // 只有 [A-Za-z0-9_-] 保留，其余（含路径分隔符与点）替换为 '_'
        assert!(dir.path().join("taskora-___evil_id.db").exists());
    }
}
