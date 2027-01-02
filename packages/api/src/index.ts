// @taskora/api — cross-client data layer
// API client + token storage abstraction + Query hooks + auth flow +
// i18n resources + shared UI-agnostic stores/utils.

// API client & configuration
export {
  apiClient,
  setApiBaseUrl,
  setUnauthorizedHandler,
  setClientKind,
  getClientKind,
  type ClientKind,
} from './api/client';

// Token storage abstraction
export {
  type TokenStore,
  noopTokenStore,
  configureTokenStore,
  getTokenStore,
  readRefreshToken,
  writeRefreshToken,
  withSessionLock,
} from './token-store';

// Web (localStorage) token store implementation
export {
  useLocalTokenStore,
  createLocalTokenStore,
  readLegacyAuthSnapshot,
  clearLocalToken,
  type LegacyAuthSnapshot,
} from './local-token-store';

// Auth store & flow
export { useAuthStore, hydrateAuthSnapshot, type AuthUser } from './stores/auth.store';
export {
  authKeys,
  useLogin,
  useRegister,
  useCurrentUser,
  useLogout,
  setAuthFlowNavigation,
  type AuthFlowNavigation,
} from './hooks/useAuth';

// API modules
export * from './api/auth.api';
export * from './api/areas.api';
export * from './api/feed.api';
export * from './api/project-headings.api';
export * from './api/projects.api';
export * from './api/tags.api';
export * from './api/smart-lists.api';
export * from './api/tasks.api';
export * from './api/calendar.api';
export { setTaskBackend, currentTaskBackend, type TaskBackend } from './api/task-backend';
export { createEngineTaskBackend } from './engine/task-backend.engine';
export { isEngineMode } from './api/task-backend';
export { createEngineInvalidator, INVALIDATION_BY_ENTITY } from './engine/engine-invalidation';
export { runQueriesWhileOffline } from './engine/offline-network-mode';
export {
  attachLiveQueries,
  hasPendingLiveQueries,
  detachLiveQueries,
  isLiveQueryMode,
  queryCache,
  type QueryCacheFacade,
} from './engine/live-queries';
export {
  useEngineQuery,
  useLiveQueryMode,
  useReplicaQuery,
  type ReplicaQueryOptions,
  type ReplicaQueryResult,
} from './hooks/useEngineQuery';
export {
  createEngineHost,
  REMOTE_METHODS,
  TabEngine,
  type Executor,
  type RemoteMethod,
  type TabChannel,
  type TabMessage,
  type UnavailableReason,
} from './engine/tab-engine';
export {
  createHttpSyncTransport,
  registerSyncDevice,
  type SyncClientPlatform,
} from './engine/http-sync-transport';
export {
  setProjectBackend,
  currentProjectBackend,
  type ProjectBackend,
} from './api/project-backend';
export { createEngineProjectBackend } from './engine/project-backend.engine';
export { setAreaBackend, currentAreaBackend, type AreaBackend } from './api/area-backend';
export { createEngineAreaBackend } from './engine/area-backend.engine';
export { setTagBackend, currentTagBackend, type TagBackend } from './api/tag-backend';
export { createEngineTagBackend } from './engine/tag-backend.engine';
export {
  setSmartListBackend,
  currentSmartListBackend,
  type SmartListBackend,
} from './api/smart-list-backend';
export { createEngineSmartListBackend } from './engine/smart-list-backend.engine';
export {
  setProjectHeadingBackend,
  currentProjectHeadingBackend,
  type HeadingOwnerInput,
  type ProjectHeadingBackend,
} from './api/project-heading-backend';
export { createEngineProjectHeadingBackend } from './engine/project-heading-backend.engine';
export * from './api/users.api';
export * from './api/tokens.api';
export * from './api/agent.api';
export { subscribeAgentEvents } from './api/agent-sse';

// Event Stream (Change Event push sync, ADR 2026-09-18-event-stream-push-sync)
export { applyChangeEvents, dedupeEvents, EventStreamApplier } from './events/event-applier';
export {
  initEventStream,
  destroyEventStream,
  onRemoteChangeEvent,
  setEventStreamCacheSurgery,
} from './events/event-stream-client';
export { taskMatchesQuery } from './events/task-query-match';

