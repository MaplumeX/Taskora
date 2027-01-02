# ADR: Calendar month view enhancements within Things-style boundaries

Status: implemented

## Problem

The `/calendar` view was previously a mostly read-only 6×7 month grid that only rendered `Task` items by `Scheduled Date`, `Calendar Event` items, and `Repeat Preview` items:

- Users could not reschedule a task by dragging it to another day on the grid, nor create a task directly for a chosen date from `CalendarDaySheet` (add-task chrome is hidden on `/calendar`).
- Scheduled `Project` items (including `Later Project`) and active `Deadline` items (especially tasks with a `Deadline` but no `Scheduled Date`, or a `Deadline` on a different day than their `Scheduled Date`) were absent from `/calendar`, even though `Upcoming` and `Deadlines` already surfaced them.
- `/calendar` was the only primary view without `TagFilterBar` (`Effective Tags` filtering), and settled (`Completed` / `Cancelled`) tasks shared equal priority with active tasks inside tight cells, pushing active tasks into `+N` overflow.
- Navigation was limited to previous/next month buttons without year-month quick jumping or keyboard month stepping, clicking a task chip required a second click inside `CalendarDaySheet` to expand it, `Blocked Task` chips did not reflect `taskDependencies`, and `Calendar Event` chips used a left colored border (`border-l-*`) that diverged from `CalendarEventRow` and `DESIGN.md`.

At the same time, `Upcoming` already owns the 7-day linear list, upcoming month groups, and `Magic Plus` scheduling flow, and Taskora's design system ([Things 3 visual language](../design/2026-09-27-things3-visual-language.md)) requires calm, paper-like surfaces without heavy multi-pane calendar workbenches or time-blocking toolbars.

## Decision

`/calendar` remains a calm, purely monthly spatial overview that complements `Upcoming` without changing the date-only `Task` data model or adding new views/panes:

### 1. Day bucketing, domain coverage, and ordering

- `/calendar` stays a full-width 6×7 month canvas with floating `CalendarDaySheet` (`md:w-[28rem]` centered card on desktop; mobile `< 768px` bottom sheet later superseded by [mobile calendar split view](2026-12-31-mobile-calendar-split-view.md)), constrained by [Things 3 visual language](../design/2026-09-27-things3-visual-language.md), [calendar dates and account time zone](../architecture/2026-09-26-calendar-dates-and-account-time-zone.md), and [calendar subscriptions fetched by hub](../architecture/2026-10-10-calendar-subscriptions-fetched-by-hub.md).
- `groupCalendarDayBuckets` (`packages/api/src/utils/calendarGrid.ts`) projects four domain item classes onto each day alongside `Calendar Event` and `Repeat Preview`:
  - **Scheduled `Project`** (including `Later Project`) by `scheduledDate` (`useProjectsQuery`).
  - **Scheduled `Task`** by `scheduledDate` (`useScheduledTasksQuery`).
  - **Active `Deadline` anchors** (`Project` and `Task` from `useFeedQuery('deadlines')`) on their `dueDate`. When an item has `scheduledDate === dueDate`, it is deduplicated into the scheduled entry (retaining red deadline styling and a same-day red flag) rather than rendered twice on the same day.
- Day cells (`CalendarDayCell`) render chips in strict priority order so history never crowds out active work:
  1. `Calendar Event` (hidden when tag-filtering)
  2. Active scheduled `Project` (mini `ProjectProgressPie`)
  3. Active scheduled `Task`
  4. Active cross-day / unscheduled `Deadline` anchor (red `Flag` icon + `bg-deadline/15`, read-only anchor — never draggable)
  5. Settled `Project` / `Task` (hidden when `hideSettled` is enabled)
  6. `Repeat Preview` (hidden when tag-filtering)
- `TagFilterBar` filters scheduled tasks, scheduled projects, and deadline items via `useEffectiveTags()`. While a tag filter is active, `Calendar Event` and `Repeat Preview` are hidden (matching `Today` and `Upcoming`).
- A single quiet ghost toggle button in the calendar header toggles `hideSettled` (default `false`, page-local state — no new synced preference field).

### 2. Direct scheduling, click-to-expand, and visual alignment

