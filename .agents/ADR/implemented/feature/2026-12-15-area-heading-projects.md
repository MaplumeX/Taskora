# ADR: Area Heading Projects (Projects grouped under Area Headings)

Status: implemented

## Problem

[Area Headings](2026-12-15-area-headings.md) extended `Heading` (`project-heading`) so an `Area` can organize its direct `Task`s into static sections, while active `Project`s in the same `Area` remained in a flat list pinned above `ProjectTaskLayout`. Users who organize an `Area` by themes, horizons, or workstreams want `Project`s to live inside those same `Area` `Heading`s alongside direct `Task`s, without introducing a parallel grouping entity, breaking local-first sync compatibility, or coupling Area order with feed ordering (`Feed Position`).

## Decision

Any `Project` belonging to an `Area` may optionally reference an `Area` `Heading` via a nullable `Project.headingId` field, reusing the existing `project-heading` sync entity and `ProjectHeading` table. This extends [Area Headings](2026-12-15-area-headings.md) without superseding its existing invariants.

### Data model and sync

- **Nullable `Project.headingId`**: `Project.headingId` is added via Prisma migration `20261215150000_area_heading_projects` (`ON DELETE SET NULL`, `@@index([headingId])`, with named Prisma relations `"ProjectHeadings"` and `"AreaHeadingProjects"` between `Project` and `ProjectHeading`) and `Local Replica` migration `21 → 22` (`project.headingId` column + index `project_heading_ref`). Sync protocol remains v7 and `Data Package` remains format 1.
- **Reference scrubbing & compact cleanup**: `REFERENCE_FIELDS.project` registers `headingId → project-heading` and `COMPACT_NULL_REFS['project-heading']` includes `{ entity: 'project', field: 'headingId' }`, ensuring deleting an `Area` or `Heading` clears `Project.headingId` deterministically on both hub and device replicas.
- **LWW invariants**: Under [local-first engine](../architecture/2026-09-20-local-first-engine.md), `repairEntity('project')` (backed by `SyncHubService.loadHeadingOwner` and `InMemorySyncHub`) keeps `Project.headingId` only when the referenced heading has `projectId === null && areaId === project.areaId`. Moving a `Project` to another `Area` or clearing `areaId` clears `headingId` unless a valid heading in the target `Area` is explicitly supplied in the same update.
- **Data Package import ordering**: `buildImportPlan` splits `project-heading` writes into Area headings (`projectId == null && areaId != null`, written after `area` and before `project`) and Project headings (`projectId != null`, written after `project` and before `task`), preventing a table-level FK ordering cycle between `Project.headingId` and `ProjectHeading.projectId`.

### Domain rules & lifecycle

- **Duplicate, Repeat & Put Back**: `Duplicate` and `Repeat Project Instance` inherit `headingId` from the source `Project`. Updating `headingId` on a trashed `Project` triggers implicit `Put Back` (`projectUpdatePutsBack`), matching `areaId`.
- **Move & Convert Heading**:
  - Moving an Area `Heading` to another `Area` migrates its `Project`s (`areaId` updated, `headingId` preserved) alongside its direct `Task`s.
  - When a `Heading` has any non-trashed `Project`, moving it into a `Project` and `Convert to Project` are disallowed in both UI (`HeadingMovePicker` `areaOnly` mode; convert action omitted) and write paths (`HeadingContainsProjectsError` / HTTP 400). If a `Heading` with no live projects is moved into a `Project`, any trashed projects still referencing it have `headingId` cleared.
