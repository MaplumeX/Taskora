/**
 * 安卓桌面小组件装配与生命周期管理。
 *
 * 在 main.tsx 与 initMobileEngine / initStatusBar 并列调用：
 * - 登录态跟随：登录后推送桌面小组件快照与快速添加数据快照，并消费待落库勾选完成；
 *   登出后立即清空快照，避免桌面残留原账号数据。
 * - 数据与偏好跟随：Engine 变更（mobile-engine onChange）、偏好（时区 / 主题 / 语言）
 *   变化、App 回前台时防抖刷新快照。
 * - 交互回流：
 *   - 桌面上点击标题 → requestNavigation(path)；点击任务行 → requestTaskReveal(taskId)；
 *   - 桌面上勾选完成 → 原生已入队并异步直达 Sync Hub，App 运行时这里消费尚未送达的
 *     条目，绕过撤销历史直接落库（与通知操作同口径，不进入摇一摇撤销）。
 */

import {
  createEngineTaskBackend,
  currentTaskBackend,
  getAreas,
  getCalendarEvents,
  getProjects,
  getTags,
  i18n,
  listCalendarSubscriptions,
  requestNavigation,
  requestTaskReveal,
  useAuthStore,
  usePreferencesStore,
} from '@taskora/api';
import {
  instantDateKey,
  resolveFeatureEnabled,
  TaskStatus,
  type CalendarEventDto,
} from '@taskora/shared';

import { getMobileEngine } from '../engine/mobile-engine';
import { isTauriRuntime } from '../engine/tauri-storage';
import { clearQuickAddData, syncQuickAddData } from '../status-bar/quick-add-snapshot';
import {
  buildWidgetSnapshot,
  calendarWidgetEventWindow,
  type SubtaskProgress,
  type WidgetSnapshotLabels,
} from './snapshot';
import {
  clearWidgetSnapshot,
  onWidgetCompletionsAvailable,
  onWidgetLaunchAction,
  syncWidgetSnapshot,
  takePendingWidgetCompletions,
  takeWidgetLaunchAction,
  type WidgetLaunchAction,
} from './tauri-shell';

const REFRESH_DEBOUNCE_MS = 350;
const CALENDAR_EVENTS_TTL_MS = 5 * 60 * 1000;

let initialized = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let refreshInFlight: Promise<void> | null = null;
let refreshPending = false;
let drainInFlight: Promise<void> | null = null;
let drainPending = false;
let calendarEventsCache: { key: string; fetchedAt: number; events: CalendarEventDto[] } | null =
  null;
let unsubscribeAuth: (() => void) | null = null;
let unsubscribePrefs: (() => void) | null = null;
let unsubscribeCompletions: (() => void) | null = null;
let unsubscribeLaunch: (() => void) | null = null;
let visibilityHandler: (() => void) | null = null;

function isLoggedIn(): boolean {
  const { token, user } = useAuthStore.getState();
  return !!token && !!user;
}

function handleLaunchAction(action: WidgetLaunchAction): void {
  if (action.kind === 'reveal') {
    requestTaskReveal(action.target);
  } else if (action.kind === 'navigate') {
    requestNavigation(action.target);
  }
}

function collectLabels(): WidgetSnapshotLabels {
  return {
    today: i18n.t('widget:today'),
    inbox: i18n.t('widget:inbox'),
    upcoming: i18n.t('widget:upcoming'),
    empty: i18n.t('widget:empty'),
    signedOut: i18n.t('widget:signedOut'),
    missingSource: i18n.t('widget:missingSource'),
    configureTitle: i18n.t('widget:configureTitle'),
    sectionBuckets: i18n.t('widget:sectionBuckets'),
    sectionProjects: i18n.t('widget:sectionProjects'),
    sectionAreas: i18n.t('widget:sectionAreas'),
    sectionTags: i18n.t('widget:sectionTags'),
    dueToday: i18n.t('widget:dueToday'),
    dueTomorrow: i18n.t('widget:dueTomorrow'),
    dueDaysLeft: i18n.t('widget:dueDaysLeft'),
    dueOverdue: i18n.t('widget:dueOverdue'),
    addTask: i18n.t('widget:addTask'),
    calendar: i18n.t('widget:calendar'),
    calendarToday: i18n.t('widget:calendarToday'),
    calendarPrevious: i18n.t('widget:calendarPrevious'),
    calendarNext: i18n.t('widget:calendarNext'),
  };
}

/**
 * 拉取日历小组件窗口内的外部日程（Calendar Event，经 Sync Hub REST）。
 * 频繁任务编辑复用 5 分钟内存缓存，避免重复请求；离线或失败时返回空数组不阻塞快照推送。
 */
