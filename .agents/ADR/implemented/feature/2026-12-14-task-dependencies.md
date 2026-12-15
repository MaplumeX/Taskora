# ADR: Task Dependencies (explicit DAG with actionable focus)

Status: implemented

## Problem

Taskora organizes work into Areas, Projects, Project Headings, Tasks, and Subtasks, with scheduling (`Scheduled Date` / `Deadline`) and `Later Item` filtering. However, users who plan multi-step or cross-project workflows cannot express that one `Task` cannot start until one or more predecessor `Task`s finish. Without dependency tracking, unactionable downstream tasks clutter `Anytime` alongside immediately actionable work, and users must manually remember execution order when completing prerequisites or running recurring project checklists.

## Decision

Taskora provides an opt-in **Task Dependencies** capability gated behind the `taskDependencies` **Optional Feature** (`defaultEnabled: false`, registered in [optional feature registry](../architecture/2026-12-14-optional-feature-registry.md)). Disabling `taskDependencies` hides all dependency UI, blocked filtering, context actions, and shortcuts without mutating or deleting stored dependency links or `hideBlockedItems` flags.

### Data model and local-first sync

- **Explicit Task-to-Task DAG (`Task.blockedByIds`)**: Each `Task` stores an array of predecessor Task IDs (`blockedByIds: string[]`, sorted and deduplicated) as a field-level LWW JSON column in `Local Replica` (schema migration `18 → 19`) and materialized on `Sync Hub` as a Prisma join table `TaskDependency` (`taskId`, `dependsOnTaskId`, `@@unique([taskId, dependsOnTaskId])`, `onDelete: Cascade` on both sides, migration `20261214150000_task_dependencies`), following the same pattern as `Task.tagIds` / `TaskTag` in [local-first engine](../architecture/2026-09-20-local-first-engine.md).
- **Cross-container scope**: Any non-trashed `Task` may depend on any other non-trashed `Task` across `Project`s, `Area`s, or unfiled tasks. Moving a `Task` preserves its dependencies.
- **Reference scrubbing and compaction**: `REFERENCE_FIELDS.task.blockedByIds = { entity: 'task', array: true }` scrubs compacted/missing predecessor references during hub merges. `Local Replica` `compact('task', ids)` strips compacted task IDs from other tasks' `blockedByIds`. `minProtocolVersion` stays at `5`.
- **Three-layer cycle defense** (aligned with [nested tags](2026-10-06-nested-tags.md)):
  1. Write paths (REST 400 in `TasksService`, Engine validation in `task-backend.engine.ts`, and interactive graph wiring via `@taskora/shared`'s `blockedByCreatesCycle`) reject self-dependencies and cycles.
  2. `Sync Hub` runs `repairEntity` with a `taskBlockedBy` probe after every merge touching `blockedByIds`, stripping any predecessor ID from which the task itself is reachable and writing the repair with a winning virtual-device-0 clock so all devices converge.
  3. Read paths guard graph traversal with a `visited` set (`canReachPredecessor` in `packages/shared/src/task-dependencies.ts`) so transient un-repaired cycles never loop.
- **Synced `hideBlockedItems` on `Project` and `Area`**: Plain LWW boolean column (`default: false`) on `Project` and `Area` (mirroring `hideLaterItems`), synced across devices and included in `Data Package`.
- **Hydrated summaries on read**: Both Engine (`buildDependencyIndex` in `packages/api/src/engine/mappers.ts`) and REST (`TASK_DEPENDENCY_INCLUDE` / `mapTaskDependencies` in `packages/backend/src/tasks/task-dto.mapper.ts`) batch-hydrate `blockedBy?: TaskDependencyRef[]` and `blocks?: TaskDependencyRef[]` (`{ id, title, status, trashedAt, projectId, areaId }`) so cross-project dependency status and jump targets render without per-row waterfalls. `useTaskQuery` widens its Engine live-query dependency from row-scoped to `'task'` only while `taskDependencies` is enabled, preserving row-scoped precision when the feature is off.

### Blocking semantics and lifecycle rules

- **Unblocking rule**: A predecessor blocks a `Task` iff the predecessor exists and is `ACTIVE` with `trashedAt == null` (including `Later Item`s and tasks inside `Later Project`s). Predecessors that are `Settled` (`Completed` or `Cancelled`), in `Trash`, or pruned into `Archived Logbook` do not block. Moving a predecessor to `Trash` retains the link so `Put Back` restores blocking; `Empty Trash` / Compact removes it permanently.
- **View behavior when `taskDependencies` is enabled**:
  - `Anytime`: hides blocked tasks by default; renders a bottom `BlockedItemsToggle` (`显示 N 个被阻塞任务` / `隐藏被阻塞任务`) as view-local state (`useUiInteractionStore.anytimeShowBlocked`, reset on unmount). Newly blocked expanded tasks honor `Expanded Linger`.
  - `Today`: retains scheduled (`≤ today`) and `Deadline ≤ today` tasks, showing blocked visual treatment without hiding them.
  - `Project` / `Area`: shows blocked tasks dimmed by default; controlled by synced `hideBlockedItems` via `BlockedItemsToggle` alongside `LaterItemsToggle`. In `Board View`, hidden blocked tasks merge with hidden later tasks into `hiddenTaskIds` so columns remain visible and drag-reorders preserve hidden positions.
  - `Tag` detail: view-local hide/show toggle.
  - Locked completion: when `taskDependencies` is enabled, blocked active tasks render a monochrome lock glyph inside the checkbox slot (`aria-disabled="true"`, hover tooltip naming active predecessors) and cannot be completed via checkbox, context menu, multi-select toolbar, or `complete` keyboard shortcut until predecessors are settled/trashed or unlinked (cancelling a blocked task remains allowed).
  - Reveal continuity: `Quick Find` and clicking a predecessor/successor link via `useRevealTask` automatically unhide blocked items on the target `Project`, `Area`, or `Anytime` view.
- **Duplicate, Repeat, and Data Package**:
  - `Repeat Project Instance` and Project `Duplicate` remap intra-project `blockedByIds` to the newly created task IDs via `copyProjectContents` and drop dependencies pointing outside the project; copied tasks are written in `topologicalTaskOrder` so FK constraints hold; `hideBlockedItems` resets to `false` (matching `hideLaterItems`).
  - Single-Task `Duplicate` and single-Task `Repeat Instance` reset `blockedByIds` to `[]`.
  - `Data Package` (`Import as Copy`) topologically sorts imported `Task` rows by `blockedByIds` (`topologicalTasks` in `import-plan.ts`, cycle-safe) so remapped `TaskDependency` rows satisfy FK constraints in a single transaction.

### Interaction and visual contract

- **Zero new color tokens** (constrained by [things3 visual language](../design/2026-09-27-things3-visual-language.md) and [project board surface contract](../design/2026-12-14-project-board-surface-contract.md)): Blocked task titles use `text-muted-foreground` (no lowered opacity) paired with a monochrome locked checkbox (`Lock` icon inside the 14px checkbox slot with hover tooltip; `TaskBlockedBadge` remains available for non-checkbox contexts). List views keep `MainContent`'s `max-w-3xl` container; Board View retains full-width canvas.
- **Daily workflows**: Inline predecessor/successor display, click-to-reveal, and removal via `TaskDependencySection` inside `TaskRowExpanded` (omitting inline add-predecessor buttons across expanded cards; cross-project labels and `44px` touch rows on `< md`), visual drag-to-connect in [Dependency Graph View](2026-12-14-task-dependency-graph-canvas.md), single-task context/toolbar action「新建后续任务」(`useCreateSuccessorTask`), multi-selection context/`MultiSelectToolbar` action「按顺序串联依赖」(`useChainTasks`, single `Undo` step), feature-gated shortcut `toggleBlockedItems` (default `⇧⌘U` / `Ctrl+Shift+U` / `Alt+Shift+U`), and `Assistant` tool read/write support for `blockedByIds`.
- **Phase 2 visual dependency graph**: A per-Project visual dependency graph canvas (`ProjectViewMode.GRAPH` with synced `Task.graphPosition`) is delivered on top of this data model in [task dependency graph canvas](2026-12-14-task-dependency-graph-canvas.md).

## Alternatives considered

- **OmniFocus-style Sequential Project mode only**: Rejected — cannot express multi-predecessor fan-in (`A, B → C`) or cross-project dependencies, and conflicts with `Board View` column ordering.
- **Hybrid explicit DAG + Sequential Project mode**: Rejected — combining implicit `Position`-based blocking with explicit edges creates confusing precedence rules during drag-reorder, `Later Item` ordering, and `Board View` switching.
- **Dedicated `task-dependency` sync entity instead of `Task.blockedByIds`**: Rejected — adding a new `SyncEntity` multiplies protocol, Delete Request, bootstrap paging, and compaction surface area for an optional feature while still requiring hub-side cycle breaking; `Task.blockedByIds` matches the proven `Task.tagIds` LWW tradeoff.
- **Show blocked tasks everywhere by default (no default hiding in `Anytime`)**: Rejected — dilutes `Anytime`'s role as the immediately actionable view.
- **Allow direct checking off of blocked tasks (OmniFocus-style soft completion)**: Rejected — user prefers Taskheat-style strict lock semantics on the checkbox, context menu, multi-select toolbar, and keyboard shortcut while still keeping blocked tasks visible in `Today` so `Deadline ≤ today` guarantees hold.
- **Keep `Cancelled` predecessors blocking until manually unlinked**: Rejected — conflicts with `Settled` semantics in `CONTEXT.md` and adds cleanup churn whenever a prerequisite is abandoned.
- **Clear dependencies on Project `Duplicate` / `Repeat Project Instance`**: Rejected — breaks recurring checklist workflows that rely on preserving internal task order across cycles.
- **View-local hide toggle on `Project` / `Area` instead of synced `hideBlockedItems`**: Rejected — user explicitly chose synced per-Project/Area persistence matching `hideLaterItems`.
- **Bundle Taskheat-style visual flowchart canvas into Phase 1**: Rejected — staging the data model, sync, blocking derivation, and list/inline workflows first delivers an independently usable release without coupling canvas layout complexity into the core engine changes.

## Consequences

- `Local Replica` schema version increments from 18 to 19 (append-only `addColumnIfMissing` for `task.blockedByIds`, `project.hideBlockedItems`, `area.hideBlockedItems`), and Prisma adds `TaskDependency` plus `hideBlockedItems` columns on `Project` and `Area` (`20261214150000_task_dependencies`); `minProtocolVersion` stays at 5.
- Shared cycle helpers (`canReachPredecessor`, `blockedByCreatesCycle`) live in `@taskora/shared` and are re-exported by `@taskora/engine`, keeping `@taskora/ui` decoupled from `@taskora/engine`.
- Two offline devices simultaneously adding different predecessors to the same task converge to the newer HLC `blockedByIds` array (same accepted field-level LWW tradeoff as `Task.tagIds`).
- `CONTEXT.md` documents **Task Dependency（任务依赖）**, **Blocked Task（被阻塞任务）**, and **Hide Blocked Items（隐藏被阻塞项）** in the authoritative domain glossary.
- Visual flowchart / dependency graph canvas (Phase 2) is built on top of `Task.blockedByIds` and hydrated `blockedBy`/`blocks` in [task dependency graph canvas](2026-12-14-task-dependency-graph-canvas.md).
