/**
 * Android 端 Engine 装配与前台同步调度 — local-first 完全体（ADR 2026-09-20-local-first-engine，
 * android-app issue 04）。
 *
 * 与 desktop 同语义接入（登录后全部实体读写切换到本地副本，hooks 零改
 * 动），同步采用**前台触发模型**（spec：不引入 FCM、不做后台周期同步；
 * Outbox 保证断网写不丢）。四个触发点：
 *   1. 启动（Engine 装配后首次 pull / bootstrap）；
 *   2. 每次本地写（Outbox flush 后防抖 push）；
 *   3. 回前台（visibilitychange / focus）pull。
 * 不做下拉刷新：下拉手势归 Quick Find，上述触发点已覆盖手动刷新的场景。
 * 另有 SSE（前台存活的 Event Stream）作为「远端有变更」的提示通道触发
 * pull——它是前台内的传输层提示，不是推送基建（ADR 2026-09-20-local-first-engine 同口径）。
 *
 * 副本只在前台同步。唯一的例外是提醒：App 未打开时，原生周期任务取回
 * hub 算好的提醒计划直接交给闹钟（local-first-v3 issue 09），不写副本。
 *
 * 登出：退回 REST 后端，本地数据保留（Outbox 未推的编辑属于用户数据）。
 */

import type { QueryClient } from '@tanstack/react-query';

import {
  useAuthStore,
  onRemoteChangeEvent,
  setEventStreamCacheSurgery,
  setTaskBackend,
  createEngineTaskBackend,
  setProjectBackend,
  createEngineProjectBackend,
  setAreaBackend,
  createEngineAreaBackend,
  setTagBackend,
  createEngineTagBackend,
  setSmartListBackend,
  createEngineSmartListBackend,
  setProjectHeadingBackend,
  createEngineProjectHeadingBackend,
  setSyncStatus,
  attachLiveQueries,
  detachLiveQueries,
  createEngineInvalidator,
  runQueriesWhileOffline,
  undoHistory,
  useReminderPermissionStore,
  requestTaskReveal,
} from '@taskora/api';
import {
  openEngine,
  ReplicaSchemaTooNewError,
  SyncHubTooOldError,
  SyncUpgradeRequiredError,
  type Engine,
} from '@taskora/engine';
import { createReminderCoordinator, type ReminderCoordinator } from '@taskora/api';

import { createHttpSyncTransport, registerDevice } from './http-transport';
import { createTauriSqlStorage, isTauriRuntime, useUserReplicaDb } from './tauri-storage';
import {
  configureBackgroundSync,
  createMobileNotificationShell,
  onOpenTask,
  takeLaunchTask,
} from '../reminders/tauri-notification-shell';
import { getServerUrl } from '../server-settings';
import { isNativeNotificationPermissionGranted } from '../notification-bridge';
import { scheduleStatusBarRefresh } from '../status-bar';
import { onWidgetsEngineReady, scheduleWidgetsRefresh } from '../widgets';

const DEVICE_ID_KEY = 'taskora.deviceId';

let engine: Engine | null = null;
let unsubscribeRemoteChange: (() => void) | null = null;
let unsubscribeForeground: (() => void) | null = null;
let unsubscribeOpenTask: (() => void) | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribeAuth: (() => void) | null = null;
let syncInFlight: Promise<boolean> | null = null;
/** 在飞期间又有触发（SSE 提示、本地写）：结束后立即补跑一轮，而不是等下个周期。 */
let syncRequested = false;
/**
 * hub 要求更高的同步协议版本（HTTP 426，local-first-v3 issue 03）：停止
 * 同步直到安装新版本（重新登录会重新尝试）。本地读写照常，Outbox 保留。
 */
let upgradeRequired = false;
/** Reminders（reminders spec）：system 模式调度器，随 Engine 生命周期启停。 */
let reminderCoordinator: ReminderCoordinator | null = null;
/** 退回 REST 时恢复 React Query 的 networkMode（见 runQueriesWhileOffline）。 */
let restoreQueryDefaults: (() => void) | null = null;

/** 供诊断/测试：当前 Engine 实例。 */
export function getMobileEngine(): Engine | null {
  return engine;
}