- **Delete & Archive Heading**:
  - Deleting a `Heading` soft-trashes its non-trashed `Project`s via `planHeadingProjectsDelete` (cascading to each project's live tasks) alongside direct `Task`s, then physically deletes the `Heading`; `Put Back` restores those projects without `headingId`.
  - Archiving a `Heading` prompts a confirmation dialog when active `Project`s are present, then completes active non-trashed `Project`s and their remaining active tasks (`planHeadingProjectsArchive`, without spawning `Repeat Instance`s) alongside direct active `Task`s. Completed logged projects under an archived Area `Heading` appear grouped inside `AreaDetail`'s `ProjectSettledTasks`.
  - **Auto-unarchive invariant**: An archived Area `Heading` cannot hold active non-trashed `Project`s. Creating, moving, reopening, putting back, duplicating, or deriving a repeat instance of an active `Project` into an archived `Heading` — including reopening a completed `Project` via reopening/adding a `Task` inside it (`planParentReactivation`) — automatically unarchives that `Heading`.

### Layout, ordering & interaction

- **In-section layered layout (Projects above Tasks)**: `AreaDetail` folds active `Project`s into `ProjectTaskLayout` so `UNGROUPED` and each `Heading` render active `Project`s above direct `Task`s, separated by vertical spacing (`mb-1.5`) with zero extra divider lines per [Things 3 visual language](../design/2026-09-27-things3-visual-language.md). Projects retain `Project.position` and Tasks retain `Task.position`; both drag freely across `UNGROUPED` and any `Heading` using FLIP previews isolated by `ownLayoutKey`.
- **Atomic layout persistence**: `ReorderProjectHeadingLayoutDto` accepts optional `ungroupedProjectIds` and `groups[].projectIds` (omitted for `Project` owners). Persisting an Area layout updates heading order, task grouping/positions, and project grouping/positions in a single transaction / `Undo` step, using `mergeSlotOrder` to merge the Area's visual project order into the user's global `Project.position` slots without disturbing other Areas or `flatParentOrder`.
- **Flat Sidebar & bottom Later Items**: Desktop Sidebar, Mobile Home, `All Projects`, `Grouped View`, and Task `MovePicker` remain flat without rendering Area `Heading`s. Same-Area Sidebar reorder preserves `Project.headingId`; cross-Area / standalone drags and `Sidebar Drop` onto another Area clear `headingId` via `planProjectUpdate`. `Later Project`s preserve `headingId` in storage while remaining in `AreaDetail`'s bottom `LaterItemSections` (passed via `hiddenProjectIds` and merged back at original slots on reorder).
- **`ProjectMovePicker`**: Lists `No Area`, then each `Area` with its active `Heading`s indented underneath (`isNested`), allowing one-step moves to an `Area` or directly into an Area `Heading`.

## Alternatives considered

- **Interleave Projects and direct Tasks in a single mixed-order list inside each Heading**: Rejected — requires either a third position field (`areaPosition`) or coupling Area order to `Project.feedPosition` (causing Area drags to scramble Today / Someday feed ordering), while substantially increasing cross-type drag and keyboard reorder complexity.
- **Render Area Headings as a third hierarchy level in Desktop Sidebar / Mobile Home**: Rejected — increases sidebar density and complicates `Sidebar Selection`, cross-Area multi-drag, and Mobile Home `Magic Plus`; keeping Sidebar flat preserves Things 3 visual calm while `Project.headingId` stays forward-compatible if sidebar grouping is ever added.
- **Keep Later Projects inline inside their Area Heading instead of bottom `LaterItemSections`**: Rejected — diverges from `CONTEXT.md`'s Area `Later Item` definition and creates inconsistency with direct Area `Later Item` Tasks, which settle at the bottom while preserving `headingId`.
- **Allow Move-to-Project / Convert-to-Project on Headings with Projects by detaching Projects to ungrouped**: Rejected — silently breaks apart the user's grouping when they expect the whole section to move or convert.
- **Block archiving a Heading while it still contains active Projects**: Rejected — breaks symmetry with archiving Headings containing active Tasks; a confirmation dialog when active Projects exist guards against accidental bulk completion while keeping archive semantics uniform.
- **Keep `ProjectMovePicker` Area-only (require dragging on `AreaDetail` to assign Headings)**: Rejected — forces extra navigation when moving a Project from Sidebar or `ProjectDetail`; indenting active Area Headings mirrors Task `MovePicker`'s Area → Project hierarchy.

## Consequences

- `Area` `Heading`s unify grouping for both `Project`s and direct `Task`s across one entity (`project-heading`), one drag/keyboard layout engine (`ProjectTaskLayout`), one atomic layout reorder endpoint, and one settled panel (`ProjectSettledTasks`), with zero sync protocol or `Data Package` format version bump.
- `Local Replica` schema version increments from 21 to 22 (`project.headingId` + `project_heading_ref` index); older client binaries attempting to open a v22 replica raise `ReplicaSchemaTooNewError` and require re-bootstrapping from Sync Hub.
- Named Prisma relations (`"ProjectHeadings"` and `"AreaHeadingProjects"`) disambiguate the dual FK between `Project` and `ProjectHeading` while preserving existing field names (`headings`, `project`).
- `CONTEXT.md` updates `Area` and `Heading` definitions to reflect grouped `Project`s and their move/convert/archive/delete semantics.