// Query hooks
export * from './hooks/useAreas';
export * from './hooks/useFeed';
export * from './hooks/useProjectHeadings';
export { prefetchProject } from './hooks/prefetchProject';
export * from './hooks/useProjects';
export * from './hooks/useReview';
export * from './hooks/useEffectiveTags';
export * from './hooks/useTags';
export * from './hooks/useSmartLists';
export * from './hooks/useTasks';
export * from './hooks/useAttachments';
export {
  blobChannel,
  initBlobUploads,
  setBlobChannel,
  openAttachment,
  setAttachmentOpener,
  downloadInBrowser,
  isPreviewableImage,
  type AttachmentOpener,
} from './attachments/attachment-files';
export { haptic, setHaptics, type HapticKind, type HapticsImpl } from './haptics';
export { canOpenWindows, openInNewWindow, setWindowOpener, type WindowOpener } from './windows';
export {
  UndoHistory,
  installUndoBoundaries,
  undoHistory,
  type UndoAction,
} from './undo/undo-history';
export { useUndoPromptStore } from './undo/undo-prompt.store';
export {
  BlobChannel,
  BlobUnavailableError,
  sha256Hex,
  type BlobActivity,
  type BlobTransport,
} from './attachments/blob-channel';
export { MemoryBlobCache, type BlobCache } from './attachments/blob-cache';
export * from './hooks/useScheduledTasksQuery';
export * from './hooks/useRepeatPreviews';
export * from './hooks/useUsers';
export * from './hooks/useHideLaterItemsPreference';
export * from './hooks/useCalendarDay';
export * from './hooks/useCalendarEvents';
export * from './hooks/useNewInToday';
export * from './hooks/useLogging';
export * from './hooks/useAgent';
export {
  clearAgentCache,
  AGENT_CACHE_MAX_CONVERSATIONS,
  lastConfirmedSeqOf,
  mergeAgentMessages,
} from './utils/agentCacheDb';
export * from './hooks/useTokens';
export * from './hooks/useCreateListActions';
export * from './hooks/useContentBottomActions';
export * from './hooks/useContentBottomActionsRoute';
export * from './hooks/useTaskRowSelection';
export { useRevealTask, useTaskRevealListener } from './hooks/useRevealTask';
export { useNavigationRequestListener } from './hooks/useNavigationRequest';
export * from './hooks/useSelectionScope';
export * from './hooks/usePageTaskContext';

// UI-agnostic UI state stores
export { useUiInteractionStore, type SettingsTab } from './stores/uiInteraction.store';
export { requestTaskReveal, useTaskRevealStore } from './stores/taskReveal.store';
export { requestNavigation, useNavigationRequestStore } from './stores/navigationRequest.store';
export { revealRouteFor, type RevealRouteOptions, type RevealTarget } from './utils/revealRoute';
export { useSyncStatusStore, setSyncStatus, type SyncStatus } from './stores/sync-status.store';
export {
  useSelectionStore,
  flattenSelectionRows,
  toggleRowSelection,
  contextMenuTargets,
  extendSelectionTo,
  reorderedRowIds,
  scopeOfRow,
  type ReorderDirection,
  type SelectionRow,
  type SelectionRowItem,
  type SelectionScopeActions,
  type SelectionRowKind,
  type SelectionRowGroupHeader,
} from './stores/selection.store';
export { useMultiSelectStore } from './stores/multiSelect.store';
export {
  useSidebarSelectionStore,
  sidebarSelectionGroup,
  sidebarContextMenuTargets,
} from './stores/sidebarSelection.store';
export { useProjectUiPrefsStore } from './stores/projectUiPrefs.store';
export { useKeybindingsStore } from './stores/keybindings.store';
export {
  useAssistantUiStore,
  ASSISTANT_PANEL_DEFAULT_WIDTH,
  ASSISTANT_PANEL_MIN_WIDTH,
} from './stores/assistantUi.store';
export {
  useSidebarUiStore,
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_COLLAPSE_THRESHOLD,
} from './stores/sidebarUi.store';
export {
  useMobileLayoutStore,
  isValidMobileLayoutMode,
  MOBILE_LAYOUT_STORAGE_KEY,
  type MobileLayoutMode,
} from './stores/mobileLayout.store';

// Preferences (theme / language / week start)
export { usePreferencesStore, hydrateFromServer } from './stores/preferences.store';
export { useTheme } from './hooks/useTheme';
export { useFeatureEnabled, useToggleFeature } from './hooks/useFeatureEnabled';
export { applyTheme, applyThemeFromStorage, setSystemTheme } from './stores/preferences.store';

