# ADR: Project Board View (Kanban projection of Project Headings)

Status: implemented

## Problem

Taskora organizes a Project linearly as ungrouped Tasks followed by `Project Heading` sections. While a vertical list fits checklists and sequential reading, workflow-oriented Projects benefit from scanning multiple `Project Heading` groups side by side and dragging Tasks across groups horizontally. Adding a board view must preserve Taskora's Things-style simplicity, local-first sync semantics, and cross-platform consistency (Web, Desktop, Android) without introducing a parallel grouping concept that fights `Project Heading`.

## Decision

Taskora provides a per-Project **Board View** (`Project.viewMode: 'LIST' | 'BOARD'`, default `'LIST'`), gated behind the `projectBoard` optional feature (see [optional feature registry](../architecture/2026-12-14-optional-feature-registry.md)) and styled per [project board surface contract](../design/2026-12-14-project-board-surface-contract.md).

### Data model and sync

- **Columns are `Project Heading`s**: Each unarchived `Project Heading` renders as a column ordered by `Position`. Moving a Task across columns updates `Task.headingId` and `Position`; reordering columns updates `Project Heading.Position` via the existing atomic `useReorderProjectHeadingLayout` write path. Shared layout primitives live in `packages/ui/src/components/project/projectLayout.ts`.
- **Permanent leftmost ungrouped column**: Tasks with `headingId = null` appear in a permanent leftmost ungrouped column (hidden only during `TagFilterBar` filtering when it has no matching Tasks). That column cannot be reordered, archived, or deleted, keeping the board layout stable and ensuring Tasks can always be created ungrouped or dragged back out of Headings.
- **`Project.viewMode` field**: Plain LWW field on `Project` (`ProjectViewMode` enum: `LIST` | `BOARD` | `GRAPH`, default `LIST`; `GRAPH` added in [task dependency graph canvas](2026-12-14-task-dependency-graph-canvas.md)), persisted via Prisma (`20261214120000_project_view_mode`) and Engine `Local Replica` migration `17 → 18`, validated in `Sync Hub` `entity-codec.ts`, included in `Data Package`, and copied on `Duplicate` and `Repeat Project Instance`. `minProtocolVersion` stays unchanged; older hubs/clients ignore or reject only the unknown field.
- **No status column templates or automation**: Board columns do not provide preset workflow templates, WIP limits, or automatic Task completion on drop. Settled Tasks follow existing checkbox, `Unlogged Item`, and `ProjectSettledTasks` semantics.

### Interaction and cross-platform behavior

- **View toggle**: Two-button icon switcher (`List | Board`) next to the Project `…` menu, paired with customizable shortcut `toggleProjectViewMode` (default `⇧⌘B` / `Ctrl+Shift+B` / `Alt+Shift+B`). Both are hidden/disabled when `projectBoard` is off in Settings, falling back to list rendering without mutating `Project.viewMode`.
- **In-column inline expansion**: Clicking a card expands `TaskRowExpanded` (`compact` mode) in place inside the column (`shadow-row-lift`), keeping `Expanded Linger` and `ExpandedTaskToolbar` intact.
- **Drag and drop**: Registers with the single app-level `AppDndProvider` (see [single app-level DndContext](../architecture/2026-10-07-single-app-level-dnd-context.md)) for intra-column reorder, cross-column move, multi-selection drag, `Sidebar Drop`, horizontal column reorder, and `Magic Plus` drop-to-create.
- **Mobile (`< md`)**: Single-column `85vw` horizontal scroll-snap board; disables row horizontal swipe gestures (`Multi-Select Mode` / `SwipeWhenPicker`) while in board mode; switches to `snap-none` during active touch drag so edge auto-scroll crosses columns smoothly.
- **Desktop keyboard `Selection`**: Extends [keymap registry and Selection context](../architecture/2026-09-17-keymap-registry-and-selection-context.md) via `boardNavigation.ts` with 2D navigation (`↑`/`↓` within column, `←`/`→` across adjacent columns) and column-aware `⌘N`, while reusing all global Task/Heading shortcuts.
- **Existing Project features**: `TagFilterBar` hides empty columns and disables drag while filtering; `Hide Later Items` keeps columns visible and merges hidden Tasks back on reorder; `Unlogged Item` stays in place; `ProjectSettledTasks` opens in `ProjectSettledDrawer`; `Review Mode` follows the Project's own `viewMode`.

## Alternatives considered

- **Independent `BoardColumn` entity decoupled from `Project Heading`**: Rejected — introduces a second grouping hierarchy inside every Project, doubles sync/migration/export/duplicate surface area, and dilutes Taskora's Things-inspired minimalism.
- **Fixed Start/Date columns (Anytime / Today / Upcoming / Someday)**: Rejected — duplicates existing Bucket views and prevents custom workflow stages.
- **Built-in fixed progress dimension (Not Started / In Progress / Done) or column templates**: Rejected — user explicitly does not want preset workflow templates, and a "Done" column conflicts with checkbox completion and `Logbook` semantics.
- **Local-only `viewMode` in `localStorage`**: Rejected — whether a Project is organized as a list or board is an intrinsic Project view preference that should follow across devices like `hideLaterItems`.
- **Centered modal editor instead of inline column expansion**: Rejected — breaks Taskora's inline "lift to edit" muscle memory and `Expanded Linger` continuity.
- **Desktop-only board (auto-list on mobile)**: Rejected — user requested horizontal board support on narrow/Android viewports in v1.
- **Auto-hiding the ungrouped column when empty**: Rejected — disappearing once the last ungrouped Task moves into a Heading shifts the board horizontally and removes the drop target for moving Tasks back to ungrouped.
- **`Review Mode` forced to list view**: Rejected — reviewing a board Project benefits from seeing column structure directly while preserving one-click toggle to list.

## Consequences

- List and Board views remain single-source projections over `Project Heading` and `Task.headingId`, keeping `Duplicate`, `Repeat Project Instance`, `Data Package`, Quick Find, and Assistant tools compatible without parallel grouping entities.
- `Local Replica` schema version incremented to 18 (append-only `addColumnIfMissing` for `project.viewMode`), and `MainContent` switches to full-width canvas via `useUiInteractionStore.boardCanvasActive` synchronized in `useLayoutEffect` (zero first-paint width flash, no `QueryClient` coupling in `MainContent`).
- Mobile touch drag across columns relies on toggling `snap-none` while dragging and `BOARD_AUTO_SCROLL` (`threshold: { x: 0.14, y: 0.12 }`); real-device touch feel should be monitored during PR review.
- `CONTEXT.md` documents `Board View` as part of the authoritative domain glossary.
