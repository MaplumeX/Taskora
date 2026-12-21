# ADR: Local Replica concurrency, query hydration, and instant task creation

Status: implemented

## Problem

In Taskora's local-first desktop app ([the local-first engine decision](2026-09-20-local-first-engine.md)), creating a task with in-app shortcuts (`⌘N` / `Ctrl+N` / `Space`) exhibited noticeable, intermittent latency before the new expanded task card appeared. Four structural issues compounded on the hot path:

1. **Single-connection lock & per-statement IPC blocking**: Desktop and mobile `ReplicaDb` held a single `rusqlite::Connection` behind a `Mutex`, and `LocalReplica` serialized every transaction on one `writeChain` while blocking all reads via `readGate()` whenever a write transaction was open. Because transactions issued every SQL statement as a separate Tauri IPC call, background sync (`applyRemoteBatch`, `stageSnapshot`, `finishBootstrap`) or `focus`-triggered sync held `activeTx` and `writeChain` across hundreds of round trips, stalling user-initiated reads and writes.
2. **Full-table scans & N+1 detail subscriptions**: `createTask` scanned the entire `task` table just to compute the trailing `Position`; `dependencyIndexFor` scanned the entire `task` table unconditionally; and every collapsed `TaskItem` mounted its own `useTaskQuery(task.id)` solely to render subtask/attachment badges. When [task dependencies](../feature/2026-12-14-task-dependencies.md) were enabled, creating one task invalidated every mounted `TaskItem`, triggering N+2 full-table scans over IPC.
3. **Synchronous UI blocked on persistence**: `useCreateTask`'s optimistic patch only updated `['tasks']` and omitted `['feed']` (Inbox, Today, Upcoming, Anytime, Someday), while `handleAddTask` / `newTaskBelow` waited for `onSuccess` before calling `setExpandedId(created.id)`.
4. **Two-write positioning for `Space` (`newTaskBelow`)**: Creating a task below the selected row inserted at the end and then fired a second `reorderTasks` write after `onSuccess`, causing an extra round trip and visual jump.

## Decision

All three layers are upgraded without changing the sync wire protocol version, LWW/HLC merge rules, or SQLite schema:

- **WAL dual-connection & batched SQL transactions**:
  - `SqlStorage` (`packages/engine/src/storage.ts`) supports optional `supportsConcurrentReads`, explicit write-connection reads (`writeAll` / `writeConnAll`) for in-transaction read-your-writes visibility, and atomic `runBatch(statements)` (`executeBatch`). `migrateReplica` binds its transaction reads to the write connection via `writeConnAll`.
  - Desktop and mobile `ReplicaDb` (`packages/{desktop,mobile}/src-tauri/src/sqlite.rs`) open paired WAL write (`busy_timeout = 5000`, `foreign_keys = ON`) and read-only (`SQLITE_OPEN_READ_ONLY`, `busy_timeout = 5000`) connections behind separate `Mutex`es (fixed `write → read` lock order on user switch, dropping old handles first), and expose `sql_batch` and `sql_write_all` alongside `sql_all` (routed to the read connection). Web's OPFS worker (`packages/frontend/src/engine/sqlite-protocol.ts`, `worker-storage.ts`) implements single-transaction `batch` while keeping `supportsConcurrentReads: false`.
  - `LocalReplica` (`packages/engine/src/replica.ts`) uses a two-level write priority queue (`high` for local user writes `create`/`update`/`updateMany`/`requestDelete`; `normal` for background sync and maintenance), bypasses `readGate()` when `supportsConcurrentReads` is true, and executes `createInternal`, `updateMany`, `applyRemoteBatch`, `stageSnapshot`, and `deleteOutbox` via `runBatchTx`. Large `applyRemoteBatch` and `stageSnapshot` payloads run in 200-row chunks so local writes preempt between chunks; `applyRemoteBatch` commits `syncCursor` only in its final chunk (idempotent on crash replay via LWW).
  - Desktop main/secondary windows and Web schedulers enforce a 5-second cooldown after a successful sync on `focus`-triggered pulls whenever `pendingCount() === 0`; Event Stream remote hints, local write debounce, and the 30-second periodic timer are unchanged.