/**
 * 装配移动端 Engine（Tauri 环境专用；非 Tauri 场景为 no-op）。
 * 与 initEventStream 同一模式：订阅登录态自动启停。
 */
export function initMobileEngine(queryClient: QueryClient): void {
  if (!isTauriRuntime() || unsubscribeAuth) return;

  unsubscribeAuth = useAuthStore.subscribe((state, previous) => {
    const loggedIn = !!state.token && !!state.user;
    const wasLoggedIn = !!previous.token && !!previous.user;
    if (loggedIn && !wasLoggedIn) {
      void startEngine(queryClient);
    } else if (!loggedIn && wasLoggedIn) {
      stopEngine();
    }
  });

  const auth = useAuthStore.getState();
  if (auth.token && auth.user) {
    void startEngine(queryClient);
  }
}

async function startEngine(queryClient: QueryClient): Promise<void> {
  try {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) throw new Error('登录用户缺失，无法选择副本数据库');
    await useUserReplicaDb(userId);
    const deviceId = ensureDeviceId();
    engine = await openEngine({
      storage: createTauriSqlStorage(),
      deviceId,
      transport: createHttpSyncTransport(),
    });
    // 全域注入（V2）：各域沿用 desktop 已验证的注入模式。界面上的编辑经
    // 撤销历史包装的 Engine 写入（摇一摇撤销，见 api 包 undo-history.ts）；
    // 提醒协调器等非界面写入仍用原 Engine，不进撤销历史。
    const recorded = undoHistory.attach(engine);
    setTaskBackend(createEngineTaskBackend({ engine: recorded }));
    setProjectBackend(createEngineProjectBackend({ engine: recorded }));
    setAreaBackend(createEngineAreaBackend({ engine: recorded }));
    setTagBackend(createEngineTagBackend({ engine: recorded }));
    setSmartListBackend(createEngineSmartListBackend({ engine: recorded }));
    setProjectHeadingBackend(createEngineProjectHeadingBackend({ engine: recorded }));
    // 注册失败不阻塞本地使用；成功时启用提醒的后台同步（issue 09）
    void registerDevice(deviceId)
      .then((token) => enableBackgroundSync(token))
      .catch(() => undefined);
    // Engine 激活：SSE 只作「触发 engine pull」的提示通道（ADR 2026-09-20-local-first-engine），
    // 停用 EventStreamApplier 的缓存手术——界面由响应式查询驱动。
    setEventStreamCacheSurgery(false);
    // 界面读改由 Engine 的响应式查询提供（local-first-v3 issue 06）：装配
    // 期间按 REST 渲染的视图随之切到本地副本，之后只在依赖的数据变更时重跑。
    attachLiveQueries(engine);
    // 读写都在本地副本：WebView 报告离线（切网 / 弱网）时 React Query 默认
    // 暂停 mutation，乐观补丁上屏了写入却不执行——FAB 停在「创建中」、
    // 改过的字段从未落库。
    restoreQueryDefaults?.();
    restoreQueryDefaults = runQueriesWhileOffline(queryClient);

    // 仅本地写需要防抖调度同步——远端写应用后无新 Outbox，再拉是空转。
    engine.onChange((change) => {
      // 状态栏常驻通知（android-status-bar）：任务变更后防抖刷新内容
      // （控制器内部判定开关/会话，未开启时为空操作）。
      scheduleStatusBarRefresh();
      // 安卓桌面小组件：任务 / 项目 / 区域 / 标签 / 子任务变更后防抖推送快照。
      scheduleWidgetsRefresh();
      if (change.origin === 'local') {
        scheduleSync(1_000);
      }
    });

    // Event Stream 作为同步传输层（ADR 2026-09-20-local-first-engine）：SSE live change 到达即
    // 拉取增量。前台存活的连接让多设备变更秒级到达；后台期间连接由
    // 系统冻结，回前台时由下方 focus/visibility 拉平，无推送依赖。
    unsubscribeRemoteChange?.();
    unsubscribeRemoteChange = onRemoteChangeEvent(() => void syncNow());

    // 回前台 pull（触发点 3）：后台恢复时 visibility 与 focus 都可能
    // 单独触发（厂商 WebView 行为不一），syncNow 自身并发合并。
    unsubscribeForeground?.();
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void syncNow();
      // 用户可能刚在系统设置中撤回/恢复通知权限：刷新提醒区的实时
      // 状态（投递本身不依赖此处——原生计划一直在，授权后照常送达）。
      void isNativeNotificationPermissionGranted().then((granted) => {
        useReminderPermissionStore.setState({ permission: granted ? 'granted' : 'denied' });
      });
      void reminderCoordinator?.reschedule();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    unsubscribeForeground = () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };

    // 触发点 1（启动）：新设备 cursor 为 0，pull 必然被 hub 判为 resync，
    // 由 engine.pull 转走 bootstrap 拉全量快照；此后走增量。首次失败且
    // 副本尚未同步过（cursor === 0，本地无数据）时激进退避重试直到首次
    // 成功——否则新设备对着空副本渲染「数据全没了」。
    if (!(await syncNow()) && (await engine.cursor()) === 0) {
      await retryUntilFirstSync();
    }
    // Reminders（ADR 2026-09-27-android-native-reminder-delivery）：副本变更 + 周期 tick 驱动，把完整期望集
    // 交给原生 reminders 插件（system 模式：App 关闭/进程回收/重启后
    // 仍由原生按持久化计划触发）。
    reminderCoordinator = createReminderCoordinator({
      engine,
      shell: createMobileNotificationShell(),
      mode: 'system',
    });
    reminderCoordinator.start();
    // 桌面小组件：Engine 装配并完成首次同步后消费待落库勾选完成并推送全量快照。
    onWidgetsEngineReady();
    // 点通知正文（reminder-actions spec）：冷启动时意图早于 JS 就绪，先取
    // 一次；App 存活时由原生事件触发再取。定位交给 AppShell 内的监听。
    const revealLaunchTask = () =>
      void takeLaunchTask()
        .then((taskId) => {
          if (taskId) requestTaskReveal(taskId);
        })
        .catch(() => undefined);
    revealLaunchTask();
    unsubscribeOpenTask?.();
    unsubscribeOpenTask = null;
    void onOpenTask(revealLaunchTask)
      .then((off) => {
        if (engine) unsubscribeOpenTask = off;
        else off();
      })
      .catch(() => undefined);
  } catch (error) {
    console.error('[mobile-engine] 装配失败，退回 REST 后端', error);
    stopReminderCoordinator();
    resetBackends();
    // React Query 里留着的是装配前的结果
    createEngineInvalidator(queryClient)();
    setEventStreamCacheSurgery(true);
    engine = null;
    // 副本由更新版本的 Taskora 写入（降级安装）：不打开它，在线走 REST，
    // 并提示升级——本地未同步的编辑留在副本里，等升级后送出。
    setSyncStatus(error instanceof ReplicaSchemaTooNewError ? 'upgrade-required' : 'idle');
  }
}

