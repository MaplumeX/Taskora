/**
 * Local Replica（本地副本）— 每台设备持有的该用户全量数据镜像，
 * UI 读写的直接对象（CONTEXT.md「引擎与同步」）。不可视为可随时丢弃
 * 的缓存：断网时它是 Outbox 中未同步编辑的唯一载体。
 *
 * 职责：
 * - 实体行的存取（SQLite schema 见 entities.ts）；
 * - 本地写：字段打 HLC 时间戳、落库、进 Outbox（可合并同类 pending）；
 * - 远端写：按字段级 LWW 合并拉取的变更（同 hub 的合并器）；
 * - Compact Event：物理移除实体行；
 * - 快照重建（bootstrap）：分页暂存、整表替换、保留未同步 Outbox；
 * - 归档裁剪与 Compact 登记过期（local-first-v3 issue 08）；
 * - 变更通知：任何本地/应用远端写都推进版本号、通知订阅者。
 *
 * 存储接口为异步（Tauri IPC 场景），方法均返回 Promise。
 */

import { ProjectStatus, SETTLED_TASK_STATUSES } from '@taskora/shared';

import {
  COMPACT_NULL_REFS,
  DELETE_CASCADES,
  entityDef,
  entityTableDdl,
  isSyncEntity,
  isTaskChildEntity,
  SYNC_ENTITIES,
  TASK_CHILD_ENTITIES,
  type FieldDef,
  type SyncEntity,
  type WireRow,
} from './entities';
import { compareHlc, HybridClock, isLegacyFractionalHlc } from './hlc';
import { migrateReplica } from './migrations';
import { mergeEntityState, type EntityMergeState, type FieldWrite } from './merger';
import type { DeleteRequest, HubChange, OutboxEvent, SnapshotEntry } from './protocol';
import {
  executeBatch,
  inTransaction,
  writeConnAll,
  type SqlRow,
  type SqlStatement,
  type SqlStorage,
} from './storage';

/** 后台同步 / 快照写入的单片大小：在片间让出写队列，本地用户写可立即插队。 */
const SYNC_CHUNK_SIZE = 200;
/** SQL IN 子句分片上限，避免触发 SQLite 参数个数限制。 */
const SQL_IN_CHUNK = 500;

type WritePriority = 'high' | 'normal';

/** bootstrap 暂存表（与实体表同列）。 */
function stageTable(entity: SyncEntity): string {
  return `_stage_${entityDef(entity).table}`;
}

/** 一次归档裁剪事务最多删除的任务数（事务短、SQL 参数个数有界）。 */
const PRUNE_CHUNK = 500;

/** 待补齐子实体（Subtask / Attachment）的回到副本的归档任务（_engine_meta 键）。 */
const BACKFILL_META_KEY = 'archiveBackfill';

/** 小数墙钟时间戳的一次性修复已完成（_engine_meta 键，见 repairFractionalClocks）。 */
const CLOCK_REPAIR_META_KEY = 'fractionalClockRepair';

/** 修复重推的实体顺序：被引用者在前。 */
const REPAIR_ORDER: SyncEntity[] = [
  'tag',
  'area',
  'project',
  'project-heading',
  'task',
  'subtask',
  'attachment',
  'smart-list',
];

export interface ReplicaRow {
  id: string;
  fields: WireRow;
  /** ListOptions.clocksOf 各字段的 HLC 时间戳（该字段从未写过为 null）。 */
  clocks?: Record<string, string | null>;
}

/**
 * list 的 SQL 预过滤条件（按字段）：相等、IS NULL（null）、IS NOT NULL
 * （{ notNull: true }）、IN（{ in: [...] }）。字段名按实体定义白名单校验，
 * JSON 字段不可用。调用方用它先筛掉明显无关的行（如只增不减的 Logbook），
 * 精确的视图语义仍由调用方在 JS 里判定。
 */
export type ListWhereValue =
  | string
  | number
  | null
  | { notNull: true }
  | { nonEmptyJsonArray: true }
  | { in: Array<string | number> };
export type ListWhere = Record<string, ListWhereValue>;

export interface ListOptions {
  where?: ListWhere;
  /** 只取按列表序的前 N 行（如取首行位次）。 */
  limit?: number;
  /**
   * 同时取出这些字段的 HLC 时间戳（ReplicaRow.clocks），用于推导「字段何时
   * 被写」（如 New in Today）。SQL 内只抽这几个键，不传整列 clocks。
   */
  clocksOf?: readonly string[];
}

/**
 * 变更通知载荷：来源 + 涉及实体。bootstrap 整表重建时 entities 缺省
 * （表示全部）。UI 据此选择失效粒度，并区分「本地写需要防抖同步」
 * 与「远端写应用后无需再拉」。
 *
 * ids：已知的变更行 id（按实体）。entities 里有、ids 里没有的实体表示
 * 「行未知」（级联删除、引用清理波及的行），按整个实体变更处理。响应式
 * 查询据此只重跑真正受影响的单行查询（local-first-v3 issue 06）。
 */
export interface EngineChange {
  origin: 'local' | 'remote' | 'bootstrap';
  entities?: SyncEntity[];
  ids?: Partial<Record<SyncEntity, string[]>>;
}

/** 变更行登记：已知 id 的实体与行未知的实体（后者覆盖前者）。 */
class ChangedRows {
  readonly entities = new Set<SyncEntity>();
  private readonly known = new Map<SyncEntity, Set<string>>();
  private readonly unknown = new Set<SyncEntity>();

  rows(entity: SyncEntity, ids: Iterable<string>): void {
    this.entities.add(entity);
    const set = this.known.get(entity) ?? new Set<string>();
    for (const id of ids) set.add(id);
    this.known.set(entity, set);
  }

  whole(entity: SyncEntity): void {
    this.entities.add(entity);
    this.unknown.add(entity);
  }

  toChange(origin: 'local' | 'remote'): EngineChange {
    const ids: Partial<Record<SyncEntity, string[]>> = {};
    for (const [entity, set] of this.known) {
      if (!this.unknown.has(entity)) ids[entity] = [...set];
    }
    return { origin, entities: [...this.entities], ids };
  }
}

/**
 * 写入值归一化：与 hub 侧落库口径对齐——tagIds 经关系表读回时排序。
 * 设备本地值与 hub 合并态保持逐字段一致，自身回声在 LWW 平局
 * （时钟持平、保留本地）下不会留下两端口径分叉。
 */
function normalizeWriteValue(field: FieldDef, value: unknown): unknown {
  if ((field.name === 'tagIds' || field.name === 'blockedByIds') && Array.isArray(value)) {
    return [...new Set(value.filter((item): item is string => typeof item === 'string'))].sort();
  }
  return value;
}

/** Outbox 条目：普通字段写，或设备发起的 Delete Request（ADR 2026-09-20-device-initiated-delete-requests）。 */
export type OutboxEntry =
  | { rowId: number; revision: number; kind: 'write'; event: OutboxEvent }
  | { rowId: number; revision: number; kind: 'delete'; entity: SyncEntity; id: string };

export interface LocalReplicaOptions {
  deviceId: string;
  clock?: HybridClock;
  /** id 生成器（测试确定性）。 */
  generateId?: () => string;
  /** 墙钟（毫秒；Compact 登记时刻，测试确定性）。 */
  now?: () => number;
}

/** 位次列名（拼进 SQL，只接受实体注册表里的非 JSON 字段）。 */
function positionColumn(entity: SyncEntity, field: string): string {
  const def = entityDef(entity);
  if (!def.fields.some((candidate) => candidate.name === field && !candidate.json)) {
    throw new Error(`positionKeys: ${entity} 没有位次字段 ${field}`);
  }
  return field;
}

export class LocalReplica {
  private readonly clock: HybridClock;
  private readonly generateId: () => string;
  private listeners = new Set<(change: EngineChange) => void>();
  private changeVersion = 0;
  /**
   * Compact 登记（ADR 2026-09-20-device-initiated-delete-requests）：已被 compact 的实体 id。迟到的远端字段
   * 变更到达这些 id 时被静默丢弃（Compact 永久获胜，副本与 hub 同规则）。
   * 内存集合是 `_compacted` 表的读缓存：必须跨会话持久——否则重启后
   * Repeat 派生会复用已死的确定性 id，本地建出 hub 永远丢弃的幽灵行。
   * 只有 id，不是墓碑。
   */
  private readonly compacted = new Set<string>();
  // Two-level write queue lets interactive local edits preempt background sync chunks.
  // See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
  private readonly highWriteQueue: Array<() => void> = [];
  private readonly normalWriteQueue: Array<() => void> = [];
  private writeRunning = false;
  /**
   * 进行中的写事务。单连接存储（如 Web OPFS）下事务外的读会读到事务中间态，
   * 公共读须等它结束；具备独立 WAL 只读连接（`supportsConcurrentReads`）时跳过。
   */
  private activeTx: Promise<void> | null = null;
  /**
   * HLC 前进后尚未落库。由 tx() 在提交前写入 _engine_meta——与用到这些
   * 时间戳的行同事务，跨会话时间戳不回退（否则同设备可能发出重复时间戳）。
   * 以前是事务外 fire-and-forget，可能插进别的事务或在崩溃时丢失。
   */
  private clockDirty = false;
  /** 进行中的 bootstrap 是否把各页直接写进副本（新设备，见 beginBootstrap）。 */
  private bootstrapLive = false;