- **Indexed queries, sparse dependency index, and lightweight list counts**:
  - `LocalReplica`, `Engine`, and `TabEngine` ([the desktop secondary windows proxy decision](2026-10-11-desktop-secondary-windows-proxy-main-engine.md)) expose `maxPosition`, `positionNeighbors`, and `countByField`, plus `{ nonEmptyJsonArray: true }` filtering in `ListWhere`.
  - `TaskResponseDto` and `TaskFeedItem` carry optional `subtaskCount?: number` and `attachmentCount?: number`, populated by `countByField` in `task-backend.engine.ts` and Prisma `_count` in `TasksService.findAll` / `FeedService.findAll` / `FeedService.logbookArchive`. `TaskSubtasksBadge` and `TaskAttachmentsBadge` read counts first and fall back to array lengths for older hubs.
  - Collapsed `TaskItem` rows pass `{ enabled: expanded || detailsMounted }` to `useTaskQuery(task.id)`, eliminating N+1 detail subscriptions on lists.
  - `dependencyIndexFor` scans only rows with non-empty `blockedByIds` and their referenced predecessors; freshly created dependency-free tasks skip `dependencyIndexFor` (and `tagIndex` when `tagIds` is empty); `createTask`, `duplicateTask`, `deriveRepeatInstance`, `convertTaskToProject`, `createArea`, and `convertProjectHeadingToProject` use indexed `maxPosition` / `positionNeighbors`.
- **0ms optimistic creation & per-ID creation barrier**:
  - In-app creation entry points (`useContentBottomActions`, `KeyboardShortcuts`, `ProjectBoardLayout`, `ProjectGraphLayout`) generate `id = crypto.randomUUID()` synchronously, call `setExpandedId(id)` and `setSelection([id])` on the same frame, and pass `id` through `CreateTaskDto`.
  - `useCreateTask` optimistically inserts into both `['tasks']` and matching `['feed', view]` entries (via `taskMatchesView`, placing after `afterTaskId` when provided), replaces in-place on `onSuccess` (reconciling `expandedId`/`selection` if a mock or legacy server overrides `id`), and rolls back cache plus expansion/selection on `onError`.
  - `packages/api/src/api/tasks.api.ts` maintains a per-ID `pendingCreates` barrier so follow-up reads or mutations (`getTask`, `updateTask`, `reorderTasks`, `completeTask`, `deleteTask`, `createSubtask`, etc.) targeting an in-flight created ID wait for creation to settle before hitting Engine or REST.
  - `afterTaskId` is kept client-only (`CreateTaskOptions`, stripped before REST `POST /tasks` to stay compatible with older hubs running `forbidNonWhitelisted: true`): Engine mode computes the exact neighbor `Position` in one write, while REST fallback retains `create + reorderTasks` behind the barrier.

## Alternatives considered

- **Single SQLite connection with batching only**: Smaller Rust change, but concurrent UI reads would still block behind `bootstrap` table swaps and large remote batches.
- **In-memory JS mirror of Local Replica**: Near-zero read latency, but violates SQLite-as-single-source-of-truth in [the local-first engine decision](2026-09-20-local-first-engine.md) and conflicts with cross-window `TabEngine` proxying.
- **Desktop-only native SQLite changes (skipping mobile/web adapters)**: Narrower scope, but causes `desktop` and `mobile` `sqlite.rs` to diverge immediately and leaves web without batch transactions.
- **Keep per-row `useTaskQuery` in collapsed `TaskItem`s**: Avoids DTO/UI changes, but leaves O(N) live queries firing on every list change.
- **Hydrate full `subtasks` and `attachments` arrays on list queries**: Avoids adding count fields, but wastes memory and IPC/HTTP bandwidth transferring unused child details for every collapsed row.
- **Pure in-memory draft row on shortcut**: Zero DB write until commit, but alters existing product semantics (immediate task creation, setting fields/subtasks/drag immediately, single-step `⌘Z` undo).
- **Keep expanding on `onSuccess`**: Minimal frontend change, but still exposes visible delay under cold reads, secondary-window proxying, or REST fallback.
- **Add `afterId` to REST `CreateTaskDto`**: Unifies Engine and REST positioning, but fails with HTTP 400 against older hubs enforcing `forbidNonWhitelisted: true` during REST fallback.
- **Keep unthrottled `focus` sync**: Catches changes on SSE disconnect immediately on rapid Alt-Tabbing, but triggers redundant `/sync/pull` requests and status churn on every window switch.

## Consequences

- **Interactive latency decoupled from sync & list size**: In-app task creation expands on frame 0 via pre-generated UUID, Engine creation avoids full-table scans and executes in a single batched transaction, and collapsed lists hold zero per-row detail subscriptions.
- **Strict in-transaction read routing**: Any read inside `LocalReplica.tx()` or `migrateReplica` must go through `writeConnAll` / `writeAll`; hitting the WAL read-only connection inside an open transaction would miss uncommitted writes.
- **List query invalidation includes child entities**: `useTasksQuery` and `useFeedQuery` subscribe to `'subtask'` and `'attachment'` changes so `subtaskCount` / `attachmentCount` stay fresh; `watchQuery`'s `replaceEqualDeep` suppresses React re-renders when counts are unchanged.
- **Zero schema or protocol migration**: Existing Local Replicas and Sync Hubs require no migration or version bump; rollback is a pure code revert.
