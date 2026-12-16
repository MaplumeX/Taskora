/**
 * 同步实体注册表 — Engine SQL schema 的唯一事实来源。
 *
 * 字段名与 hub 侧 Prisma schema 的列名一致（契约测试对齐两端，ADR 2026-09-20-local-first-engine）。
 * wire 上的值一律 JSON 可序列化：日期为 ISO 字符串、枚举为字符串、
 * tagIds 为字符串数组（hub 侧由关系表物化）。
 *
 * `position` 是全部实体的排序位次（fractional indexing 字符串，CONTEXT.md
 * 「引擎与同步」），list 按它排序。
 * Project 另有 `feedPosition`（Feed Position）：项目行在 feed 视图中与任务
 * 混排的位次，与任务的 `position` 同处一个键空间，不影响侧边栏顺序。
 */

export type SyncEntity =
  | 'task'
  | 'subtask'
  | 'project'
  | 'project-heading'
  | 'area'
  | 'tag'
  | 'attachment'
  | 'smart-list';

export type SqlColumnType = 'TEXT' | 'INTEGER';

export interface FieldDef {
  name: string;
  /** SQLite 列类型。 */
  sql: SqlColumnType;
  /** 可为 null 的字段。 */
  nullable: boolean;
  /** 以 JSON 文本存储（如 tagIds）。 */
  json?: boolean;
  /** 布尔字段：SQLite 存 0 / 1，wire 上为 true / false。 */
  bool?: boolean;
}

export interface EntityDef {
  name: SyncEntity;
  /** SQLite 表名（与实体名一致，kebab → snake）。 */
  table: string;
  /** wire 字段（不含 id 与 clocks）。 */
  fields: FieldDef[];
}

const f = (name: string, opts: Partial<FieldDef> = {}): FieldDef => ({
  name,
  sql: 'TEXT',
  nullable: true,
  ...opts,
});