  constructor(
    private readonly storage: SqlStorage,
    private readonly options: LocalReplicaOptions,
  ) {
    this.clock = options.clock ?? new HybridClock(options.deviceId);
    this.generateId = options.generateId ?? (() => globalThis.crypto.randomUUID());
  }

  // ---------- 生命周期 ----------

  /** 建表 + 恢复持久化的 HLC 状态；device id 落 meta（设备身份存于
   * Local Replica，ADR 2026-09-20-local-first-engine：决胜与审计有稳定主体）。 */
  async init(): Promise<void> {
    // schema 版本与迁移（local-first-v3 issue 03）：新建、升级旧库，
    // 或拒绝打开更新版本写入的副本（ReplicaSchemaTooNewError）。
    await migrateReplica(this.storage);
    await this.metaSet('deviceId', this.options.deviceId);
    await this.reloadCompacted();
    const offset = Number(await this.metaGet('wallOffset'));
    if (Number.isFinite(offset)) this.clock.setWallOffset(offset);
    const saved = await this.metaGet('hlc');
    if (saved) {
      const state = JSON.parse(saved) as { wallMs: number; counter: number };
      this.clock.restoreState(state);
    }
  }

  /**
   * 一次性修复旧版小数墙钟时间戳（`1790857242098.5:…`，字典序压过一切正常
   * 时间戳）造成的分叉：hub 与各副本曾按字典序裁决，比它真正更新的写被
   * 丢弃——典型是新建任务（create 恰好带小数时间戳）之后输入的标题，本机
   * 可见，hub 与其他设备仍为空。
   *
   * 带这类时间戳的行按原时钟整行进 Outbox（不重新打时间戳），由按数值
   * 裁决的 hub（协议 3）接受当初被丢弃的写；游标归零，随后的 pull 走
   * bootstrap，本机当初丢弃的远端写也一并收回。只做一次；返回是否有行
   * 需要重推。
   */
  async repairFractionalClocks(): Promise<boolean> {
    return this.serialized(() => this.repairFractionalClocksInternal(), 'normal');
  }

  private async repairFractionalClocksInternal(): Promise<boolean> {
    if (await this.metaGetWrite(CLOCK_REPAIR_META_KEY)) return false;
    return this.tx(async () => {
      let repaired = 0;
      for (const entity of REPAIR_ORDER) {
        const rows = await this.writeAll<Record<string, unknown>>(
          `SELECT * FROM ${entityDef(entity).table} WHERE clocks LIKE '%.%'`,
        );
        for (const row of rows) {
          const state = this.rowToState(entity, row);
          if (!Object.values(state.clocks).some(isLegacyFractionalHlc)) continue;
          const writes: Record<string, FieldWrite> = {};
          for (const [field, hlc] of Object.entries(state.clocks)) {
            writes[field] = { value: state.fields[field] ?? null, hlc };
          }
          await this.appendOutbox(entity, row.id as string, writes);
          repaired += 1;
        }
      }
      if (repaired > 0) await this.metaSet('syncCursor', '0');
      await this.metaSet(CLOCK_REPAIR_META_KEY, '1');
      return repaired > 0;
    });
  }

  /**
   * 副本迁移之后的一次性 bootstrap：迁移留下的标记（key）存在时清除它并
   * 把游标归零，随后的 pull 走 bootstrap。只在 hub 已实现对应协议时调用——
   * 嵌套 Tag（10 → 11）要协议 5，旧 hub 的快照还是 tag-group；Attachment
   * （11 → 12）要协议 6，旧 hub 没有附件可取；Start（14 → 15）要协议 7，
   * 旧 hub 的快照还是 bucket / scheduledType。返回是否需要重取。
   */
  async consumeResync(key: string): Promise<boolean> {
    return this.serialized(async () => {
      if (!(await this.metaGetWrite(key))) return false;
      return this.tx(async () => {
        await this.storage.run('DELETE FROM _engine_meta WHERE key = ?', [key]);
        await this.metaSet('syncCursor', '0');
        return true;
      });
    }, 'normal');
  }

  get deviceId(): string {
    return this.options.deviceId;
  }

  /** 未校准的系统时钟读数（Engine 测量校准偏移用）。 */
  rawWallMs(): number {
    return this.clock.rawWallMs();
  }

  /**
   * 按 hub 回报的服务器时间校准 HLC 墙钟。偏移持久化：离线重启后仍用
   * 最后一次校准值。变化不足 1 秒的抖动不落库。
   */
  async calibrateWall(offsetMs: number): Promise<void> {
    const previous = this.clock.getWallOffset();
    this.clock.setWallOffset(offsetMs);
    if (Math.abs(offsetMs - previous) >= 1000) {
      await this.metaSet('wallOffset', String(Math.round(offsetMs)));
    }
  }

  async getCursor(): Promise<number> {
    await this.readGate();
    return Number((await this.metaGet('syncCursor')) ?? '0');
  }

  async setCursor(seq: number): Promise<void> {
    await this.serialized(() => this.metaSet('syncCursor', String(seq)), 'normal');
  }

