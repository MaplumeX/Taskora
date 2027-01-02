# ADR: Mobile calendar in-place row accordion replacing bottom sheet drawer

Status: implemented

## Problem

On narrow mobile viewports (`< 768px`, Android Tauri v2 client and mobile web), `/calendar` previously rendered a 6×7 month grid and opened `CalendarDaySheet` as a modal bottom sheet (`Radix Dialog`, `z-50`, `max-h-[85dvh]`, dimmed backdrop) whenever a user tapped a day ([calendar month enhancements](2026-12-28-calendar-month-enhancements.md)):

- Reviewing multiple days required a repetitive "close drawer → tap another cell → wait for drawer animation" cycle, while the modal scrim covered the calendar and hid spatial context.
- Hosting the day list inside a `z-50` modal Dialog conflicted with Taskora's `z-40` global mobile interaction surfaces: left-swipe `Multi-Select Mode` had to be disabled (`MultiSelectEnabledContext = false`), and `ExpandedTaskToolbar` sat below the sheet layer.
- Collapsing the calendar to dot-only cells loses at-a-glance daily task titles across the month and across the active week.

Desktop viewports (`>= 768px`) do not suffer from these issues: wide cells display readable titles, support cross-day drag-to-reschedule, and open a centered `CalendarDaySheet` card without crowding.

## Decision

On mobile viewports (`< 768px`, `!useIsDesktop()`), `/calendar` renders an **in-place week-row accordion** (`MobileCalendarSplitView`), modeled directly on TickTick's mobile Month View interaction (verified frame-by-frame), while desktop (`>= 768px`) keeps the full 6×7 text-chip `CalendarMonthGrid` and centered `CalendarDaySheet` card. This partially supersedes the mobile bottom-sheet clause of [calendar month enhancements](2026-12-28-calendar-month-enhancements.md) and is constrained by [Things 3 visual language](../design/2026-09-27-things3-visual-language.md) and [mobile bottom tabs layout](2026-12-28-mobile-bottom-tabs-layout.md).

### 1. Compact single-row mobile header

- `< 768px` hides the standalone `PageHeading` ("Calendar") and `‹ ›` step buttons in favor of a single compact control bar (`px-2`): left-aligned `CalendarMonthPicker` (`align="start"`, `44px` touch target) on the left, and the `Today` jump button plus `hideSettled` ghost toggle (`44×44px`) on the right.
- `TagFilterBar` renders directly below when tags exist and filters month chips, the pinned week row, the next-week peek, and the inline day list identically to desktop.

### 2. Full-screen text-chip Month Overview (`expandedDay === null`, default)

- Renders a full-height 6×7 month grid reusing `CalendarDayCell` (`ResizeObserver`-computed chip capacity, ~4–5 mini text chips per cell on standard phones) with active-first priority ordering (`Calendar Event` → active scheduled `Project` → active scheduled `Task` → cross-day `Deadline` anchor → settled → `Repeat Preview`).
- Horizontal swipe (`|dx| >= 48px`) steps months.
- Tapping anywhere inside a day cell (including its preview chips, rendered non-interactively via `interactiveChips={false}`) opens that day's week row in-place (`expandedDay = date`, shifting `anchor` if an out-of-month cell was tapped) without auto-expanding individual tasks — users edit tasks from the full-sized rows inside the expanded day list.

### 3. In-place week-row accordion (`expandedDay !== null`)

- **Single-tree smooth accordion motion (`6.0fr` constant-sum CSS Grid)**: All 6 week rows and their 6 inter-row detail panels (plus a 7th cross-month peek row after week 6) stay mounted inside one CSS Grid with `transition-[grid-template-rows] duration-slow ease-spring` (`320ms`, disabled under `prefers-reduced-motion`). Because track sums always equal `6.0fr` (`6 × 1fr` collapsed vs `0.95fr` pinned week + `4.6fr` panel + `0.45fr` peek expanded, or `0.95fr` + `5.05fr` when peek hides), rows glide monotonically without remount flash or overshoot; closing panels retain content for `320ms` until the fold finishes.
- **Paper-interlayer depth & pinned week row (`0.95fr`)**: In expanded state, the outer calendar tray uses `bg-sidebar dark:bg-background`, while the torn-open detail layer rises as a clean full-bleed band (`bg-background dark:bg-card`, top hairline `border-t border-border/70`, square edges — avoiding bottom-sheet modal cues) with a baseline-aligned date + weekday heading (`title-2` + `muted-foreground` weekday, no orphan count). The selected day cell uses an inset rounded highlight (`mx-[2px] my-1 rounded-lg bg-primary/[0.11] dark:bg-primary/[0.16] ring-1 ring-inset ring-primary/20`) and crisp `truncate` text chips (`interactiveChips={false}`).
  - Tapping another day in the pinned row switches the middle list immediately and clears `expandedId` / `Multi-Select Mode`.
  - Re-tapping anywhere on the already-selected day cell, swiping down (`dy >= 32px`), or tapping/swiping up the bottom peek strip collapses back to the full 6×7 month overview.
  - Horizontal swipe (`|dx| >= 48px`) on the pinned row steps `expandedDay` by ±7 days (`addCalendarDaysLocal`), updating `anchor` only when stepping outside the current 42-cell grid so intra-grid cross-month taps animate cleanly in place.
