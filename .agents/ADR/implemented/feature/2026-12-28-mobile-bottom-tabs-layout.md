# ADR: Switchable Mobile Bottom Tabs Layout

Status: implemented

## Problem

Taskora's mobile layout (`< 768px`, Android Tauri v2 client and mobile web) originally followed only the Things 3 iOS hub-and-spoke navigation model: cold launch landed on the full-screen `/home` directory, entering any Bucket / Project / Area pushed onto the stack, and switching between high-frequency views such as `Today`, `Inbox`, and `Upcoming` always required backing out to `/home` first (2+ taps). On Android devices with larger screens and edge-back gesture navigation, users who prefer direct thumb-zone view switching need a non-Things mobile navigation shell that lands directly on `Today`, without discarding Taskora's shared visual language, task interactions, or forcing existing users off the classic Things hub.

## Decision

Taskora provides an opt-in, device-local **Bottom Tabs** mobile navigation shell (`MobileLayoutMode = 'hub' | 'tabs'`, default `'hub'`), switchable inside narrow-screen Settings → Appearance, while keeping all task rows, inline expansion, swipe gestures, board/graph views, and shared design tokens unchanged (constrained by [Things 3 visual language](../design/2026-09-27-things3-visual-language.md) and [Tauri v2 mobile for Android](../architecture/2026-09-22-tauri-v2-mobile-android.md)).

### State & storage

- `MobileLayoutMode` lives in `@taskora/api` via `useMobileLayoutStore` (`packages/api/src/stores/mobileLayout.store.ts`, Zustand `persist` backed by `localStorage` key `taskora-mobile-layout`, mirroring `useSidebarUiStore`), defaulting to `'hub'` and falling back to `'hub'` on malformed persisted values.
- Switching takes effect immediately on all `< 768px` viewports (Android App and mobile web) with zero backend, `UserPreferences`, sync protocol, or `Data Package` schema changes.
- The layout radio group renders exclusively in the narrow-screen branch (`mobileNav`) of `SettingsAppearance`, keeping wide desktop settings uncluttered.

### Navigation shell (`tabs` mode)

- **Landing route**: `RootRedirect` redirects `/` on `< 768px` to `/today` in `'tabs'` mode (remains `/home` in `'hub'` mode).
- **Bottom tab bar (`MobileBottomBar`)**: `packages/ui/src/components/layout/MobileBottomBar.tsx` renders a fixed bottom bar (`h-14` + `pb-[var(--safe-area-bottom)]`, `z-30`, opaque `bg-background` with top `border-border`, `md:hidden`) holding 4 tabs (`>= 48px` touch targets, `tabular-nums` badges):
  1. `Today` (`/today`) — shows red `todayDueCount` pill when overdue/due today, otherwise neutral `todayCount`.
  2. `Inbox` (`/inbox`) — shows neutral `inboxCount`.
  3. `Upcoming` (`/upcoming`).
  4. `Browse` (`/home`) — highlighted whenever on `/home` or any non-tab sub-page; shows red `reviewCount` pill when items are due for review.
- **Sub-page persistence & conflict arbitration (`mobileLayout.ts`)**:
  - Bottom tab bar remains visible on ordinary sub-pages (Project, Area, Calendar, Anytime, Someday, Smart List, Review list, Logbook, Trash, Tags, Hidden Lists) alongside the `<` back button in `MobileTopBar`, enabling 1-tap jumps back to `Today` / `Inbox` / `Upcoming` / `Browse`.
  - Bottom tab clicks navigate with `{ replace: true }` to avoid unbounded back-stack ping-pong; tapping the already-active top-level tab smoothly scrolls `<main>` to the top.
  - `shouldShowMobileBottomBar` hides the bottom tab bar on competing surfaces: `/agent`, `/review/*` (`Review Mode`), `graphCanvasActive`, `taskExpanded` (`ExpandedTaskToolbar`), and `multiSelectActive` (`MultiSelectToolbar`).
  - Positioning uses `fixed bottom-0` without `--kb-inset` so Android's soft keyboard covers the bar naturally rather than pushing it mid-screen.
- **Unified sticky top bar (`MobileTopBar`)**: In `'tabs'` mode, `MobileTopBar` stays consistently mounted at the top across all views except `/agent`, keeping `PageHeading` vertical alignment identical between primary tabs and sub-pages: on the 4 primary tab roots (`/today`, `/inbox`, `/upcoming`, `/home`), the top-left stays clean and the top-right groups `Search`, `Assistant`, and `Settings` (`44×44` monochrome icon buttons); on all sub-pages, it renders left `<` back + right `Search`.
- **Floating chrome clearance (`Magic Plus` & `SyncIndicator`)**: Whenever `useMobileBottomBarVisible` is true, `MobileFab`, `MagicPlusInbox` drop target, and `SyncIndicator` (using a `useInRouterContext()` wrapper for router-safe reads) lift symmetrically to `bottom-[calc(4.75rem+var(--safe-area-bottom)+var(--kb-inset,0px))]`, and `MainContent` expands bottom padding (`8.75rem` on list views, `5rem` on `/home`, `3.5rem` on `/calendar` and mobile board canvas), preserving all `Magic Plus` drag-to-insert, inbox drop, left-edge `Heading` drop, and Browse-page Area-drop flows.
- **Browse Workspace (`MobileBrowseWorkspace.tsx`)**: In `'tabs'` mode, `/home` delegates to `MobileBrowseWorkspace`, sharing the same icon + `title-1` header rhythm (`LayoutGrid` + `Browse`) and cleanly separating system views from user content by spacing alone: a top system-view block combining the 4-icon circular quick dock (`Calendar`, `Anytime`, `Someday`, `Review` with red count badge) and a lighter 3-item utility row (`Tags`, `Logbook`, `Trash`); followed by the user-owned content region — horizontal `Smart Lists` chip strip and the native `SidebarProjectSection` inside `AppDndProvider` (preserving standalone-first order, `LaterProjectsEntry`, `Layers` Area icons, collapsible Areas, long-press drag reordering, and `Magic Plus` Area-drop Project creation).