export const ENTITIES: Record<SyncEntity, EntityDef> = {
  task: {
    name: 'task',
    table: 'task',
    fields: [
      f('title'),
      f('notes'),
      f('scheduledDate'),
      f('dueDate'),
      f('reminderTime'),
      f('repeatRule', { json: true }),
      f('repeatSourceId'),
      // 出现日（recurring-tasks-v4）：重复链上这一环原定的日期，为空即计划日期。
      f('occurrenceDate'),
      // 开始状态（INBOX / ANYTIME / SOMEDAY，ADR 2026-10-11-things-start-model）
      f('start'),
      f('status'),
      f('settledAt'),
      f('trashedAt'),
      f('position'),
      f('projectId'),
      f('headingId'),
      f('areaId'),
      f('tagIds', { json: true }),
      // Task Dependencies（可选功能）：前置任务 id 数组，wire 与副本排序去重。
      // See ADR 2026-12-14-task-dependencies.
      f('blockedByIds', { json: true }),
      // Dependency Graph Canvas（可选功能）：项目依赖图画布节点坐标 { x, y }，字段级 LWW。
      // See ADR 2026-12-14-task-dependency-graph-canvas.
      f('graphPosition', { json: true }),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  subtask: {
    name: 'subtask',
    table: 'subtask',
    fields: [
      f('title'),
      f('status'),
      f('settledAt'),
      f('position'),
      f('taskId'),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  project: {
    name: 'project',
    table: 'project',
    fields: [
      f('title'),
      f('notes'),
      f('status'),
      // 开始状态（ANYTIME / SOMEDAY，ADR 2026-10-11-things-start-model）
      f('start'),
      f('scheduledDate'),
      f('dueDate'),
      f('repeatRule', { json: true }),
      f('repeatSourceId'),
      // 出现日（recurring-tasks-v4）：重复链上这一环原定的日期，为空即计划日期。
      f('occurrenceDate'),
      // Review（回顾）：回顾间隔（JSON）、下次回顾日与上次回顾日（日历日）。
      f('reviewInterval', { json: true }),
      f('nextReviewDate'),
      f('lastReviewedOn'),
      // Hide Later Items（隐藏稍后项）：项目页的显示状态。
      f('hideLaterItems', { sql: 'INTEGER', bool: true }),
      // Hide Blocked Items（隐藏被阻塞项）：项目页的显示状态。
      // See ADR 2026-12-14-task-dependencies.
      f('hideBlockedItems', { sql: 'INTEGER', bool: true }),
      // Board View（看板视图）：项目页的视图模式（LIST / BOARD），空值按 LIST 对待。
      // See ADR 2026-12-14-project-board-view.
      f('viewMode'),
      f('completedAt'),
      f('trashedAt'),
      f('position'),
      f('feedPosition'),
      f('areaId'),
      // Area Heading Projects: nullable Area Heading ref; only valid for same-Area heading.
      // See ADR 2026-12-15-area-heading-projects.
      f('headingId'),
      f('tagIds', { json: true }),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  'project-heading': {
    name: 'project-heading',
    table: 'project_heading',
    fields: [
      f('title'),
      f('position'),
      f('status'),
      f('completedAt'),
      f('projectId'),
      f('areaId'),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  area: {
    name: 'area',
    table: 'area',
    fields: [
      f('title'),
      f('notes'),
      f('position'),
      f('tagIds', { json: true }),
      f('reviewInterval', { json: true }),
      f('nextReviewDate'),
      f('lastReviewedOn'),
      // Hide Later Items（隐藏稍后项）：区域页的显示状态。
      f('hideLaterItems', { sql: 'INTEGER', bool: true }),
      // Hide Blocked Items（隐藏被阻塞项）：区域页的显示状态。
      // See ADR 2026-12-14-task-dependencies.
      f('hideBlockedItems', { sql: 'INTEGER', bool: true }),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  tag: {
    name: 'tag',
    table: 'tag',
    fields: [
      f('title'),
      f('color'),
      f('position'),
      // 父 Tag（嵌套 Tag，ADR 2026-10-06-nested-tags）；null 为顶层。
      f('parentId'),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  // Attachment（ADR 2026-10-07-task-attachments-and-blob-store）：只是元数据，文件内容是按 blobHash 寻址的 Blob，
  // 不走 Change Event。mimeType / size / blobHash 创建后不再改写。
  attachment: {
    name: 'attachment',
    table: 'attachment',
    fields: [
      f('name'),
      f('mimeType'),
      f('size', { sql: 'INTEGER' }),
      f('blobHash'),
      f('position'),
      f('taskId'),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
  // Smart List（可选功能）：自定义规则列表；rules 内的 Tag/Project/Area 引用有意不进
  // REFERENCE_FIELDS，避免静默删改 AND/NOT 规则语义。
  // See ADR 2026-12-16-smart-lists.
  'smart-list': {
    name: 'smart-list',
    table: 'smart_list',
    fields: [
      f('title'),
      f('icon'),
      f('color'),
      f('rules', { json: true }),
      f('showCount', { sql: 'INTEGER', bool: true }),
      f('position'),
      f('createdAt'),
      f('updatedAt'),
    ],
  },
};

export const SYNC_ENTITIES: SyncEntity[] = Object.keys(ENTITIES) as SyncEntity[];

/**
 * 只存在于父 Task 内的子实体（Subtask、Attachment）：没有 userId 列，归属
 * 经 `taskId` 指向的父 Task 认领；父 Task 不存在时整事件丢弃（孤儿防御）；
 * 随父 Task 级联删除、随归档任务一起裁剪。
 */
export const TASK_CHILD_ENTITIES: readonly SyncEntity[] = ['subtask', 'attachment'];

export function isTaskChildEntity(entity: SyncEntity): boolean {
  return TASK_CHILD_ENTITIES.includes(entity);
}

/**
 * 删除级联（ADR 2026-09-20-device-initiated-delete-requests）：删除 Task 时级联删除其 Subtask 与 Attachment
 * （对齐 hub 侧 onDelete: Cascade）。设备侧与 hub 侧适用同一条规则，
 * 孤儿子实体不残留在任何副本。
 */
export const DELETE_CASCADES: Partial<
  Record<SyncEntity, Array<{ entity: SyncEntity; foreignKey: string }>>
> = {
  task: [
    { entity: 'subtask', foreignKey: 'taskId' },
    { entity: 'attachment', foreignKey: 'taskId' },
  ],
  // Project / Area 物理删除时级联其 Heading（对齐 Prisma onDelete:
  // Cascade）。hub 侧 DB 级联不产生事件，副本靠本表在收到 project / area
  // Compact Event 时本地级联，否则孤儿 heading 永久残留副本。
  project: [{ entity: 'project-heading', foreignKey: 'projectId' }],
  area: [{ entity: 'project-heading', foreignKey: 'areaId' }],
};

/**
 * Compact 引用清理（ADR 2026-09-20-device-initiated-delete-requests）：某实体被 compact 后，将其在其它实体上
 * 的引用字段置 null（对齐 hub 侧 onDelete: SetNull）。仅做本地副本清理，
 * 不携带新时钟——字段级 LWW 仍由真正的字段写裁决，不会以清理写压掉
 * 他人后来的真实编辑。
 */
export const COMPACT_NULL_REFS: Partial<
  Record<SyncEntity, Array<{ entity: SyncEntity; field: string }>>
> = {
  area: [
    { entity: 'task', field: 'areaId' },
    { entity: 'project', field: 'areaId' },
  ],
  'project-heading': [
    { entity: 'task', field: 'headingId' },
    { entity: 'project', field: 'headingId' },
  ],
  // 父 Tag 被删除时子 Tag 提升为顶层（对齐 hub 的自关联 onDelete: SetNull）。
  tag: [{ entity: 'tag', field: 'parentId' }],
  // Task.project 是可选关系，Prisma 默认 onDelete: SetNull——hub 删除
  // project 时 DB 自动置 null；副本按同一语义清理（emptyTrash 场景下
  // 下属 task 本就同批删除，此条为防御性对齐）。
  project: [{ entity: 'task', field: 'projectId' }],
};

/**
 * 引用字段注册表 — hub 合并前的失效引用清洗（同步毒丸防御）。
 *
 * 设备离线期间的写可能引用此后被物理删除（compact）的实体：hub 直接
 * 物化会触发 FK violation，整个 push 批次反复失败（毒丸）。合并后按本
 * 表清洗 applied 字段：数组引用剔除失效 id、标量引用置 null（对齐
 * compact 的 SetNull 语义）；Task 子实体（Subtask / Attachment）的 taskId
 * 失效则整事件丢弃（孤儿防御）。两端 hub（NestJS SyncHubService / InMemorySyncHub）共用。
 */
export const REFERENCE_FIELDS: Partial<
  Record<SyncEntity, Record<string, { entity: SyncEntity; array?: boolean }>>
> = {
  task: {
    tagIds: { entity: 'tag', array: true },
    blockedByIds: { entity: 'task', array: true },
    projectId: { entity: 'project' },
    headingId: { entity: 'project-heading' },
    areaId: { entity: 'area' },
  },
  project: {
    tagIds: { entity: 'tag', array: true },
    areaId: { entity: 'area' },
    headingId: { entity: 'project-heading' },
  },
  'project-heading': {
    projectId: { entity: 'project' },
    areaId: { entity: 'area' },
  },
  area: { tagIds: { entity: 'tag', array: true } },
  tag: { parentId: { entity: 'tag' } },
  subtask: { taskId: { entity: 'task' } },
  attachment: { taskId: { entity: 'task' } },
};

export function entityDef(entity: SyncEntity): EntityDef {
  return ENTITIES[entity];
}

export function isSyncEntity(value: string): value is SyncEntity {
  return Object.prototype.hasOwnProperty.call(ENTITIES, value);
}

/** wire 上的实体行（不含 id / clocks）。 */
export type WireRow = Record<string, unknown>;

/** 实体表的建表语句；table 缺省为实体表本身（bootstrap 暂存表用同一列定义）。 */
export function entityTableDdl(entity: SyncEntity, table = ENTITIES[entity].table): string {
  const def = ENTITIES[entity];
  const columns = [
    'id TEXT PRIMARY KEY',
    ...def.fields.map((field) =>
      field.json ? `${field.name} TEXT` : `${field.name} ${field.sql}`,
    ),
    "clocks TEXT NOT NULL DEFAULT '{}'",
  ];
  return `CREATE TABLE IF NOT EXISTS ${table} (${columns.join(', ')})`;
}

/** 生成建表 DDL（含 meta / outbox 表）。 */
export function schemaDdl(): string[] {
  const statements: string[] = [];
  for (const entity of SYNC_ENTITIES) {
    statements.push(entityTableDdl(entity));
  }
  statements.push(
    'CREATE TABLE IF NOT EXISTS _engine_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    `CREATE TABLE IF NOT EXISTS _outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL DEFAULT 'write',
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      fields TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0
    )`,
    // 常用查询路径的索引（list 的 where 预过滤）：外键与状态列
    'CREATE INDEX IF NOT EXISTS task_status_trashed ON task (status, trashedAt)',
    'CREATE INDEX IF NOT EXISTS task_project ON task (projectId)',
    'CREATE INDEX IF NOT EXISTS task_heading ON task (headingId)',
    'CREATE INDEX IF NOT EXISTS task_area ON task (areaId)',
    'CREATE INDEX IF NOT EXISTS task_position ON task (position)',
    'CREATE INDEX IF NOT EXISTS subtask_task ON subtask (taskId)',
    'CREATE INDEX IF NOT EXISTS attachment_task ON attachment (taskId)',
    'CREATE INDEX IF NOT EXISTS project_heading_project ON project_heading (projectId)',
    'CREATE INDEX IF NOT EXISTS project_heading_area ON project_heading (areaId)',
    'CREATE INDEX IF NOT EXISTS project_heading_ref ON project (headingId)',
    'CREATE INDEX IF NOT EXISTS tag_parent ON tag (parentId)',
    // Compact 登记（ADR 2026-09-20-device-initiated-delete-requests）：已被物理删除的实体 id，跨会话持久。
    // 只有 id，没有值与时钟——与 hub 的 CompactedEntity 同构。
    // registered_at：本机登记时刻（毫秒），过期清理用（issue 08）。
    `CREATE TABLE IF NOT EXISTS _compacted (
      entity TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      registered_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (entity, entity_id)
    )`,
  );
  return statements;
}