- **Middle inline native day list (`4.6fr` / `5.05fr`)**: Renders shared `CalendarDayContent` (`allowMultiSelect={true}`) with bottom clearance for the floating `+` button and `--kb-inset`, restoring native left-swipe `Multi-Select Mode`, right-swipe quick scheduling, `Expanded Linger`, and global `ExpandedTaskToolbar`.
- **Clean bottom next-week peek (`0.45fr`)**: Renders the following week's date numbers only (`hideChips` suppresses half-cropped text chips) on the recessed tray. Tapping or swiping up (`dy <= -32px`) collapses back to full 6×7 month overview. Automatically folds to `0fr` during `taskExpanded` or `multiSelectActive`.

### 4. Deep links and date-aware floating add button

- `/calendar?date=YYYY-MM-DD` (e.g. Android calendar widget) opens directly with that day's week row expanded in-place without mounting a modal; `/calendar?month=YYYY-MM` opens the full 6×7 month overview for that month.
- A bottom-right circular `+` button matching `MobileFab` geometry and `useMobileBottomBarVisible('/calendar')` / `--kb-inset` clearance creates a `Task` for `expandedDay ?? startOfToday()` (pre-generated UUID, instant inline expansion, attaching active filter tag if any), expands that day's row in-place if triggered from full-month overview, and hides automatically during `taskExpanded` or `multiSelectActive`.

## Alternatives considered

- **Dot-only collapsible month split view**: Built and reviewed live — eliminated the modal drawer, but lost the ability to scan brief daily task titles across the month at a glance.
- **Full-screen text month switching to a dot-only 7-day week strip**: Replaced after inspecting TickTick's actual mobile video — switching to a dot-only week strip still hid neighboring days' titles inside the active week and felt like jumping to a separate UI rather than splitting the month grid in place.
- **Permanent 58%/42% split view with mini text chips**: Rejected — on ~390×844 viewports, splitting height leaves only ~56px per row (at most 2 chips before `+N` overflow) while showing only 3–4 rows in the lower list.
- **Sticky week strip + continuous multi-day agenda stream**: Rejected — overlaps heavily with Taskora's existing `Upcoming` view (day sections + future month groups) and dilutes `/calendar`'s monthly spatial overview role.
- **Redesign desktop alongside mobile (side inspector pane)**: Rejected — desktop wide cells + drag-to-reschedule + centered `CalendarDaySheet` work well and preserve the calm single-canvas constraint in [calendar month enhancements](2026-12-28-calendar-month-enhancements.md).

## Consequences

- Mobile `/calendar` delivers full-month at-a-glance task titles, continuous in-place week expansion with neighboring day titles still visible at top and next week peeking at bottom, and full native `Multi-Select Mode` / `ExpandedTaskToolbar` support without modal z-index conflicts; desktop `/calendar` remains unchanged.
- `CalendarDayContent` (`packages/ui/src/components/calendar/CalendarDayContent.tsx`) eliminates day-list duplication between desktop `CalendarDaySheet` and mobile `MobileCalendarSplitView`.
- `DESIGN.md` records `MobileCalendarSplitView`; all 10 light/dark color pairs pass WCAG AA `>= 4.5:1` with zero new color tokens.
- Real-device Android WebView verification during PR review remains recommended to confirm swipe / peek-collapse feel alongside left-swipe `Multi-Select Mode`, right-swipe schedule, `MobileBottomBar` (`hub` and `tabs`), and soft-keyboard clearance.