// Reminders（reminders spec）：纯调度计算 + 通知薄壳 + 协调器 + 权限 store
export {
  computeReminderPlan,
  diffReminderRegistration,
  reminderNotificationKey,
  buildReminderTexts,
  type ReminderTaskInput,
  type ReminderNotification,
  type ReminderRegistrationDiff,
  type ReminderTextContext,
  type ReminderTexts,
} from '@taskora/engine';
export {
  setNotificationShell,
  getNotificationShell,
  reminderInputFromReplicaRow,
  type LiveReminder,
  type ReminderDelivery,
  type ReminderNotificationShell,
  type ReminderPlanBasis,
  type ReminderReliabilityStatus,
  type ReminderSettingsTarget,
} from './reminders/notification-shell';
export {
  createReminderCoordinator,
  type ReminderCoordinator,
  type ReminderCoordinatorOptions,
} from './reminders/reminder-coordinator';
export {
  resolveReminderAction,
  snoozeTarget,
  type ReminderActionKind,
  type ReminderActionRequest,
  type ReminderActionResolution,
} from '@taskora/engine';
export { reminderActionLabels, type ReminderActionLabels } from './reminders/reminder-texts';
export {
  useReminderPermissionStore,
  type ReminderPermissionState,
} from './reminders/permission.store';

// Status Bar（android-status-bar，滴答清单形态）：内容组装 + 通知薄壳 + 控制器
export {
  sortStatusBarTasks,
  taskLine,
  carouselTitle,
  type StatusBarTaskInput,
} from './status-bar/content';
export {
  setStatusBarShell,
  getStatusBarShell,
  type StatusBarShell,
  type StatusBarActionEvent,
} from './status-bar/shell';
export {
  createStatusBarController,
  registerStatusBarController,
  currentStatusBarController,
  STATUS_BAR_ENABLED_KEY,
  type StatusBarController,
  type StatusBarControllerOptions,
  type TranslateFn as StatusBarTranslateFn,
} from './status-bar/controller';

// Quick Add 草稿落库（桌面浮窗与 Android 状态栏浮层共用）
export {
  createFromQuickAddDraft,
  parseQuickAddInput,
  quickAddEntryId,
  quickAddOpensInApp,
  toQuickAddDraft,
  type QuickAddDeps,
  type QuickAddDraft,
  type QuickAddOptions,
  type QuickAddWhen,
  type QuickAddPlacement,
  type QuickAddResult,
} from './quick-add/draft';

// Utilities
export * from './utils/date';
// 列表顺序（ADR 2026-09-20-local-first-engine Position）：UI 与两种后端同一口径。
export { feedSortKey, sortByEffectivePosition } from '@taskora/engine';
/** Start 推导（ADR 2026-10-11-things-start-model）：乐观 / 草稿行与数据层同一口径。 */
export { resolveTaskStart } from '@taskora/engine';
// 侧边栏同序的扁平父级顺序：Move Picker、Quick Find、分组视图与回顾队列共用。
export { flatParentOrder, projectTakesPartInReview } from '@taskora/engine';
// 嵌套 Tag 的树（ADR 2026-10-06-nested-tags）：UI 的选择器、过滤栏与管理页共用。
export { buildTagTree, type TagTree } from '@taskora/engine';

// Repeat Rule 纯函数（recurring-tasks spec）：规则编辑器的实时预览与
// 规范化写入共用 @taskora/engine 的同一实现（跨端派生 id 一致的前提）。
export {
  normalizeRepeatRule,
  earlyAdvanceSettledAt,
  nextOccurrenceDate,
  skipOccurrenceDate,
  retargetRepeatRule,
  RepeatSkipBlockedError,
  type RepeatPreview,
  type RepeatSkipBlock,
} from '@taskora/engine';
export { setAppVersion, getAppVersion } from './utils/appInfo';

// 客户端更新（ADR 2026-10-12-client-updates-follow-hub-version）：更新目标是所连 hub 的版本，兼容按同步协议判定
export {
  compareVersions,
  evaluateUpdate,
  type HubHealth,
  type LocalVersionInfo,
  type UpdateVerdict,
} from './updates/evaluate';
export {
  checkForUpdates,
  getUpdateShell,
  initUpdateChecks,
  selectPendingUpdate,
  setUpdateShell,
  useUpdateStore,
  type UpdateShell,
} from './updates/update-checker';
export {
  normalizePreferences,
  isValidLanguage,
  type ValidPreferences,
  type PreferencesDefaults,
  type ThemeMode,
  type Language,
} from './utils/preferences';
export * from './utils/calendarGrid';
export * from './utils/calendarEvents';
export * from './utils/upcomingLayout';
export * from './utils/logbookLayout';
export * from './utils/logbookArchive';
export { useDebouncedValue } from './hooks/useDebouncedValue';

// i18n
export { i18n, defaultNS, namespaces } from './i18n/config';