  /** 订阅数据变更；返回退订函数。 */
  onChange(listener: (change: EngineChange) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** 串行执行一个写任务：high（本地交互写）永远优先于 normal（后台同步/维护）。 */
  private serialized<T>(fn: () => Promise<T>, priority: WritePriority = 'high'): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.writeRunning = true;
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            this.writeRunning = false;
            this.drainWriteQueue();
          });
      };
      if (!this.writeRunning && this.highWriteQueue.length === 0 && this.normalWriteQueue.length === 0) {
        start();
        return;
      }
      (priority === 'high' ? this.highWriteQueue : this.normalWriteQueue).push(start);
    });
  }

  private drainWriteQueue(): void {
    const next = this.highWriteQueue.shift() ?? this.normalWriteQueue.shift();
    if (next) next();
  }

  /** 写连接读：事务体内与写前状态检查必须走写连接，防止 WAL 只读连接漏看未提交写。 */
  private writeAll<T extends SqlRow = SqlRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    return writeConnAll<T>(this.storage, sql, params);
  }

  /** 写事务：inTransaction + 标记进行中（单连接存储的公共读据此等待）。 */
  private async tx<T>(fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    this.activeTx = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      return await inTransaction(this.storage, async () => {
        const result = await fn();
        if (this.clockDirty) {
          await this.metaSet('hlc', JSON.stringify(this.clock.getState()));
          this.clockDirty = false;
        }
        return result;
      });
    } finally {
      this.activeTx = null;
      release();
    }
  }

  /** 单次往返原子批量写（附带 HLC 持久化）；单连接存储自动标记 activeTx。 */
  private async runBatchTx(statements: readonly SqlStatement[]): Promise<number[]> {
    const list = [...statements];
    if (this.clockDirty) {
      list.push(this.metaSetStmt('hlc', JSON.stringify(this.clock.getState())));
    }
    if (list.length === 0) return [];
    let release!: () => void;
    this.activeTx = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const changes = await executeBatch(this.storage, list);
      this.clockDirty = false;
      return changes;
    } finally {
      this.activeTx = null;
      release();
    }
  }

  private async readGate(): Promise<void> {
    if (this.storage.supportsConcurrentReads) return;
    while (this.activeTx) await this.activeTx;
  }

  private notifyChanged(change: EngineChange): void {
    this.changeVersion += 1;
    for (const listener of [...this.listeners]) {
      try {
        listener(change);
      } catch {
        // 订阅者异常不得破坏写路径
      }
    }
  }

  // ---------- 读 ----------

  /** 实体合并态（字段 + 时钟），不存在返回 null。 */
  async get(entity: SyncEntity, id: string): Promise<EntityMergeState | null> {
    await this.readGate();
    return this.getRaw(entity, id);
  }

  /** 不经读闸的 get（仅供写事务体内部使用，固定走写连接）。 */
  private async getRaw(entity: SyncEntity, id: string): Promise<EntityMergeState | null> {
    const def = entityDef(entity);
    const rows = await this.writeAll<Record<string, unknown>>(
      `SELECT * FROM ${def.table} WHERE id = ?`,
      [id],
    );
    return rows[0] ? this.rowToState(entity, rows[0]) : null;
  }

  /** 批量按 id 取当前合并态（写连接读，用于 updateMany / applyRemoteBatch 预取）。 */
  private async getManyRaw(
    entity: SyncEntity,
    ids: readonly string[],
  ): Promise<Map<string, EntityMergeState>> {
    const map = new Map<string, EntityMergeState>();
    if (ids.length === 0) return map;
    const def = entityDef(entity);
    const unique = [...new Set(ids)];
    for (let offset = 0; offset < unique.length; offset += SQL_IN_CHUNK) {
      const slice = unique.slice(offset, offset + SQL_IN_CHUNK);
      const rows = await this.writeAll<Record<string, unknown>>(
        `SELECT * FROM ${def.table} WHERE id IN (${slice.map(() => '?').join(', ')})`,
        slice,
      );
      for (const row of rows) {
        map.set(row.id as string, this.rowToState(entity, row));
      }
    }
    return map;
  }

  /** 全量实体行（UI 查询面），按 Position 排序。 */
  async list(entity: SyncEntity, options: ListOptions = {}): Promise<ReplicaRow[]> {
    await this.readGate();
    const def = entityDef(entity);
    // 与 domain sortByEffectivePosition 同口径：空 Position 排最前（防御）
    const order = 'ORDER BY position ASC, id ASC';
    const conditions: string[] = [];
    const params: unknown[] = [];
    for (const [name, value] of Object.entries(options.where ?? {})) {
      const field = name === 'id' ? null : def.fields.find((candidate) => candidate.name === name);
      if (value !== null && typeof value === 'object' && 'nonEmptyJsonArray' in value) {
        if (!field || !field.json) {
          throw new Error(`list: ${entity} 的 ${name} 不是 JSON 字段`);
        }
        conditions.push(`${name} IS NOT NULL AND ${name} != '[]' AND ${name} != 'null'`);
        continue;
      }
      if (name !== 'id' && (!field || field.json)) {
        throw new Error(`list: ${entity} 不支持按 ${name} 过滤`);
      }
      if (value === null) {
        conditions.push(`${name} IS NULL`);
      } else if (typeof value === 'object' && 'notNull' in value) {
        conditions.push(`${name} IS NOT NULL`);
      } else if (typeof value === 'object') {
        if (value.in.length === 0) return [];
        conditions.push(`${name} IN (${value.in.map(() => '?').join(', ')})`);
        params.push(...value.in);
      } else {
        conditions.push(`${name} = ?`);
        params.push(value);
      }
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit =
      options.limit !== undefined ? `LIMIT ${Math.max(0, Math.floor(options.limit))}` : '';
    // 不取 clocks 列：UI 用不到，整表 JSON 经 IPC 传输再丢弃是纯浪费；
    // 需要某些字段的时钟时只在 SQL 内抽出那几个键。
    const clocksOf = options.clocksOf ?? [];
    for (const name of clocksOf) {
      if (!def.fields.some((field) => field.name === name)) {
        throw new Error(`list: ${entity} 没有字段 ${name}`);
      }
    }
    const columns = [
      'id',
      ...def.fields.map((field) => field.name),
      ...clocksOf.map((name, i) => `json_extract(clocks, '$.${name}') AS _clock${i}`),
    ].join(', ');
    const rows = await this.storage.all<Record<string, unknown>>(
      `SELECT ${columns} FROM ${def.table} ${where} ${order} ${limit}`,
      params,
    );
    return rows.map((row) => {
      const { id, ...rest } = row;
      const clocks: Record<string, string | null> = {};
      clocksOf.forEach((name, i) => {
        const clock = rest[`_clock${i}`];
        delete rest[`_clock${i}`];
        clocks[name] = typeof clock === 'string' ? clock : null;
      });
      const decoded = { id: id as string, fields: this.decodeRow(entity, rest) };
      return clocksOf.length > 0 ? { ...decoded, clocks } : decoded;
    });
  }

  /**
   * 位次长度超过 maxLength 的行数（SQL 内计数，不传输行）。field 为位次
   * 字段（默认 position；project 另有 feedPosition）。
   */
  async countInflatedPositions(
    entity: SyncEntity,
    maxLength: number,
    field = 'position',
  ): Promise<number> {
    await this.readGate();
    const rows = await this.storage.all<{ count: number }>(
      `SELECT COUNT(*) AS count FROM ${entityDef(entity).table} WHERE length(${positionColumn(entity, field)}) > ?`,
      [maxLength],
    );
    return rows[0]?.count ?? 0;
  }

  /** 按位次升序的 { id, position }（只取两列，re-balance 用）。 */
  async positionKeys(
    entity: SyncEntity,
    field = 'position',
  ): Promise<Array<{ id: string; position: string }>> {
    await this.readGate();
    const column = positionColumn(entity, field);
    return this.storage.all<{ id: string; position: string }>(
      `SELECT id, ${column} AS position FROM ${entityDef(entity).table} WHERE ${column} IS NOT NULL ORDER BY ${column} ASC`,
    );
  }

  /**
   * 实体末尾位次（索引极值查询，O(log N)）：新建追加到末尾时替代整表 `list`。
   * See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
   */
  async maxPosition(entity: SyncEntity, field = 'position'): Promise<string | null> {
    await this.readGate();
    const column = positionColumn(entity, field);
    const rows = await this.storage.all<{ position: string | null }>(
      `SELECT ${column} AS position FROM ${entityDef(entity).table} WHERE ${column} IS NOT NULL ORDER BY ${column} DESC LIMIT 1`,
    );
    return typeof rows[0]?.position === 'string' ? rows[0].position : null;
  }

  /**
   * 取指定行与其在位次序上的下一个严格更大位次（`Space` 选中项下方一步插入用）。
   * 目标行不存在时返回 null。
   */
  async positionNeighbors(
    entity: SyncEntity,
    afterId: string,
    field = 'position',
  ): Promise<{ after: string | null; next: string | null } | null> {
    await this.readGate();
    const table = entityDef(entity).table;
    const column = positionColumn(entity, field);
    const currentRows = await this.storage.all<{ position: string | null }>(
      `SELECT ${column} AS position FROM ${table} WHERE id = ? LIMIT 1`,
      [afterId],
    );
    if (currentRows.length === 0) return null;
    const after = typeof currentRows[0].position === 'string' ? currentRows[0].position : null;
    const nextRows =
      after === null
        ? await this.storage.all<{ position: string | null }>(
            `SELECT ${column} AS position FROM ${table} WHERE ${column} IS NOT NULL ORDER BY ${column} ASC LIMIT 1`,
          )
        : await this.storage.all<{ position: string | null }>(
            `SELECT ${column} AS position FROM ${table} WHERE ${column} > ? ORDER BY ${column} ASC LIMIT 1`,
            [after],
          );
    const next = typeof nextRows[0]?.position === 'string' ? nextRows[0].position : null;
    return { after, next };
  }

  /**
   * 按指定非 JSON 字段分组计数（列表批量填充 subtaskCount / attachmentCount 用）。
   */
  async countByField(
    entity: SyncEntity,
    field: string,
    values: readonly string[],
  ): Promise<Record<string, number>> {
    await this.readGate();
    const def = entityDef(entity);
    if (!def.fields.some((candidate) => candidate.name === field && !candidate.json)) {
      throw new Error(`countByField: ${entity} 不支持按 ${field} 分组计数`);
    }
    const counts: Record<string, number> = {};
    if (values.length === 0) return counts;
    const unique = [...new Set(values)];
    for (let offset = 0; offset < unique.length; offset += SQL_IN_CHUNK) {
      const slice = unique.slice(offset, offset + SQL_IN_CHUNK);
      const rows = await this.storage.all<{ k: string; c: number }>(
        `SELECT ${field} AS k, COUNT(*) AS c FROM ${def.table} WHERE ${field} IN (${slice.map(() => '?').join(', ')}) GROUP BY ${field}`,
        slice,
      );
      for (const row of rows) {
        if (typeof row.k === 'string') counts[row.k] = Number(row.c);
      }
    }
    return counts;
  }

  // ---------- 本地写（含 Delete Request，ADR 2026-09-20-device-initiated-delete-requests） ----------

  /**
   * 创建实体：未显式提供的字段取 null（tagIds 为 []），
   * createdAt/updatedAt 缺省为当前时间。每个字段打 HLC 时间戳并进 Outbox。
   */
  async create(entity: SyncEntity, values: WireRow): Promise<string> {
    return this.serialized(() => this.createInternal(entity, values));
  }

  private async createInternal(entity: SyncEntity, values: WireRow): Promise<string> {
    const def = entityDef(entity);
    const id = typeof values.id === 'string' ? values.id : this.generateId();
    const nowIso = new Date().toISOString();
    const fields: WireRow = {};
    for (const field of def.fields) {
      const provided = values[field.name];
      if (provided !== undefined) {
        fields[field.name] = normalizeWriteValue(field, provided);
      } else if (field.json) {
        // tagIds / blockedByIds 缺省 []（关系数组）；其余 JSON 字段（repeatRule 规则对象）缺省 null
        fields[field.name] =
          field.name === 'tagIds' || field.name === 'blockedByIds' ? [] : null;
      } else if (field.name === 'createdAt' || field.name === 'updatedAt') {
        fields[field.name] = nowIso;
      } else {
        fields[field.name] = normalizeWriteValue(field, null);
      }
    }
    const writes: Record<string, FieldWrite> = {};
    const clocks: Record<string, string> = {};
    // 一次写一个时间戳：同一操作的各字段同时发生，逐字段发号只是空耗计数
    const hlc = this.stamp();
    for (const field of def.fields) {
      writes[field.name] = { value: fields[field.name], hlc };
      clocks[field.name] = hlc;
    }
    const statements: SqlStatement[] = [
      this.writeRowStmt(entity, id, fields, clocks, { insert: true }),
      {
        sql: "INSERT INTO _outbox (kind, entity, entity_id, fields) VALUES ('write', ?, ?, ?)",
        params: [entity, id, JSON.stringify(writes)],
      },
    ];
    await this.runBatchTx(statements);
    this.notifyChanged({ origin: 'local', entities: [entity], ids: { [entity]: [id] } });
    return id;
  }

  /**
   * 更新实体字段：每个字段打上新的 HLC 时间戳，落库并进 Outbox。
   * updatedAt 自动推进（除非补丁显式给出）。
   */
  async update(entity: SyncEntity, id: string, patch: WireRow): Promise<void> {
    return this.updateMany(entity, [{ id, patch }]);
  }

  /**
   * 批量更新：一次预取 + 单次批量事务 IPC + 一次变更通知。重排等多行写入
   * 不再逐行往返 IPC 或触发多次 UI 重查。
   */
  async updateMany(
    entity: SyncEntity,
    patches: Array<{ id: string; patch: WireRow }>,
  ): Promise<void> {
    if (patches.length === 0) return;
    return this.serialized(async () => {
      const def = entityDef(entity);
      const stateMap = await this.getManyRaw(
        entity,
        patches.map((item) => item.id),
      );
      const tailRows = await this.writeAll<{
        id: number;
        kind: string;
        entity: string;
        entity_id: string;
        fields: string;
      }>('SELECT id, kind, entity, entity_id, fields FROM _outbox ORDER BY id DESC LIMIT 1');
      let tail = tailRows[0]
        ? {
            rowId: tailRows[0].id as number | null,
            kind: tailRows[0].kind,
            entity: tailRows[0].entity,
            entityId: tailRows[0].entity_id,
            fields:
              tailRows[0].kind === 'write'
                ? (JSON.parse(tailRows[0].fields) as Record<string, FieldWrite>)
                : ({} as Record<string, FieldWrite>),
            stmtIndex: -1,
          }
        : null;

      const statements: SqlStatement[] = [];
      for (const { id, patch } of patches) {
        const current = stateMap.get(id);
        if (!current) {
          throw new Error(`update: ${entity} ${id} 不存在`);
        }
        const effective = { ...patch };
        if (effective.updatedAt === undefined) {
          effective.updatedAt = new Date().toISOString();
        }
        const writes: Record<string, FieldWrite> = {};
        const clocks: Record<string, string> = { ...current.clocks };
        const fields: WireRow = { ...current.fields };
        const hlc = this.stamp();
        for (const field of def.fields) {
          const value = effective[field.name];
          if (value === undefined) continue;
          fields[field.name] = normalizeWriteValue(field, value);
          clocks[field.name] = hlc;
          writes[field.name] = { value: fields[field.name], hlc };
        }
        stateMap.set(id, { fields, clocks });
        statements.push(this.writeRowStmt(entity, id, fields, clocks, { insert: false }));
        if (Object.keys(writes).length === 0) continue;
        if (tail && tail.kind === 'write' && tail.entity === entity && tail.entityId === id) {
          tail.fields = { ...tail.fields, ...writes };
          if (tail.rowId !== null) {
            const stmt: SqlStatement = {
              sql: 'UPDATE _outbox SET fields = ?, revision = revision + 1 WHERE id = ?',
              params: [JSON.stringify(tail.fields), tail.rowId],
            };
            if (tail.stmtIndex >= 0) statements[tail.stmtIndex] = stmt;
            else {
              tail.stmtIndex = statements.length;
              statements.push(stmt);
            }
          } else {
            statements[tail.stmtIndex] = {
              sql: "INSERT INTO _outbox (kind, entity, entity_id, fields) VALUES ('write', ?, ?, ?)",
              params: [entity, id, JSON.stringify(tail.fields)],
            };
          }
        } else {
          const stmtIndex = statements.length;
          statements.push({
            sql: "INSERT INTO _outbox (kind, entity, entity_id, fields) VALUES ('write', ?, ?, ?)",
            params: [entity, id, JSON.stringify(writes)],
          });
          tail = {
            rowId: null,
            kind: 'write',
            entity,
            entityId: id,
            fields: { ...writes },
            stmtIndex,
          };
        }
      }
      await this.runBatchTx(statements);
      this.notifyChanged({
        origin: 'local',
        entities: [entity],
        ids: { [entity]: patches.map(({ id }) => id) },
      });
    });
  }

  /**
   * 设备发起的物理删除（Delete Request，ADR 2026-09-20-device-initiated-delete-requests）：立即从副本移除
   * （UI 即时可见），并把删除请求排进 Outbox 待 flush 推给 hub。hub
   * 处理后广播 Compact Event，其他设备同步移除。级联（Task → Subtask）
   * 与引用清理（SetNull 语义）与 hub 侧同规则。
   */
  async requestDelete(entity: SyncEntity, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    return this.serialized(() => this.requestDeleteInternal(entity, ids));
  }

  /**
   * 该 id 是否已被 compact（本地删除、远端 Compact Event 或 bootstrap
   * 登记过的）。Repeat 派生用它判断确定性 id 是否已「死」——已 compact
   * 的 id 无法经 hub 复活（ADR 2026-09-20-device-initiated-delete-requests：复活必须换新 id），派生需回退到
   * 新生成的 id（ADR 2026-09-23-deterministic-repeat-instance-ids 的重派生路径）。
   */
  isCompacted(entity: SyncEntity, id: string): boolean {
    return this.compacted.has(`${entity}:${id}`);
  }

  private async requestDeleteInternal(entity: SyncEntity, ids: string[]): Promise<void> {
    const affected = new Set<SyncEntity>([entity]);
    await this.tx(async () => {
      await this.removeRows(entity, ids, { enqueue: true }, affected);
    });
    this.notifyChanged(removalChange('local', entity, ids, affected));
  }

  /**
   * 从副本移除一批实体行：级联子实体、清理引用（SetNull 语义）、
   * 从引用实体的 tagIds 数组剔除被删 tag、登记 compact（丢弃迟到远端
   * 写）。enqueue 时为每个 id 排一条 Delete Request 进 Outbox。
   *
   * affected 收集本次被波及的全部实体（含级联子实体与被清理引用的
   * 宿主实体），供上层按实体粒度失效 UI 缓存（M2：Area 被删时其下
   * Task/Project 的 areaId 清理必须失效 tasks/projects 查询）。
   */
  private async removeRows(
    entity: SyncEntity,
    ids: string[],
    opts: { enqueue: boolean; purgeOutbox?: boolean },
    affected: Set<SyncEntity>,
  ): Promise<number> {
    const def = entityDef(entity);
    for (const id of ids) {
      await this.registerCompacted(entity, id);
    }
    let removed = 0;
    // 级联（对齐 hub 侧 onDelete: Cascade）：Task → Subtask、
    // Project → ProjectHeading
    for (const cascade of DELETE_CASCADES[entity] ?? []) {
      const childDef = entityDef(cascade.entity);
      const placeholders = ids.map(() => '?').join(', ');
      const childRows = await this.writeAll<{ id: string }>(
        `SELECT id FROM ${childDef.table} WHERE ${cascade.foreignKey} IN (${placeholders})`,
        ids,
      );
      const childIds = childRows.map((row) => row.id);
      if (childIds.length > 0) {
        affected.add(cascade.entity);
        removed += await this.removeRows(cascade.entity, childIds, opts, affected);
      }
    }
    // 引用清理（对齐 hub 侧 onDelete: SetNull）：仅本地副本清理，不携
    // 带新时钟，不进 Outbox——真实字段写的 LWW 裁决不受影响。
    for (const ref of COMPACT_NULL_REFS[entity] ?? []) {
      const refDef = entityDef(ref.entity);
      const placeholders = ids.map(() => '?').join(', ');
      const { changes } = await this.storage.run(
        `UPDATE ${refDef.table} SET ${ref.field} = NULL WHERE ${ref.field} IN (${placeholders})`,
        ids,
      );
      if (changes > 0) affected.add(ref.entity);
    }
    // TagIds 数组清理：hub 侧 TagTag/ProjectTag/AreaTag 关系行随 tag
    // 删除级联消失，wire 读回已不含它；副本侧同步从 JSON 数组剔除，
    // 不携时钟不进 Outbox（与 SetNull 清理同一惯例）。
    if (entity === 'tag') {
      for (const refEntity of ['task', 'project', 'area'] as SyncEntity[]) {
        const refDef = entityDef(refEntity);
        for (const id of ids) {
          const rows = await this.writeAll<{ id: string; tagIds: string | null }>(
            `SELECT id, tagIds FROM ${refDef.table} WHERE tagIds LIKE ?`,
            [`%"${id}"%`],
          );
          for (const row of rows) {
            let parsed: unknown;
            try {
              parsed = JSON.parse(row.tagIds ?? '[]');
            } catch {
              continue;
            }
            if (!Array.isArray(parsed) || !parsed.includes(id)) continue;
            const next = parsed.filter((value) => value !== id);
            await this.storage.run(`UPDATE ${refDef.table} SET tagIds = ? WHERE id = ?`, [
              JSON.stringify(next),
              row.id,
            ]);
            affected.add(refEntity);
          }
        }
      }
    }
    // blockedByIds 数组清理：物理删除 Task 后从其他 Task 的前置依赖数组剔除
    // （对齐 hub 侧 TaskDependency.dependsOnTaskId onDelete: Cascade），不携时钟不进 Outbox。
    // See ADR 2026-12-14-task-dependencies.
    if (entity === 'task') {
      for (const id of ids) {
        const rows = await this.writeAll<{ id: string; blockedByIds: string | null }>(
          'SELECT id, blockedByIds FROM task WHERE blockedByIds LIKE ?',
          [`%"${id}"%`],
        );
        for (const row of rows) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(row.blockedByIds ?? '[]');
          } catch {
            continue;
          }
          if (!Array.isArray(parsed) || !parsed.includes(id)) continue;
          const next = parsed.filter((value) => value !== id);
          await this.storage.run('UPDATE task SET blockedByIds = ? WHERE id = ?', [
            JSON.stringify(next),
            row.id,
          ]);
          affected.add('task');
        }
      }
    }
    for (const id of ids) {
      if (opts.purgeOutbox) {
        // hub 已 compact 的实体：待推送的写与删除 hub 只会丢弃，撤掉它们，
        // 不必等 hub 的登记（登记会过期，issue 08）来拦截。
        await this.storage.run('DELETE FROM _outbox WHERE entity = ? AND entity_id = ?', [
          entity,
          id,
        ]);
      }
      const { changes } = await this.storage.run(`DELETE FROM ${def.table} WHERE id = ?`, [id]);
      removed += changes;
      if (changes === 0) continue; // 幂等：已不存在则无需排队
      if (opts.enqueue) {
        await this.appendDeleteOutbox(entity, id);
      }
    }
    return removed;
  }

  // ---------- 远端写（pull / bootstrap 应用） ----------

  /**
   * 应用一个远端实体变更（字段级 LWW）。返回是否产生了本地变更。
   * 自身回声（时间戳相同）幂等无操作。
   */
  async applyRemoteEntity(
    entity: SyncEntity,
    id: string,
    remote: EntityMergeState,
  ): Promise<boolean> {
    return this.serialized(() => this.applyRemoteEntityInternal(entity, id, remote), 'normal');
  }

  private async applyRemoteEntityInternal(
    entity: SyncEntity,
    id: string,
    remote: EntityMergeState,
  ): Promise<boolean> {
    const applied = (await this.tx(() => this.mergeRemote(entity, id, remote))) !== null;
    if (applied) {
      this.notifyChanged({ origin: 'remote', entities: [entity], ids: { [entity]: [id] } });
    }
    return applied;
  }

  /**
   * 单个远端实体的 LWW 合并落库（调用方负责事务与通知）。返回 inserted
   * （本地原本没有这行）、updated，或 null（无变化）。
   */
  private async mergeRemote(
    entity: SyncEntity,
    id: string,
    remote: EntityMergeState,
  ): Promise<'inserted' | 'updated' | null> {
    this.absorbRemoteClocks(remote.clocks);
    // Compact 永久获胜（ADR 2026-09-20-device-initiated-delete-requests）：已 compact 的实体，迟到的远端字段
    // 变更一律静默丢弃（副本与 hub 同规则），不会「删了又复活」。
    if (this.compacted.has(`${entity}:${id}`)) return null;
    const current = await this.getRaw(entity, id);
    const outcome = mergeEntityState(current, remote);
    if (outcome.appliedFields.length === 0) return null;
    await this.writeRow(entity, id, outcome.fields, outcome.clocks, {
      insert: current === null,
    });
    return current === null ? 'inserted' : 'updated';
  }

  /** 应用 Compact Event：从副本物理移除一批实体。 */
  async applyCompact(entity: SyncEntity, ids: string[]): Promise<boolean> {
    return this.serialized(async () => {
      const affected = new Set<SyncEntity>();
      await this.tx(() => this.compactRows(entity, ids, affected));
      if (affected.size === 0) return false;
      this.notifyChanged(removalChange('remote', entity, ids, affected));
      return true;
    }, 'normal');
  }

  /**
   * 移除一批被 compact 的实体（调用方负责事务与通知）。affected 收集
   * 真正有变化的实体：行被删，或引用清理（SetNull/tagIds 剔除）波及他实体。
   */
  private async compactRows(
    entity: SyncEntity,
    ids: string[],
    affected: Set<SyncEntity>,
  ): Promise<void> {
    const touched = new Set<SyncEntity>([entity]);
    // 级联与引用清理与设备发起删除同规则（Task → Subtask；SetNull）；
    // 登记无论本地是否有行——compact 是 hub 的事实。
    const removed = await this.removeRows(
      entity,
      ids,
      { enqueue: false, purgeOutbox: true },
      touched,
    );
    if (removed > 0 || touched.size > 1) {
      for (const item of touched) affected.add(item);
    }
  }

  /**
   * 应用一次 pull 的全部远端变更并推进 Sync Cursor：一个事务、一次通知。
   * 逐条应用时每条都触发 UI 失效与整表重查，500 条变更就是 500 轮；
   * 游标与变更同事务提交，中途崩溃不会出现「游标已前进、变更没落库」。
   *
   * archiveCutoff（issue 08）：归档任务被远端修改后随日志回到副本，但它的
   * Subtask 没有变更、不会跟着回来。回到副本的任务（本地原本没有、创建
   * 早于截止时刻）与父任务不在副本里的 Subtask 登记为待补齐，与游标同
   * 事务提交；Engine 之后向 hub 取回它们（pendingBackfill）。
   */
  async applyRemoteBatch(
    changes: HubChange[],
    cursor: number,
    options: { archiveCutoff?: string } = {},
  ): Promise<void> {
    const affected = new ChangedRows();
    const chunks: HubChange[][] = [];
    for (let offset = 0; offset < changes.length; offset += SYNC_CHUNK_SIZE) {
      chunks.push(changes.slice(offset, offset + SYNC_CHUNK_SIZE));
    }
    if (chunks.length === 0) chunks.push([]);

    try {
      for (let index = 0; index < chunks.length; index += 1) {
        const chunk = chunks[index];
        const isLast = index === chunks.length - 1;
        await this.serialized(async () => {
          const hasCompact = chunk.some((change) => change.kind === 'compact' && isSyncEntity(change.entity));
          if (hasCompact) {
            await this.applyRemoteChunkTx(chunk, isLast ? cursor : null, options, affected);
          } else {
            await this.applyRemoteEntityChunkBatch(chunk, isLast ? cursor : null, options, affected);
          }
        }, 'normal');
      }
    } finally {
      if (affected.entities.size > 0) {
        this.notifyChanged(affected.toChange('remote'));
      }
    }
  }

  /** 纯实体变更分片：批量预取 + JS 侧 LWW 合并 + 单次 runBatch 原子落库。 */
  private async applyRemoteEntityChunkBatch(
    chunk: HubChange[],
    finalCursor: number | null,
    options: { archiveCutoff?: string },
    affected: ChangedRows,
  ): Promise<void> {
    const idsByEntity = new Map<SyncEntity, string[]>();
    for (const change of chunk) {
      if (change.kind !== 'entity' || !isSyncEntity(change.entity)) continue;
      if (this.compacted.has(`${change.entity}:${change.id}`)) continue;
      const list = idsByEntity.get(change.entity) ?? [];
      list.push(change.id);
      idsByEntity.set(change.entity, list);
    }

    const statesByEntity = new Map<SyncEntity, Map<string, EntityMergeState>>();
    for (const [entity, ids] of idsByEntity) {
      statesByEntity.set(entity, await this.getManyRaw(entity, ids));
    }

    const statements: SqlStatement[] = [];
    const revived = new Set<string>();
    const childParents = new Set<string>();
    const insertedTaskIds = new Set<string>();

    for (const change of chunk) {
      if (change.kind !== 'entity' || !isSyncEntity(change.entity)) continue;
      this.absorbRemoteClocks(change.clocks);
      if (this.compacted.has(`${change.entity}:${change.id}`)) continue;
      const stateMap = statesByEntity.get(change.entity)!;
      const current = stateMap.get(change.id) ?? null;
      const outcome = mergeEntityState(current, { fields: change.fields, clocks: change.clocks });
      if (outcome.appliedFields.length === 0) continue;
      const inserted = current === null;
      stateMap.set(change.id, { fields: outcome.fields, clocks: outcome.clocks });
      statements.push(
        this.writeRowStmt(change.entity, change.id, outcome.fields, outcome.clocks, {
          insert: inserted,
        }),
      );
      affected.rows(change.entity, [change.id]);
      if (inserted) {
        if (change.entity === 'task') insertedTaskIds.add(change.id);
        if (options.archiveCutoff) {
          const { createdAt, taskId } = change.fields;
          if (
            change.entity === 'task' &&
            typeof createdAt === 'string' &&
            createdAt < options.archiveCutoff
          ) {
            revived.add(change.id);
          }
          if (isTaskChildEntity(change.entity) && typeof taskId === 'string') {
            childParents.add(taskId);
          }
        }
      }
    }

    if (childParents.size > 0) {
      const parents = [...childParents].filter((id) => !insertedTaskIds.has(id));
      if (parents.length > 0) {
        const present = await this.writeAll<{ id: string }>(
          `SELECT id FROM task WHERE id IN (${parents.map(() => '?').join(', ')})`,
          parents,
        );
        const presentIds = new Set(present.map((row) => row.id));
        for (const id of parents) if (!presentIds.has(id)) revived.add(id);
      }
    }
    if (revived.size > 0) {
      const pending = new Set(await this.pendingBackfillRaw());
      for (const id of revived) pending.add(id);
      statements.push(this.metaSetStmt(BACKFILL_META_KEY, JSON.stringify([...pending])));
    }
    if (finalCursor !== null) {
      statements.push(this.metaSetStmt('syncCursor', String(finalCursor)));
    }
    await this.runBatchTx(statements);
  }

  /** 含 Compact Event 的分片：走标准事务以完整执行级联与引用清理。 */
  private async applyRemoteChunkTx(
    chunk: HubChange[],
    finalCursor: number | null,
    options: { archiveCutoff?: string },
    affected: ChangedRows,
  ): Promise<void> {
    await this.tx(async () => {
      const revived = new Set<string>();
      const childParents = new Set<string>();
      for (const change of chunk) {
        if (!isSyncEntity(change.entity)) continue;
        if (change.kind === 'entity') {
          const applied = await this.mergeRemote(change.entity, change.id, {
            fields: change.fields,
            clocks: change.clocks,
          });
          if (applied) affected.rows(change.entity, [change.id]);
          if (applied === 'inserted' && options.archiveCutoff) {
            const { createdAt, taskId } = change.fields;
            if (
              change.entity === 'task' &&
              typeof createdAt === 'string' &&
              createdAt < options.archiveCutoff
            ) {
              revived.add(change.id);
            }
            if (isTaskChildEntity(change.entity) && typeof taskId === 'string') {
              childParents.add(taskId);
            }
          }
        } else {
          const touched = new Set<SyncEntity>();
          await this.compactRows(change.entity, change.ids, touched);
          for (const entity of touched) {
            if (entity === change.entity) affected.rows(entity, change.ids);
            else affected.whole(entity);
          }
        }
      }
      if (childParents.size > 0) {
        const parents = [...childParents];
        const present = await this.writeAll<{ id: string }>(
          `SELECT id FROM task WHERE id IN (${parents.map(() => '?').join(', ')})`,
          parents,
        );
        const presentIds = new Set(present.map((row) => row.id));
        for (const id of parents) if (!presentIds.has(id)) revived.add(id);
      }
      if (revived.size > 0) {
        const pending = new Set(await this.pendingBackfillRaw());
        for (const id of revived) pending.add(id);
        await this.metaSet(BACKFILL_META_KEY, JSON.stringify([...pending]));
      }
      if (finalCursor !== null) {
        await this.metaSet('syncCursor', String(finalCursor));
      }
    });
  }

  /** 待补齐 Subtask 的任务 id（见 applyRemoteBatch）。 */
  async pendingBackfill(): Promise<string[]> {
    await this.readGate();
    return this.pendingBackfillRaw(false);
  }

  private async pendingBackfillRaw(useWrite = true): Promise<string[]> {
    const raw = useWrite
      ? await this.metaGetWrite(BACKFILL_META_KEY)
      : await this.metaGet(BACKFILL_META_KEY);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed)
        ? parsed.filter((id): id is string => typeof id === 'string')
        : [];
    } catch {
      return [];
    }
  }

  /**
   * 合并 hub 取回的实体（完整字段 + 完整时钟，LWW 与 pull 相同），并把
   * done 里的任务移出待补齐名单。一个事务、一次通知。
   */
  async applyRemoteEntries(entries: SnapshotEntry[], done: string[] = []): Promise<void> {
    return this.serialized(async () => {
      const affected = new ChangedRows();
      await this.tx(async () => {
        for (const entry of entries) {
          if (!isSyncEntity(entry.entity)) continue;
          if (await this.mergeRemote(entry.entity, entry.id, entry)) {
            affected.rows(entry.entity, [entry.id]);
          }
        }
        if (done.length > 0) {
          const finished = new Set(done);
          const remaining = (await this.pendingBackfillRaw()).filter((id) => !finished.has(id));
          await this.metaSet(BACKFILL_META_KEY, JSON.stringify(remaining));
        }
      });
      if (affected.entities.size > 0) this.notifyChanged(affected.toChange('remote'));
    }, 'normal');
  }

  // ---------- 快照重建（bootstrap，issue 08 分页） ----------

  async beginBootstrap(): Promise<void> {
    return this.serialized(async () => {
      const live = await this.isPristine();
      await this.tx(async () => {
        await this.dropStageTables();
        for (const entity of SYNC_ENTITIES) {
          await this.storage.exec(entityTableDdl(entity, stageTable(entity)));
        }
        await this.storage.exec(
          `CREATE TABLE IF NOT EXISTS _stage_compacted (
            entity TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            PRIMARY KEY (entity, entity_id)
          )`,
        );
      });
      this.bootstrapLive = live;
    }, 'normal');
  }

  /** 写入快照的一页（及 hub 的 Compact 登记）：按块批量落库，片间允许本地写插队。 */
  async stageSnapshot(snapshot: SnapshotEntry[], compacted: DeleteRequest[] = []): Promise<void> {
    const affected = new ChangedRows();
    const compactedPairs: Array<{ entity: SyncEntity; id: string }> = [];
    for (const request of compacted) {
      if (!isSyncEntity(request.entity)) continue;
      for (const id of request.ids) compactedPairs.push({ entity: request.entity, id });
    }
    for (let offset = 0; offset < compactedPairs.length; offset += SYNC_CHUNK_SIZE) {
      const slice = compactedPairs.slice(offset, offset + SYNC_CHUNK_SIZE);
      await this.serialized(async () => {
        await this.runBatchTx(
          slice.map((item) => ({
            sql: 'INSERT OR IGNORE INTO _stage_compacted (entity, entity_id) VALUES (?, ?)',
            params: [item.entity, item.id],
          })),
        );
      }, 'normal');
    }

    for (let offset = 0; offset < snapshot.length; offset += SYNC_CHUNK_SIZE) {
      const slice = snapshot.slice(offset, offset + SYNC_CHUNK_SIZE);
      await this.serialized(async () => {
        if (this.bootstrapLive) {
          const idsByEntity = new Map<SyncEntity, string[]>();
          for (const entry of slice) {
            if (!isSyncEntity(entry.entity)) continue;
            if (this.compacted.has(`${entry.entity}:${entry.id}`)) continue;
            const list = idsByEntity.get(entry.entity) ?? [];
            list.push(entry.id);
            idsByEntity.set(entry.entity, list);
          }
          const statesByEntity = new Map<SyncEntity, Map<string, EntityMergeState>>();
          for (const [entity, ids] of idsByEntity) {
            statesByEntity.set(entity, await this.getManyRaw(entity, ids));
          }
          const statements: SqlStatement[] = [];
          for (const entry of slice) {
            if (!isSyncEntity(entry.entity)) continue;
            this.absorbRemoteClocks(entry.clocks);
            if (this.compacted.has(`${entry.entity}:${entry.id}`)) continue;
            const stateMap = statesByEntity.get(entry.entity)!;
            const current = stateMap.get(entry.id) ?? null;
            const outcome = mergeEntityState(current, entry);
            if (outcome.appliedFields.length === 0) continue;
            stateMap.set(entry.id, { fields: outcome.fields, clocks: outcome.clocks });
            statements.push(
              this.writeRowStmt(entry.entity, entry.id, outcome.fields, outcome.clocks, {
                insert: current === null,
              }),
            );
            affected.rows(entry.entity, [entry.id]);
          }
          await this.runBatchTx(statements);
        } else {
          const statements: SqlStatement[] = [];
          for (const entry of slice) {
            if (!isSyncEntity(entry.entity)) continue;
            statements.push(
              this.writeRowStmt(entry.entity, entry.id, entry.fields, entry.clocks, {
                insert: true,
                table: stageTable(entry.entity),
              }),
            );
            this.absorbRemoteClocks(entry.clocks);
          }
          await this.runBatchTx(statements);
        }
      }, 'normal');
    }

    if (affected.entities.size > 0) this.notifyChanged(affected.toChange('remote'));
  }

  async finishBootstrap(cursor: number): Promise<void> {
    return this.serialized(async () => {
      const now = this.now();
      await this.tx(async () => {
        if (!this.bootstrapLive) {
          await this.storage.exec('DELETE FROM _compacted');
        }
        for (const entity of SYNC_ENTITIES) {
          const def = entityDef(entity);
          const source = this.bootstrapLive ? def.table : stageTable(entity);
          await this.storage.run(
            `INSERT OR IGNORE INTO _compacted (entity, entity_id, registered_at)
             SELECT entity, entity_id, ? FROM _stage_compacted
             WHERE entity = ? AND entity_id NOT IN (SELECT id FROM ${source})`,
            [now, entity],
          );
          if (this.bootstrapLive) continue;
          const columns = ['id', ...def.fields.map((field) => field.name), 'clocks'].join(', ');
          await this.storage.exec(`DELETE FROM ${def.table}`);
          await this.storage.exec(
            `INSERT INTO ${def.table} (${columns}) SELECT ${columns} FROM ${stageTable(entity)}`,
          );
        }
        await this.reloadCompacted();
        if (!this.bootstrapLive) await this.replayOutbox();
        await this.metaSet('syncCursor', String(cursor));
        await this.dropStageTables();
      });
      this.bootstrapLive = false;
      this.notifyChanged({ origin: 'bootstrap' });
    }, 'normal');
  }

  /**
   * Outbox 回放（finishBootstrap 的事务内：读者不会看到「快照已换、本地
   * 编辑未回放」的中间态）：本地合并（不重新打时间戳，保留原 HLC）；
   * Delete Request 照常回放为本地删除（未同步的删除不因重建而丢失）。
   */
  private async replayOutbox(): Promise<void> {
    const pending = await this.takeOutbox(Number.MAX_SAFE_INTEGER);
    for (const entry of pending) {
      if (entry.kind === 'delete') {
        await this.removeRows(entry.entity, [entry.id], { enqueue: false }, new Set());
        continue;
      }
      const { event } = entry;
      if (this.compacted.has(`${event.entity}:${event.id}`)) continue;
      const current = await this.getRaw(event.entity, event.id);
      // 快照里没有这行、这条写也不是创建（创建总带 createdAt）：行在 hub
      // 上已不存在，或是没进快照的归档任务。只写这几个字段会在副本里
      // 留下残缺行；留在 Outbox 里推给 hub，由 hub 的合并结果（或 Compact
      // Event）决定它的去向。
      if (current === null && !('createdAt' in event.fields)) continue;
      const remote: EntityMergeState = {
        fields: Object.fromEntries(
          Object.entries(event.fields).map(([field, write]) => [field, write.value]),
        ),
        clocks: Object.fromEntries(
          Object.entries(event.fields).map(([field, write]) => [field, write.hlc]),
        ),
      };
      const outcome = mergeEntityState(current, remote);
      await this.writeRow(event.entity, event.id, outcome.fields, outcome.clocks, {
        insert: current === null,
      });
    }
  }

  private async dropStageTables(): Promise<void> {
    for (const entity of SYNC_ENTITIES) {
      await this.storage.exec(`DROP TABLE IF EXISTS ${stageTable(entity)}`);
    }
    await this.storage.exec('DROP TABLE IF EXISTS _stage_compacted');
  }

  /** 从未同步、没有任何实体行的副本（新设备）。 */
  private async isPristine(): Promise<boolean> {
    if (Number((await this.metaGetWrite('syncCursor')) ?? '0') !== 0) return false;
    for (const entity of SYNC_ENTITIES) {
      const rows = await this.writeAll(
        `SELECT 1 AS present FROM ${entityDef(entity).table} LIMIT 1`,
      );
      if (rows.length > 0) return false;
    }
    return true;
  }

  // ---------- 数据增长（issue 08） ----------

  async pruneArchive(cutoff: string): Promise<number> {
    const settled = SETTLED_TASK_STATUSES.map(() => '?').join(', ');
    const affected = new ChangedRows();
    let total = 0;
    for (;;) {
      const pruned = await this.serialized(
        () =>
          this.tx(async () => {
            const tasks = await this.writeAll<{ id: string }>(
              `SELECT id FROM task
               WHERE status IN (${settled}) AND settledAt < ? AND trashedAt IS NULL
                 AND (projectId IS NULL OR projectId IN (SELECT id FROM project WHERE status = ?))
                 AND id NOT IN (SELECT entity_id FROM _outbox WHERE entity = 'task')
                 ${TASK_CHILD_ENTITIES.map(
                   (child) => `AND id NOT IN (
                   SELECT taskId FROM ${entityDef(child).table} WHERE taskId IS NOT NULL
                     AND id IN (SELECT entity_id FROM _outbox WHERE entity = '${child}')
                 )`,
                 ).join('\n')}
               LIMIT ?`,
              [...SETTLED_TASK_STATUSES, cutoff, ProjectStatus.COMPLETED, PRUNE_CHUNK],
            );
            const taskIds = tasks.map((row) => row.id);
            const children: Array<{ entity: SyncEntity; ids: string[] }> = [];
            if (taskIds.length === 0) return { taskIds, children };
            const placeholders = taskIds.map(() => '?').join(', ');
            for (const child of TASK_CHILD_ENTITIES) {
              const table = entityDef(child).table;
              const rows = await this.writeAll<{ id: string }>(
                `SELECT id FROM ${table} WHERE taskId IN (${placeholders})`,
                taskIds,
              );
              await this.storage.run(
                `DELETE FROM ${table} WHERE taskId IN (${placeholders})`,
                taskIds,
              );
              children.push({ entity: child, ids: rows.map((row) => row.id) });
            }
            await this.storage.run(`DELETE FROM task WHERE id IN (${placeholders})`, taskIds);
            return { taskIds, children };
          }),
        'normal',
      );
      if (pruned.taskIds.length > 0) affected.rows('task', pruned.taskIds);
      for (const child of pruned.children) {
        if (child.ids.length > 0) affected.rows(child.entity, child.ids);
      }
      total += pruned.taskIds.length;
      if (pruned.taskIds.length < PRUNE_CHUNK) break;
    }
    if (affected.entities.size > 0) this.notifyChanged(affected.toChange('remote'));
    return total;
  }

  async expireCompacted(beforeMs: number): Promise<number> {
    return this.serialized(async () => {
      const { changes } = await this.tx(() =>
        this.storage.run('DELETE FROM _compacted WHERE registered_at < ?', [beforeMs]),
      );
      if (changes > 0) await this.reloadCompacted();
      return changes;
    }, 'normal');
  }

  // ---------- Outbox ----------

  async takeOutbox(limit = 500, excludeRowIds: readonly number[] = []): Promise<OutboxEntry[]> {
    const exclude =
      excludeRowIds.length > 0
        ? `WHERE id NOT IN (${excludeRowIds.map(() => '?').join(', ')}) `
        : '';
    const rows = await this.writeAll<{
      id: number;
      revision: number;
      kind: string;
      entity: string;
      entity_id: string;
      fields: string;
    }>(
      `SELECT id, revision, kind, entity, entity_id, fields FROM _outbox ${exclude}ORDER BY id ASC LIMIT ?`,
      [...excludeRowIds, limit],
    );
    return rows.map((row) => {
      if (row.kind === 'delete') {
        return {
          rowId: row.id,
          revision: row.revision,
          kind: 'delete' as const,
          entity: row.entity as SyncEntity,
          id: row.entity_id,
        };
      }
      return {
        rowId: row.id,
        revision: row.revision,
        kind: 'write' as const,
        event: {
          entity: row.entity as SyncEntity,
          id: row.entity_id,
          fields: JSON.parse(row.fields) as Record<string, FieldWrite>,
        },
      };
    });
  }

  async outboxCount(): Promise<number> {
    await this.readGate();
    const rows = await this.storage.all<{ count: number }>('SELECT COUNT(*) AS count FROM _outbox');
    return rows[0]?.count ?? 0;
  }

  async deleteOutbox(entries: Array<Pick<OutboxEntry, 'rowId' | 'revision'>>): Promise<void> {
    if (entries.length === 0) return;
    return this.serialized(async () => {
      await this.runBatchTx(
        entries.map((entry) => ({
          sql: 'DELETE FROM _outbox WHERE id = ? AND revision = ?',
          params: [entry.rowId, entry.revision],
        })),
      );
    }, 'normal');
  }

  // ---------- 内部 ----------

  /** 登记一个已 compact 的 id（内存 + `_compacted` 表，调用方负责事务）。 */
  private async registerCompacted(entity: SyncEntity, id: string): Promise<void> {
    const key = `${entity}:${id}`;
    if (this.compacted.has(key)) return;
    await this.storage.run(
      'INSERT OR IGNORE INTO _compacted (entity, entity_id, registered_at) VALUES (?, ?, ?)',
      [entity, id, this.now()],
    );
    this.compacted.add(key);
  }

  /** 按 `_compacted` 表重建内存登记（写连接读，确保在 finishBootstrap 事务内可见）。 */
  private async reloadCompacted(): Promise<void> {
    const rows = await this.writeAll<{ entity: string; entity_id: string }>(
      'SELECT entity, entity_id FROM _compacted',
    );
    this.compacted.clear();
    for (const row of rows) this.compacted.add(`${row.entity}:${row.entity_id}`);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private absorbRemoteClocks(clocks: Record<string, string>): void {
    let max: string | null = null;
    for (const stamp of Object.values(clocks)) {
      if (max === null || compareHlc(stamp, max) > 0) max = stamp;
    }
    if (max !== null) {
      this.clock.receive(max);
      this.clockDirty = true;
    }
  }

  private stamp(): string {
    this.clockDirty = true;
    return this.clock.now();
  }

  private async metaGet(key: string): Promise<string | null> {
    const rows = await this.storage.all<{ value: string }>(
      'SELECT value FROM _engine_meta WHERE key = ?',
      [key],
    );
    return rows[0]?.value ?? null;
  }

  private async metaGetWrite(key: string): Promise<string | null> {
    const rows = await this.writeAll<{ value: string }>(
      'SELECT value FROM _engine_meta WHERE key = ?',
      [key],
    );
    return rows[0]?.value ?? null;
  }

  private metaSetStmt(key: string, value: string): SqlStatement {
    return {
      sql: 'INSERT INTO _engine_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      params: [key, value],
    };
  }

  private async metaSet(key: string, value: string): Promise<void> {
    const stmt = this.metaSetStmt(key, value);
    await this.storage.run(stmt.sql, stmt.params);
  }

  private rowToState(entity: SyncEntity, row: Record<string, unknown>): EntityMergeState {
    const { id: _id, clocks, ...rest } = row;
    void _id;
    return {
      fields: this.decodeRow(entity, rest),
      clocks: JSON.parse((clocks as string) ?? '{}'),
    };
  }

  private decodeRow(entity: SyncEntity, row: Record<string, unknown>): WireRow {
    const def = entityDef(entity);
    const fields: WireRow = {};
    for (const field of def.fields) {
      const value = row[field.name];
      if (field.bool) fields[field.name] = value == null ? null : value === 1 || value === true;
      else fields[field.name] = field.json && typeof value === 'string' ? JSON.parse(value) : value;
    }
    return fields;
  }

  private writeRowStmt(
    entity: SyncEntity,
    id: string,
    fields: WireRow,
    clocks: Record<string, string>,
    opts: { insert: boolean; table?: string },
  ): SqlStatement {
    const def = entityDef(entity);
    const table = opts.table ?? def.table;
    const columns: unknown[] = [];
    for (const field of def.fields) {
      const value = fields[field.name] ?? null;
      if (field.bool) columns.push(value == null ? null : value === true ? 1 : 0);
      else columns.push(field.json ? JSON.stringify(value ?? null) : value);
    }
    const allColumns = ['id', ...def.fields.map((field) => field.name), 'clocks'];
    const allValues: unknown[] = [id, ...columns, JSON.stringify(clocks)];
    if (opts.insert) {
      return {
        sql: `INSERT OR REPLACE INTO ${table} (${allColumns.join(', ')}) VALUES (${allColumns
          .map(() => '?')
          .join(', ')})`,
        params: allValues,
      };
    }
    const assignments = allColumns.slice(1).map((column) => `${column} = ?`);
    return {
      sql: `UPDATE ${table} SET ${assignments.join(', ')} WHERE id = ?`,
      params: [...allValues.slice(1), id],
    };
  }

  private async writeRow(
    entity: SyncEntity,
    id: string,
    fields: WireRow,
    clocks: Record<string, string>,
    opts: { insert: boolean; table?: string },
  ): Promise<void> {
    const stmt = this.writeRowStmt(entity, id, fields, clocks, opts);
    await this.storage.run(stmt.sql, stmt.params);
  }

  private async appendOutbox(
    entity: SyncEntity,
    id: string,
    writes: Record<string, FieldWrite>,
  ): Promise<void> {
    if (Object.keys(writes).length === 0) return;
    const rows = await this.writeAll<{
      id: number;
      kind: string;
      entity: string;
      entity_id: string;
      fields: string;
    }>('SELECT id, kind, entity, entity_id, fields FROM _outbox ORDER BY id DESC LIMIT 1');
    const tail = rows[0];
    const existing =
      tail && tail.kind === 'write' && tail.entity === entity && tail.entity_id === id
        ? tail
        : undefined;
    if (existing) {
      const merged = {
        ...(JSON.parse(existing.fields) as Record<string, FieldWrite>),
        ...writes,
      };
      await this.storage.run(
        'UPDATE _outbox SET fields = ?, revision = revision + 1 WHERE id = ?',
        [JSON.stringify(merged), existing.id],
      );
      return;
    }
    await this.storage.run(
      "INSERT INTO _outbox (kind, entity, entity_id, fields) VALUES ('write', ?, ?, ?)",
      [entity, id, JSON.stringify(writes)],
    );
  }

  private async appendDeleteOutbox(entity: SyncEntity, id: string): Promise<void> {
    const rows = await this.writeAll<{ id: number }>(
      "SELECT id FROM _outbox WHERE entity = ? AND entity_id = ? AND kind = 'delete'",
      [entity, id],
    );
    if (rows.length > 0) return;
    await this.storage.run(
      "INSERT INTO _outbox (kind, entity, entity_id, fields) VALUES ('delete', ?, ?, '{}')",
      [entity, id],
    );
  }
}

/** 删除类变更：被删实体的行已知，级联 / 引用清理波及的其他实体行未知。 */
function removalChange(
  origin: 'local' | 'remote',
  entity: SyncEntity,
  ids: string[],
  affected: Set<SyncEntity>,
): EngineChange {
  const rows = new ChangedRows();
  for (const item of affected) {
    if (item === entity) rows.rows(item, ids);
    else rows.whole(item);
  }
  return rows.toChange(origin);
}