async function loadCalendarEvents(
  todayKey: string,
  timeZone: string,
): Promise<CalendarEventDto[]> {
  const userId = useAuthStore.getState().user?.id ?? '';
  const cacheKey = `${userId}:${timeZone}:${todayKey}`;
  const now = Date.now();
  if (
    calendarEventsCache &&
    calendarEventsCache.key === cacheKey &&
    now - calendarEventsCache.fetchedAt < CALENDAR_EVENTS_TTL_MS
  ) {
    return calendarEventsCache.events;
  }
  try {
    const subscriptions = await listCalendarSubscriptions();
    if (!subscriptions.some((sub) => sub.enabled)) {
      calendarEventsCache = { key: cacheKey, fetchedAt: now, events: [] };
      return [];
    }
    const [from, to] = calendarWidgetEventWindow(todayKey);
    const events = await getCalendarEvents(from, to);
    calendarEventsCache = { key: cacheKey, fetchedAt: now, events };
    return events;
  } catch {
    return [];
  }
}

async function loadSubtaskProgress(): Promise<Map<string, SubtaskProgress> | undefined> {
  const engine = getMobileEngine();
  if (!engine) return undefined;
  try {
    const rows = await engine.list('subtask');
    const map = new Map<string, SubtaskProgress>();
    for (const row of rows) {
      const taskId = typeof row.fields.taskId === 'string' ? row.fields.taskId : null;
      if (!taskId) continue;
      const entry = map.get(taskId) ?? { total: 0, done: 0 };
      entry.total += 1;
      if (row.fields.status === TaskStatus.COMPLETED) entry.done += 1;
      map.set(taskId, entry);
    }
    return map;
  } catch {
    return undefined;
  }
}

async function loadAttachmentTaskIds(): Promise<Set<string> | undefined> {
  const engine = getMobileEngine();
  if (!engine) return undefined;
  try {
    const rows = await engine.list('attachment');
    const set = new Set<string>();
    for (const row of rows) {
      const taskId = typeof row.fields.taskId === 'string' ? row.fields.taskId : null;
      if (taskId) set.add(taskId);
    }
    return set;
  } catch {
    return undefined;
  }
}

/** 消费桌面小组件上未送达 Sync Hub 的勾选完成条目（串行合并）。 */
export function drainWidgetCompletions(): Promise<void> {
  if (!isLoggedIn()) return Promise.resolve();
  if (drainInFlight) {
    drainPending = true;
    return drainInFlight;
  }
  drainInFlight = (async () => {
    do {
      drainPending = false;
      const pending = await takePendingWidgetCompletions();
      if (pending.length === 0) continue;

      // 绕过 undoHistory，直接写 Engine（与通知操作同口径）；Engine 未装配时退回当前 backend。
      const engine = getMobileEngine();
      const backend = engine ? createEngineTaskBackend({ engine }) : currentTaskBackend();
      for (const item of pending) {
        try {
          await backend.completeTask(item.taskId, {
            settledAt: new Date(item.tappedAt).toISOString(),
          });
        } catch (error) {
          console.warn('[widgets] apply completion failed:', item.taskId, error);
        }
      }
      scheduleWidgetsRefresh();
    } while (drainPending && isLoggedIn());
  })().finally(() => {
    drainInFlight = null;
  });
  return drainInFlight;
}

/** 立即刷新桌面小组件快照与快速添加数据快照（并发合并）。 */
export function refreshWidgetsNow(): Promise<void> {
  if (!isLoggedIn()) return Promise.resolve();
  if (refreshInFlight) {
    refreshPending = true;
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    do {
      refreshPending = false;
      try {
        const now = new Date();
        const { timeZone, legacyDateTimeZone, theme, language, weekStartsOn, features } =
          usePreferencesStore.getState();
        const todayKey = instantDateKey(now, timeZone);
        const [
          tasks,
          scheduledTasks,
          repeatLinkedTasks,
          calendarEvents,
          projects,
          areas,
          tags,
          subtasksByTaskId,
          attachmentTaskIds,
        ] = await Promise.all([
          currentTaskBackend().getTasks({}),
          currentTaskBackend().getTasks({ completed: true, hasScheduled: true }),
          currentTaskBackend().getTasks({ completed: true, hasRepeatSource: true }),
          loadCalendarEvents(todayKey, timeZone),
          getProjects(),
          getAreas(),
          getTags(),
          loadSubtaskProgress(),
          loadAttachmentTaskIds(),
        ]);
        if (!isLoggedIn()) break;
        const snapshot = buildWidgetSnapshot({
          tasks,
          scheduledTasks,
          repeatLinkedTasks,
          calendarEvents,
          projects,
          areas,
          tags,
          subtasksByTaskId,
          attachmentTaskIds,
          taskDependenciesEnabled: resolveFeatureEnabled(features, 'taskDependencies'),
          timeZone,
          legacyDateTimeZone,
          theme,
          language,
          weekStartsOn,
          labels: collectLabels(),
          now,
        });
        await syncWidgetSnapshot(JSON.stringify(snapshot));
        // 状态栏通知关闭时，小组件「+」仍需最新的快速添加数据快照（项目/区域/标签/时区）。
        await syncQuickAddData().catch((error: unknown) => {
          console.warn('[widgets] quick add data sync failed:', error);
        });
      } catch (error) {
        console.warn('[widgets] refresh failed:', error);
      }
    } while (refreshPending && isLoggedIn());
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** 防抖刷新桌面小组件（Engine 变更 / 偏好变更调用）。 */
export function scheduleWidgetsRefresh(): void {
  if (!initialized || !isLoggedIn()) return;
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void refreshWidgetsNow();
  }, REFRESH_DEBOUNCE_MS);
}

