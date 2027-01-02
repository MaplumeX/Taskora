# ADR: Agent conversation IndexedDB cache, incremental message sync, and Event Stream signals

Status: implemented

## Problem

Assistant Conversations (`Conversation`, `ConversationMessage`, `AgentApproval`, and `AgentConfig`) live outside the Local Replica and were fetched purely over REST through TanStack Query with the default 30-second `staleTime` and 5-minute `gcTime`. Because `AssistantPanel` and `AgentPage` unmount on close or route change, returning to Assistant after 30 seconds refetched everything, returning after 5 minutes or reloading the app started from an empty cache, and `useActiveConversation` waited for `GET /agent/conversations` before mounting `AgentChatView` to start `GET /agent/conversations/:id/messages` (a two-step serial waterfall). In addition, `Event Stream` reconnect gaps triggered an unscoped `queryClient.invalidateQueries()` that marked agent caches stale, and `agent_end` refetched the full message transcript on every turn.

## Decision

Assistant Conversations remain outside the Local Replica and Sync Hub LWW protocol (preserving the backend-hosted Agent runtime boundary in [the backend Agent decision](2026-09-16-backend-agent-with-pi-agent-core-byok.md)), while cold-start blanks, mid-session reloads, full-transcript refetches, and multi-device lag are eliminated across three layers:

- **Incremental message endpoint (`?afterSeq=`)**:
  - `GET /agent/conversations/:id/messages` accepts an optional non-negative integer `afterSeq` query parameter (returning HTTP 400 on invalid input) and returns only durable rows with `seq > afterSeq` ordered ascending, leveraging the existing `@@unique([conversationId, seq])` composite index with no database migration. Omitting `afterSeq` preserves full-history compatibility for existing clients.
- **Lightweight `agent` frames on the existing per-user `Event Stream`**:
  - `EventStreamFrame` includes `{ type: 'agent'; event: AgentUserEvent }` carrying small signal payloads (`conversation_created`, `conversation_updated`, `conversation_deleted`, `conversation_messages` with `{ conversationId, latestSeq }`, `config_updated`) without embedding full message JSON.
  - `ChangeEventHub.publishAgentEvent(userId, event)` delivers these frames directly to live SSE connections for that user without advancing the task `ChangeEvent` sequence or occupying the 500-event ring buffer. Older clients ignore unknown frame types.
  - Client `EventStreamConnection` handles `agent` frames regardless of `cacheSurgeryEnabled` and without invoking `remoteChangeListener` (avoiding spurious Local Replica sync pulls). Task `change` seq gaps exclude `['agent', ...]` queries from blind invalidation, while reconnecting after a drop or receiving `resync` runs targeted incremental reconciliation for Assistant queries.
- **Discardable per-user IndexedDB cache + boot warmup**:
  - `packages/api/src/utils/agentCacheDb.ts` stores `conversations`, `config`, and per-conversation `{ messages, lastConfirmedSeq, lastAccessedAt }` in IndexedDB (`taskora-agent-cache`), scoped by `userId` with a 50-conversation LRU eviction cap (`AGENT_CACHE_MAX_CONVERSATIONS = 50`) and full message retention per cached conversation.
  - Only confirmed server `ConversationMessageDto` rows are persisted to IndexedDB and advance `lastConfirmedSeq`; optimistic `local-*` and live SSE `live-*` entries stay in memory only and are superseded cleanly by `mergeAgentMessages` once `?afterSeq=` durable rows arrive (including on `agent_end`).
  - `useAgentConfig`, `useConversations`, `useConversationMessages`, and `usePendingApprovals` use `gcTime: Infinity` and `staleTime: Infinity` while driven by `Event Stream` signals, reconnect reconciliation, and explicit mutations.
  - `initAgentCacheWarmup(queryClient)` runs once auth is ready across Web, Desktop (main and secondary windows), and Mobile to hydrate `conversations`, `config`, and the last `activeConversationId` messages from IndexedDB with zero HTTP requests (immediately marking hydrated keys stale via `invalidateQueries({ refetchType: 'active' })` so opening Assistant triggers one silent incremental delta check without blocking first render).
  - `useAuthStore.clear()` synchronously increments a monotonic `cacheEpoch` and calls `clearAgentCache()` so logout / 401 never leaks data across accounts or allows in-flight requests to write back stale records. When `indexedDB` is unavailable or throws, all cache operations degrade cleanly to in-memory React Query caching.
- **Cold-miss loading feedback**:
  - `AgentChatView` renders a lightweight content-shaped loading placeholder (`role="status"`, semantic `bg-muted/60` tokens) only when no cached messages exist and `isLoading` is true; cached or IDB-hydrated conversations render immediately without flicker.

## Alternatives considered

- **`localStorage` read-only snapshot + SWR polling (as in [the calendar event SWR and local snapshot decision](2027-01-02-calendar-event-swr-and-local-snapshot.md))**: Rejected — Assistant transcripts include reasoning blocks and tool outputs that easily hit `localStorage`'s ~5 MB origin quota (forcing aggressive truncation around ~512 KB), and polling/focus-based SWR cannot deliver real-time multi-device list and message updates without either stale windows or repeated full-transcript downloads.
- **Move `Conversation` and `ConversationMessage` into the Local Replica and Sync Hub protocol**: Rejected — messages are append-only server-authored logs rather than offline-editable Field-level LWW entities; adding them to the sync protocol requires protocol bumps, three-platform SQLite migrations, merger changes, and heavier bootstrap snapshots, while Assistant still requires an online backend for BYOK LLM execution.
- **Memory-only session cache without disk persistence**: Rejected — solves mid-session panel/route switching, but page reloads and app restarts still open blank and wait on network requests.
- **Broadcast full message JSON over `Event Stream` or open a separate user-level Agent SSE connection**: Rejected — full message payloads would bloat `ChangeEventHub`'s in-memory buffers and waste bandwidth on devices not viewing Assistant, while a second always-on SSE connection duplicates auth/reconnect/proxy complexity already solved by `/events`.

## Consequences

- **Instant reopen, incremental turns, and real-time multi-device sync**: Cold starts and panel/route switches render cached conversations and messages immediately without the two-step serial waterfall; `agent_end` and cross-device signals fetch only `?afterSeq=lastConfirmedSeq` deltas; creating, renaming, deleting, or updating config propagates to all online devices in real time over `/events`.
- **Single-instance event hub**: Like `AgentEventHub`, `ChangeEventHub` is in-process memory; multi-instance backend deployments will need a shared pub/sub fan-out before horizontal scaling (consistent with [the backend Agent decision](2026-09-16-backend-agent-with-pi-agent-core-byok.md)).
- **Asynchronous IndexedDB hydration**: On a direct hard reload of `/agent`, IDB hydration completes asynchronously (~3–10 ms) rather than synchronously on frame 0; the cold-miss loading guard avoids flashing the empty-state CTA during hydration.
- **Bounded client storage & cross-account safety**: Per-user IndexedDB storage is bounded to 50 LRU conversations with silent memory fallback if storage fails, and wiped on logout / 401 with monotonic `cacheEpoch` write-back protection.