- **Desktop cross-day drag-to-reschedule**: `CalendarMonthGrid` registers with the shared `AppDndProvider` ([single app-level DndContext](../architecture/2026-10-07-single-app-level-dnd-context.md)) via `useDndSurface` using unique ID prefixes (`cal-task:<id>` draggables, `cal-day:<YYYY-MM-DD>` droppables), live `pointerWithin` collision detection, and `sidebarPayload` for `Sidebar Drop`. Only desktop scheduled `Task` chips are draggable; dropping on another day calls `updateTask.mutate({ id, data: { start: Start.ANYTIME, scheduledDate: targetKey } })`, preserving `Repeat Exception` and `Undo`.
- **Click-to-expand & accessible cell markup**: The outer day cell uses `<div role="button" tabIndex={0}>` (handling `Enter`/`Space` on self) so task chips are valid `<button type="button">` elements without nested buttons. Clicking a task chip opens `CalendarDaySheet` and immediately expands that task (`setExpandedId(task.id)`); clicking empty cell space, the day number, or `+N` opens `CalendarDaySheet` without auto-expanding a task.
- **In-sheet task creation**: `CalendarDaySheet` provides a quiet `+` button in the header (`44×44px` touch target) that creates a task with `{ title: '', start: Start.ANYTIME, scheduledDate: dateKey }` (attaching the deepest active tag ID from `bar.filter.path` when filtering by a tag so the created task remains visible) and expands it inline.
- **Day sheet sections**: `CalendarDaySheet` renders `CalendarEventList`, scheduled `Project` rows (`ProjectFeedRow`), scheduled `Task` rows (`TaskListView`), an optional "Deadlines" section for cross-day / unscheduled `Deadline` items on that date, and `RepeatPreviewRow` items, showing the empty hint only when all sections are empty.
- **Visual details**: `Calendar Event` chips replace `border-l-*` stripes with an inline rounded vertical pill (`CALENDAR_COLOR_CLASS[color].bar`) matching `CalendarEventRow` and `DESIGN.md`. When `taskDependencies` is enabled and `isTaskBlocked(task)` is true, active blocked task chips render in muted style with a `Lock` icon.

### 3. Quiet navigation

- Clicking the `YYYY年M月` / `Month YYYY` period label opens `CalendarMonthPicker` (Radix `Popover` with year stepping and a 4×3 localized month grid).
- Route-local keyboard navigation when `openDay === null && !monthPickerOpen`, no modifiers are held, and focus is not in an editable input: `ArrowLeft` / `PageUp` (previous month), `ArrowRight` / `PageDown` (next month), `Home` (today's month).

## Alternatives considered

- **Add a Week view, desktop split inspector pane, or unscheduled task drawer.** Rejected: `Upcoming` already covers the 7-day detailed linear schedule and drag-scheduling flow, and a multi-pane workbench contradicts Taskora's Things 3 calm single-canvas aesthetic.
- **Add start/end time or duration fields to `Task` for time-blocking.** Rejected: Taskora's `Scheduled Date` is a calendar day ("when to start"), not a time slot; introducing time blocks requires a cross-client schema and sync protocol change out of proportion to the goal.
- **Show `Deadline` on the calendar only for tasks without a `Scheduled Date`.** Rejected: users rely on a monthly overview to spot upcoming hard deadlines even when work is scheduled earlier; same-day deduplication avoids clutter without hiding cross-day deadlines.
- **Default to hiding settled tasks or add a multi-toggle filter popover.** Rejected: seeing completed work across the month is a unique strength of Calendar over `Upcoming`, and putting active items first plus a single quiet toggle avoids filter chrome bloat.
- **Register calendar month navigation in global customizable `keymap.ts`.** Rejected: bare `ArrowLeft`/`ArrowRight`/`PageUp`/`PageDown`/`Home` are intentionally unbound globally and do not conflict with `typeToFind`, so route-local handling avoids bloating global keyboard settings.

## Consequences

- `/calendar` now supports direct rescheduling, in-sheet task creation, `TagFilterBar`, scheduled `Project` items, deduplicated active `Deadline` markers, settled-item filtering, year-month jumping, and keyboard month stepping across Web, desktop, and mobile with zero backend schema or sync protocol changes.
- Adding Projects and Deadlines increases cell density on busy days; active-first ordering, same-day deadline deduplication, and the quiet `hideSettled` toggle keep active work visible above `+N` overflow.
- Desktop chip drag uses `AppDndProvider`'s `RowMouseSensor` (5px activation distance) plus a single-frame post-drag click suppression flag so normal clicks open & expand cleanly while drags reschedule without triggering click.
- No existing `implemented/` ADRs are superseded; the Android native calendar widget (`TaskoraCalendarWidgetProvider`) remains independent and unchanged.