/** Engine 就绪时调用：补消费可能早于 Engine 到达的勾选完成并立刻推送最新快照。 */
export function onWidgetsEngineReady(): void {
  if (!initialized || !isLoggedIn()) return;
  void drainWidgetCompletions().then(() => refreshWidgetsNow());
}

export function initWidgets(): void {
  if (!isTauriRuntime() || initialized) return;
  initialized = true;

  // 冷启动与热启动点击小组件（标题跳转视图 / 任务行定位任务）。
  void takeWidgetLaunchAction().then((action) => {
    if (action) handleLaunchAction(action);
  });
  void onWidgetLaunchAction(handleLaunchAction)
    .then((off) => {
      if (initialized) unsubscribeLaunch = off;
      else off();
    })
    .catch((error) => console.warn('[widgets] launch listener failed:', error));

  // App 存活时桌面上勾选完成立即回流落库。
  void onWidgetCompletionsAvailable(() => {
    void drainWidgetCompletions();
  })
    .then((off) => {
      if (initialized) unsubscribeCompletions = off;
      else off();
    })
    .catch((error) => console.warn('[widgets] completions listener failed:', error));

  // 会话跟随：登录刷新并消费队列；登出清空桌面快照与快速添加数据快照。
  unsubscribeAuth = useAuthStore.subscribe((state, previous) => {
    const loggedIn = !!state.token && !!state.user;
    const wasLoggedIn = !!previous.token && !!previous.user;
    if (loggedIn && !wasLoggedIn) {
      void drainWidgetCompletions().then(() => refreshWidgetsNow());
    } else if (!loggedIn && wasLoggedIn) {
      if (debounceTimer !== null) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      calendarEventsCache = null;
      void clearWidgetSnapshot();
      void clearQuickAddData().catch(() => undefined);
    }
  });

  // 偏好变化（账号时区 / 主题 / 语言 / 周起始）立即防抖刷新。
  unsubscribePrefs = usePreferencesStore.subscribe((state, previous) => {
    if (
      state.timeZone !== previous.timeZone ||
      state.legacyDateTimeZone !== previous.legacyDateTimeZone ||
      state.theme !== previous.theme ||
      state.language !== previous.language ||
      state.weekStartsOn !== previous.weekStartsOn ||
      state.features !== previous.features
    ) {
      scheduleWidgetsRefresh();
    }
  });

  // 回前台：消费后台勾选完成并同步跨天 / 新状态（同时刷新外部日程缓存）。
  visibilityHandler = () => {
    if (document.visibilityState === 'visible' && isLoggedIn()) {
      calendarEventsCache = null;
      void drainWidgetCompletions().then(() => scheduleWidgetsRefresh());
    }
  };
  document.addEventListener('visibilitychange', visibilityHandler);

  if (isLoggedIn()) {
    void drainWidgetCompletions().then(() => refreshWidgetsNow());
  }
}

/** 测试专用：重置模块级装配状态。 */
export function __resetWidgetsForTest(): void {
  initialized = false;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  refreshInFlight = null;
  refreshPending = false;
  drainInFlight = null;
  drainPending = false;
  calendarEventsCache = null;
  unsubscribeAuth?.();
  unsubscribeAuth = null;
  unsubscribePrefs?.();
  unsubscribePrefs = null;
  unsubscribeCompletions?.();
  unsubscribeCompletions = null;
  unsubscribeLaunch?.();
  unsubscribeLaunch = null;
  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }
}
