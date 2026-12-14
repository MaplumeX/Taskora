# ADR: Project Board surface contract

Status: implemented

## Problem

[The Things 3 visual language](2026-09-27-things3-visual-language.md) defines a quiet white-paper list where rows have no borders, cards, or shadows until expanded. A multi-column Kanban board needs clear column boundaries, scannable multi-line cards, and full-width horizontal space without abandoning Taskora's calm monochrome hierarchy, semantic-only color rules, or "lift to edit" metaphor.

## Decision

Extends [the Things 3 visual language](2026-09-27-things3-visual-language.md) (which remains active and unchanged for all existing views) with a scoped surface contract for [Project Board View](../feature/2026-12-14-project-board-view.md):

- **Layout geometry**:
  - In board mode, `MainContent` switches to a full-width canvas (`boardCanvasActive` in `useUiInteractionStore`), matching `/calendar`'s full-width workbench rationale.
  - Project header (`ProjectProgressRing`, `InlineTitleEdit`, view switcher, `…`), `ProjectMetaRow`, `MarkdownNotesEditor` (`max-h-28 overflow-y-auto`), utility bar (`TagFilterBar`, `LaterItemsToggle`, `ProjectSettledDrawer`), and the `Review Mode` bar stay anchored to the exact same centered `mx-auto w-full max-w-3xl px-4 md:px-12` container and top inset as List view, so toggling List ↔ Board or navigating from Bucket/Area views never shifts the title or view-switcher button; only the board columns strip below expands to full canvas width.
  - Desktop (`>= md`): viewport-height workbench (`md:min-h-0 md:flex-1`); columns flex fluidly between `280px` and `420px` (`md:min-w-[280px] md:max-w-[420px] md:flex-1`) with independent vertical scroll (`md:min-h-0 md:flex-1 md:overflow-y-auto`), pinned column header, pinned `+ Add task` footer, compact trailing `w-52` `+ Add heading` trigger, and horizontal scrollbar anchored at the viewport bottom when columns exceed the viewport.
  - Mobile (`< md`): document-height horizontal snap strip (`w-[85vw] shrink-0 snap-center`), leaving the next column's edge visible as a scroll cue; toggles to `snap-none` while dragging.
- **Surfaces and borders (zero new color tokens)**:
  - Column well: `bg-sidebar` (`rounded-lg`), borderless, matching the sidebar material.
  - Resting Task card: `bg-card` with full-perimeter `border border-border/60` (`rounded-md`), zero resting shadow, zero decorative side-border stripes.
  - Hover / Selected card: hover shifts to `hover:border-border`; keyboard `Selection` uses `bg-selection` + `border-primary/30`.
  - Expanded / Dragging card: only two lifted states — inline expansion switches to `shadow-row-lift` inside the column (`TaskRowExpanded` with `compact` padding and wrapping bottom fields), and `DragOverlay` lifts with `shadow-popover`.
- **Contrast-verified typography on column wells**:
  - Verified with `check_contrast.py`: `--primary` text on `--sidebar` (`#0770ED` on `#F3F4F7` = 4.20:1 light; `#177EF8` on `#27282B` = 3.77:1 dark) falls below WCAG AA 4.5:1 for body/section text while passing 3.0:1 for non-text UI indicators.
  - Column headers therefore use `text-foreground font-semibold text-section` (13.94:1 light / 12.24:1 dark, matching list headings with no task count) and `+ Add task` triggers use `text-muted-foreground` (5.00:1 light / 5.36:1 dark, hover `text-foreground`). `--primary` is reserved for focus rings (drag targets rely on live-preview slot opening rather than a blue column border).
- **Card content density**:
  - `TaskItem` (`variant="board"`) renders a two-row adaptive card: row 1 holds `TaskCheckbox` + title (`line-clamp-2`); row 2 renders compact `text-meta` badges only when at least one metadata item exists.

## Alternatives considered

- **Borderless white columns separated only by hairlines**: Rejected — column boundaries and drop targets become ambiguous with dense cards and in dark mode.
- **Using `text-primary` on `--sidebar` column headers (matching list `ProjectHeadingRow`)**: Rejected — fails 4.5:1 WCAG AA contrast in both light (4.20:1) and dark (3.77:1) themes.
- **Full-width stretched Project header and notes**: Rejected — violates readable prose measure (`45–75ch`) on `1440px` monitors.
- **Whole-page vertical scroll**: Rejected — any tall column pushes the horizontal scrollbar below the viewport.

## Consequences

- Reuses existing semantic tokens in `packages/ui/src/styles/tokens.css` with zero new color tokens; all 10 text/surface pairs pass WCAG AA `>= 4.5:1` and both non-text `--primary` indicators on `--sidebar` pass `>= 3.0:1`.
- `TaskItem` and `ProjectHeadingRow` support `variant="board"` alongside default `variant="list"`, avoiding duplicate expansion/completion/menu logic across views.
- Long Project notes scroll inside a `max-h-28` container in board mode to preserve vertical space for columns.