/**
 * 提醒的后台同步（local-first-v3 issue 09）：App 未打开时原生周期任务用
 * 设备的只读后台凭据取回 hub 算好的提醒计划。登出时由协调器 stop 里的
 * shell.clear 一并停用。
 */
async function enableBackgroundSync(token: string | null): Promise<void> {
  const serverUrl = getServerUrl();
  if (!token || !serverUrl || !engine) return;
  await configureBackgroundSync(`${serverUrl}/reminders/plan`, token);
}

/** 全域退回 REST（登出 / 装配失败）。 */
function resetBackends(): void {
  restoreQueryDefaults?.();
  restoreQueryDefaults = null;
  detachLiveQueries();
  undoHistory.detach();
  setTaskBackend(undefined);
  setProjectBackend(undefined);
  setAreaBackend(undefined);
  setTagBackend(undefined);
  setSmartListBackend(undefined);
  setProjectHeadingBackend(undefined);
}

function stopEngine(): void {
  stopReminderCoordinator();
  resetBackends();
  // 退回 REST 后端：恢复 SSE 缓存手术（web 同款失效路径）
  setEventStreamCacheSurgery(true);
  setSyncStatus('idle');
  upgradeRequired = false;
  stopSyncTriggers();
  unsubscribeRemoteChange?.();
  unsubscribeRemoteChange = null;
  unsubscribeForeground?.();
  unsubscribeForeground = null;
  unsubscribeOpenTask?.();
  unsubscribeOpenTask = null;
  void engine?.close().catch(() => undefined);
  engine = null;
  // 登出丢弃 device id：重新登录分配新 device id（ADR 2026-09-20-local-first-engine），
  // 本地数据（SQLite 文件）保留。
  globalThis.localStorage?.removeItem(DEVICE_ID_KEY);
}

