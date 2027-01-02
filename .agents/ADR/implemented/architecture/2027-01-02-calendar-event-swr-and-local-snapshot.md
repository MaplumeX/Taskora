# ADR: Calendar event SWR on the hub and discardable local snapshot on clients

Status: implemented

## Problem

Subscribed calendar events appear noticeably slower than tasks and frequently disappear and reload when switching views or reopening the app:

- **Hub blocking on expiry**: [calendar subscriptions](2026-10-10-calendar-subscriptions-fetched-by-hub.md) caches each parsed ICS feed in hub memory for 15 minutes, then blocks the next `GET /calendar/events` request on `await downloadAndParse(url)` (up to 15 s timeout per subscription).
- **Client cache eviction and waterfall**: `useCalendarEvents` uses React Query's default 5-minute `gcTime`, is only mounted on Today / Upcoming / Calendar, and serially awaits `GET /calendar/subscriptions` before firing `GET /calendar/events`. Leaving those views for 5 minutes or reloading the app clears the cache and forces two sequential network round-trips before events render.

## Decision

Calendar subscriptions and events remain outside the Local Replica and sync protocol (preserving all invariants of [calendar subscriptions](2026-10-10-calendar-subscriptions-fetched-by-hub.md)). Reload latency is eliminated on both layers:

- **Hub in-memory stale-while-revalidate (SWR)**:
  - `CalendarService` keeps the 15-minute fresh window (`CACHE_TTL_MS`). When a request hits an expired entry for the same URL, it returns the stale `ParsedCalendar` immediately and triggers an asynchronous background refresh.
  - Download, parse, DB status update (`lastFetchedAt` / `lastError`), cache update, and error handling all run inside a single per-subscription `inflight` promise so concurrent requests share one refresh and background refreshes never surface unhandled rejections.
  - Refreshed calendars are written back to memory only when `updateMany` confirms the subscription still exists (`count > 0`), preventing a subscription deleted mid-refresh from being resurrected in cache.
  - When a background refresh fails, the stale entry is retained, `lastError` is recorded, and a 5-minute retry cooldown (`FAILED_RETRY_COOLDOWN_MS`) is set on the entry so a failing upstream ICS server is not hammered on every request.
  - Cold misses (new subscriptions not yet in memory or first request after hub restart) continue to await the fetch.
- **Client session retention + discardable local read-only snapshot**:
  - `useCalendarEvents` queries `GET /calendar/events` directly whenever signed in (`enabled: !!userId`) without waiting for `useCalendarSubscriptions()`, and sets `gcTime: Infinity` so navigating away from calendar views for > 5 minutes never evicts cached events during a session.
  - `calendarEventSnapshot.ts` persists recent event responses in `localStorage` (`taskora.calendarEventsSnapshot`), scoped by `userId`, capped at 6 LRU range entries with a 7-day read expiry (`CALENDAR_SNAPSHOT_MAX_AGE_MS`), and wrapped in `try/catch` (progressively dropping older entries on `QuotaExceededError`) so storage failures degrade cleanly to in-memory caching.
  - `useCalendarEvents` seeds React Query via `initialData` + `initialDataUpdatedAt: 0` from same-`timeZone` snapshot entries (exact range match, full covering range, or overlapping ranges merged newest-first by event ID so daily rollover still hits yesterday's `upcomingDateRange` snapshot). Cold starts, date rollovers, and brief offline launches render immediately while online sessions revalidate in the background.
  - Subscription mutations (`create` / `update` / `delete`), data package imports (`useImportData`), and session clears (`useAuthStore.clear()`) clear the local snapshot and bump a monotonic snapshot epoch so in-flight requests started before a logout or mutation cannot write stale data back.
- **No extra prefetching**:
  - Queries remain view-driven (Today / Upcoming share `upcomingDateRange(today)`; Calendar queries its 6-week grid) with no boot-time or adjacent-month prefetching.

## Alternatives considered

- **Move subscriptions and events into the Local Replica and sync protocol (like Tasks).** Rejected: events are read-only projections of external RRULE feeds rather than user-editable entities subject to Field-level LWW, browsers still cannot fetch ICS directly due to CORS, and secret ICS URLs should not replicate into every device's SQLite replica. It would incur schema, merger, and protocol maintenance cost without solving the hub's 15-minute blocking fetch.
- **Persist raw ICS in the hub database.** Rejected for now: requires a Prisma migration and up to 10 MB per subscription in Postgres just to optimize rare hub process restarts, whereas in-memory SWR removes the recurring 15-minute stall with zero schema changes.
- **Client memory-only cache without local snapshot.** Rejected: fixes mid-session view switching but leaves cold starts, page reloads, and brief offline launches blank until the network responds.
- **Boot-time and adjacent-month prefetching.** Rejected: adds unnecessary background requests for users who never open calendar views on a given session; SWR plus local snapshot already makes frequently visited views instant.

## Consequences

- **Non-blocking hub expiry**: the request that crosses the 15-minute TTL receives the stale copy immediately while the hub refreshes in the background; updated events appear on the client's next refetch (window focus or 5-minute `staleTime`). Upstream ICS feeds themselves lag by minutes to hours, so this trade-off is acceptable.
- **Instant cold starts and brief offline visibility**: clients show the last cached read-only snapshot (up to 7 days old) immediately on reload, restart, daily rollover, or brief offline launch, then silently reconcile once online. First-ever visits to uncached months or hub restarts still wait for a single fetch.
- **Bounded client storage**: capped at 6 LRU ranges with progressive eviction and silent fallback on `QuotaExceededError`, so very large calendars cannot break rendering or exhaust `localStorage`.
- **Cross-account safety**: snapshots are keyed by `userId` and wiped on logout / 401 (`useAuthStore.clear()`), subscription changes, and imports, with epoch guarding against in-flight write-back races.