### Visual & contrast contract

- Reuses verified semantic tokens from `DESIGN.md` with zero new color tokens: opaque `bg-background` + `border-t border-border`, active tab `text-primary font-medium` (4.66:1 light / 5.87:1 dark), inactive tab `text-muted-foreground` (5.50:1 light / 5.92:1 dark), urgent count pills `bg-deadline text-white` (4.57:1 light / 4.82:1 dark), neutral count pills `bg-muted text-foreground` (13.93:1 light / 10.78:1 dark). Never renders yellow `--today` text directly on white.

## Alternatives considered

- **Classic top-bar hamburger slide drawer (no bottom bar)**: Rejected — still requires 2 taps to switch between `Today` and `Inbox`, puts the trigger in the least ergonomic top-left corner, and edge-swipe opening conflicts with Android's system edge-back gesture.
- **Top horizontal Bucket pill strip + floating bottom command dock**: Rejected — top Bucket switching is out of one-handed thumb reach, and replacing the bottom-right `Magic Plus` breaks established drag-to-insert muscle memory.
- **5 bottom tabs (adding `Calendar` or `Assistant`)**: Rejected — crowds `360px` narrow Android viewports and overlaps semantically with `Upcoming`; keeping 4 tabs maximizes touch target comfort (`>= 48px`) while keeping `Calendar` and `Assistant` 1 tap away.
- **Hiding bottom tab bar on all sub-pages**: Rejected — forces users browsing a Project or Area to navigate back before jumping to `Today` or `Inbox`, giving up a primary ergonomic benefit of a bottom tab bar.
- **Embedding `+` inside the center of the bottom tab bar**: Rejected — cannot preserve `Magic Plus` long-press drag-to-insert, bottom-left Inbox drop, left-edge `Heading` creation, or Browse-page Area-drop Project creation.
- **Re-styling task rows / cards alongside the navigation shell**: Rejected — duplicates task row rendering and test matrices across two visual skins when navigation architecture alone delivers the primary non-Things workflow improvement.
- **Syncing mobile layout mode in `UserPreferences`**: Rejected — layout preference is device-form-factor specific (like desktop sidebar width in `useSidebarUiStore`); storing locally in `localStorage` allows independent choices per device with zero backend or sync schema cost.
- **2-column gray tile grid / boxed per-Area cards in `Browse`**: Rejected during live prototype review — 7 secondary tiles left an asymmetric orphan slot, boxed per-Area cards with gray headers and duplicate progress bars clashed with Taskora's quiet paper aesthetic, and custom project rows sacrificed native `SidebarProjectSection` collapse, drag reordering, and `Magic Plus` Area drop.
- **Inline single-row header on primary tabs only, or top-left colored avatar button**: Rejected during live prototype review — omitting `MobileTopBar` on primary tabs caused vertical header jumps when navigating into Bucket sub-pages (`Calendar` / `Someday` / `Anytime`), while a solid primary-colored avatar circle in the top-left added visual noise compared to grouping monochrome `Search / Assistant / Settings` icons on the top-right.

## Consequences

- Existing users remain on `'hub'` mode by default with zero behavioral regression; users opting into `'tabs'` gain direct `Today` launch, 1-tap switching across primary Buckets and sub-pages, and first-screen access to `Smart Lists` and `Areas & Projects` in `Browse`.
- `DESIGN.md` records `MobileBottomBar`, `MobileBrowseWorkspace`, and the dual mobile layout geometry; all 8 light/dark token contrast pairs pass WCAG AA `>= 4.5:1`.
- Unit tests cover `useMobileLayoutStore`, `MobileBottomBar`, `MobileBrowseWorkspace`, `RootRedirect`, `MobileTopBar`, `MainContent`, `MobileFab`, `MagicPlusInbox`, `SyncIndicator`, `Home`, and `SettingsAppearance` (`@taskora/api`, `@taskora/ui`, `@taskora/mobile` suites green).
- Real-device Android verification during PR review remains recommended to double-check soft-keyboard coverage on OEM WebViews, `Magic Plus` drag feel above the lifted bottom clearance, and Android system back gesture expectations after bottom-tab `replace` transitions.