function stopReminderCoordinator(): void {
  reminderCoordinator?.stop();
  reminderCoordinator = null;
}

/** 停掉写后防抖同步（登出 / 需要升级）。 */
function stopSyncTriggers(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

/** flush + pull；并发调用合并为一个在飞任务。成败驱动同步指示器（V2）。 */
export function syncNow(): Promise<boolean> {
  if (!engine || upgradeRequired) return Promise.resolve(false);
  if (syncInFlight) {
    syncRequested = true;
    return syncInFlight;
  }
  setSyncStatus('syncing');
  syncInFlight = engine
    .sync()
    .then(() => {
      // 已同步：Outbox 清空、增量拉平
      setSyncStatus('synced');
      // 立即把新的副本基准交给原生：Outbox 清空后后台同步才会恢复（issue
      // 09），不等周期 tick——App 随时可能被切到后台、计时器随之冻结。
      void reminderCoordinator?.reschedule();
      return true;
    })
    .catch(async (error: unknown) => {
      if (error instanceof SyncUpgradeRequiredError) {
        upgradeRequired = true;
        stopSyncTriggers();
        setSyncStatus('upgrade-required', await engine!.pendingCount());
        return false;
      }
      if (error instanceof SyncHubTooOldError) {
        // 服务器过旧（ADR 2026-10-12-client-updates-follow-hub-version）：不停调度，服务器升级后下次同步自动恢复
        setSyncStatus('hub-too-old', await engine!.pendingCount());
        return false;
      }
      // 断网/服务器维护：静默退避，等下个前台时机；离线·N 条待同步。
      // 不用 navigator.onLine：服务器不可达不应被假在线掩盖。
      setSyncStatus('offline', await engine!.pendingCount());
      return false;
    })
    .finally(() => {
      syncInFlight = null;
      if (syncRequested) {
        syncRequested = false;
        void syncNow();
      }
    });
  return syncInFlight;
}

/**
 * 首次同步（副本为空）失败的退避重试：2s 起步、倍增至 15s 封顶，
 * 直到首次同步成功或 Engine 被停用。常规同步不在此路径。
 */
async function retryUntilFirstSync(): Promise<void> {
  let delayMs = 2_000;
  while (engine && !upgradeRequired && (await engine.cursor()) === 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (!engine) return;
    if (await syncNow()) return;
    delayMs = Math.min(delayMs * 2, 15_000);
  }
}

/** 写后防抖同步（触发点 2）：连续录入一串任务只触发一次 flush/pull。 */
function scheduleSync(delayMs: number): void {
  if (debounceTimer !== null) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void syncNow();
  }, delayMs);
}

function ensureDeviceId(): string {
  let deviceId = globalThis.localStorage?.getItem(DEVICE_ID_KEY) ?? null;
  if (!deviceId) {
    deviceId = globalThis.crypto.randomUUID();
    globalThis.localStorage?.setItem(DEVICE_ID_KEY, deviceId);
  }
  return deviceId;
}

/** 测试专用：重置模块级装配状态（不触碰 backends / auth store）。 */
export function __resetForTest(): void {
  upgradeRequired = false;
  restoreQueryDefaults?.();
  restoreQueryDefaults = null;
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  unsubscribeRemoteChange?.();
  unsubscribeRemoteChange = null;
  unsubscribeForeground?.();
  unsubscribeForeground = null;
  unsubscribeAuth?.();
  unsubscribeAuth = null;
  engine = null;
  syncInFlight = null;
}
