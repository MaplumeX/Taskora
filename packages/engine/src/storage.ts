/**
 * 存储接口抽象 — Engine 不绑定具体存储实现（ADR 2026-09-20-local-first-engine）。
 *
 * V1 交付 SQLite 一条路径：
 * - 桌面端：Tauri 侧 rusqlite 适配器（IPC，异步）；
 * - Node / 测试：node:sqlite 适配器（`@taskora/engine/node`）；
 * - Web（WASM + OPFS）为后续阶段预留。
 *
 * 接口刻意窄化为「带位置参数的 SQL」且全异步：任意能执行 SQLite
 * 语句的后端（本进程、Tauri IPC）都可实现。
 */

export interface SqlRow {
  [column: string]: unknown;
}

export interface SqlStatement {
  sql: string;
  params?: unknown[];
}

export interface SqlStorage {
  /**
   * 读连接是否与写连接隔离（如 Tauri WAL 读写双连接）：为 true 时公共读走
   * 独立只读连接，无需经 LocalReplica.readGate 等待写事务结束。
   */
  readonly supportsConcurrentReads?: boolean;
  /** 执行一条（或多条分号分隔的）语句，无返回行。 */
  exec(sql: string): Promise<void>;
  /** 查询返回行（对象形式，列为键）；事务外读优先走只读连接。 */
  all<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<T[]>;
  /**
   * 绑定写连接的查询（仅 LocalReplica.tx() 事务体内使用，保证读到未提交写）。
   * 单连接存储可省略，自动退回 `all()`。
   */
  writeAll?<T extends SqlRow = SqlRow>(sql: string, params?: unknown[]): Promise<T[]>;
  /** 执行写语句，返回受影响行数。 */
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  /**
   * 单次 IPC/worker 往返在原生事务内原子执行多条写语句（失败整批回滚），
   * 返回每条语句的受影响行数。未实现时由 `executeBatch` 退回逐条执行。
   */
  runBatch?(statements: readonly SqlStatement[]): Promise<number[]>;
  close(): Promise<void>;
}

/** 事务内读：优先走写连接，避免 WAL 只读连接读不到当前未提交写。 */
export function writeConnAll<T extends SqlRow = SqlRow>(
  storage: SqlStorage,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return storage.writeAll ? storage.writeAll<T>(sql, params) : storage.all<T>(sql, params);
}

/** 原子批量写：优先走 storage.runBatch 单次往返，否则退回 inTransaction 逐条执行。 */
export async function executeBatch(
  storage: SqlStorage,
  statements: readonly SqlStatement[],
): Promise<number[]> {
  if (statements.length === 0) return [];
  if (storage.runBatch) return storage.runBatch(statements);
  return inTransaction(storage, async () => {
    const changes: number[] = [];
    for (const statement of statements) {
      const result = await storage.run(statement.sql, statement.params ?? []);
      changes.push(result.changes);
    }
    return changes;
  });
}

/** 事务辅助：异常自动回滚。 */
export async function inTransaction<T>(storage: SqlStorage, fn: () => Promise<T>): Promise<T> {
  await storage.exec('BEGIN');
  try {
    const result = await fn();
    await storage.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      await storage.exec('ROLLBACK');
    } catch {
      // 回滚失败时保留原始异常
    }
    throw error;
  }
}
