# ADR: Area Headings (shared Heading entity across Projects and Areas)

Status: implemented

## Problem

Taskora previously restricted static grouping headings (`Project Heading`) to Projects. Users who keep ongoing direct Tasks inside an `Area` without wrapping every cluster into a `Project` had no way to organize those direct Tasks into visual sections, and all heading i18n keys and Chinese copy lived under the `project` namespace with project-specific wording（「项目分组标题」）. Extending headings to Areas must preserve local-first sync compatibility, cross-container moves (Project ↔ Area), Area deletion semantics, and Area's existing `Later Item` layout.

## Decision

Headings (`Heading` / 分组标题) belong to **either** a `Project` **or** an `Area` (mutually exclusive), backed by the existing `project-heading` sync entity and `ProjectHeading` table rather than a new entity type.

### Data model and sync

- **Mutually exclusive `projectId` / `areaId`**: `ProjectHeading.projectId` becomes nullable and `ProjectHeading.areaId` (`onDelete: Cascade`) is added via Prisma migration `20261215120000_area_headings` and `Local Replica` migration `20 → 21` (`project_heading.areaId` + index). Sync protocol stays on v7 and `Data Package` stays on format 1.
- **Cascade and reference rules**: Deleting an `Area` physically deletes its headings (`DELETE_CASCADES.area` on devices and `onDelete: Cascade` on hub, matching [device-initiated delete requests](../architecture/2026-09-20-device-initiated-delete-requests.md)); direct Tasks move to `Trash` and lose `headingId` via `SetNull` / `COMPACT_NULL_REFS`. `REFERENCE_FIELDS` covers `project-heading.{projectId, areaId}`, and `scrubReferences` drops an orphan heading event if scrubbing a dead parent leaves both `projectId` and `areaId` null.
- **LWW invariants**: Under [local-first engine](../architecture/2026-09-20-local-first-engine.md), `repairEntity` enforces two deterministic rules:
  - On `project-heading`: if concurrent moves leave both `projectId` and `areaId` non-null, `projectId` wins and `areaId` is cleared.
  - On `task` (R4): a `headingId` is kept only when the Task matches its heading's owner (`task.projectId === heading.projectId`, or `task.projectId === null && task.areaId === heading.areaId`). Changing a Task's `projectId` or `areaId` clears `headingId`.
- **Cross-container operations**:
  - `Move`: Headings move between any open `Project` and any `Area` (`HeadingMovePicker` reuses `buildMoveTargets` excluding Inbox); Tasks follow the heading's new owner, retain `headingId`, and clear `graphPosition`.
  - `Convert to Project`: Converting an Area heading creates a `Project` in that Area and moves its Tasks into the new Project while clearing both `areaId` and `headingId`.
  - `Data Package` import: `project-heading` rows are valid when either `projectId` or `areaId` maps to an imported parent; otherwise they are skipped as `missing-parent`.

### UI, interaction, and i18n

- **Area page layout**: `AreaDetail` renders direct Tasks and Area headings via the shared `ProjectTaskLayout` (`selectionRank = 1`, below active Projects and above `LaterItemSections`). Direct `Later Item` Tasks remain in `LaterItemSections` at the bottom and are passed to `ProjectTaskLayout` via `hiddenTaskIds` so heading/task reorder merges them back at their original slots (`mergeHiddenTasks`).
- **Dnd surface isolation**: Because `AreaDetail` mounts both `ProjectTaskLayout` and `LaterItemSections`'s `GroupedFeedListView` inside the [single app-level DndContext](../architecture/2026-10-07-single-app-level-dnd-context.md), `ProjectTaskLayout` scopes `owns` and collision targets to IDs present in its own layout (`ownLayoutKey`) rather than bare `task:` prefixes.
- **Creation, archived headings, and Quick Find**: `useContentBottomActions` enables `showAddHeading` on Area detail pages (driving bottom bar, `newHeading` / `newHeadingWithSelection` shortcuts, and `Magic Plus` left-edge split). `AreaDetail` renders `ProjectSettledTasks` for direct settled Tasks and archived Area headings (hidden when empty). Quick Find indexes unarchived Area headings alongside Project headings in sidebar parent order and routes to `/areas/:id`.
- **Dedicated `heading` i18n namespace**: All heading strings move out of `project.json` into `packages/api/src/i18n/locales/{zh,en}/heading.json` (namespace `heading`), replacing project-only Chinese wording（「项目分组标题」）with owner-agnostic wording（「分组标题」）, including shortcut and Assistant tool labels.

## Alternatives considered

- **Introduce a separate `area-heading` sync entity and `AreaHeading` table**: Rejected — duplicates sync codecs, migrations, REST routes, Quick Find, Data Package handling, and Assistant tools, and makes moving a heading between a Project and an Area a cross-entity delete+recreate with `Task.headingId` re-pointing.
- **Rename sync entity `'project-heading'` to `'heading'`**: Rejected — breaks wire compatibility and forces a minimum sync protocol version bump and multi-step replica migration (as in [nested tags](2026-10-06-nested-tags.md)) solely for an internal identifier rename.
- **Keep heading keys inside `project.json` and only edit the Chinese copy**: Rejected — leaves Area components depending on `project:*` i18n keys for a cross-entity concept that no longer belongs only to Projects.

## Consequences

- `Project` and `Area` share one heading entity, one drag/keyboard layout engine, one move picker, and one Quick Find pipeline, with zero sync protocol version bump.
- Wire entity name (`'project-heading'`), Prisma model (`ProjectHeading`), and REST prefix (`/project-headings`) remain historically named even though the domain concept and `heading` i18n namespace are owner-agnostic.
- `Local Replica` schema version increments from 20 to 21 (`project_heading.areaId` + index), and `CONTEXT.md` updates `Area`, `Heading`, and `Magic Plus` definitions to reflect Area headings.
- Extended by [Area Heading Projects](2026-12-15-area-heading-projects.md) so `Area` headings also group `Project`s via `Project.headingId` alongside direct `Task`s.
