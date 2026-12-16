import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
const listeners = new Map<string, (payload: unknown) => void>();
const addPluginListenerMock = vi.fn(
  async (plugin: string, event: string, cb: (payload: unknown) => void) => {
    listeners.set(`${plugin}:${event}`, cb);
    return { unregister: vi.fn(async () => undefined) };
  },
);

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  addPluginListener: (plugin: string, event: string, cb: (payload: unknown) => void) =>
    addPluginListenerMock(plugin, event, cb),
}));

const getTasksMock = vi.fn(async () => []);
const completeTaskMock = vi.fn(async () => ({}));
const getProjectsMock = vi.fn(async () => []);
const getAreasMock = vi.fn(async () => []);
const getTagsMock = vi.fn(async () => []);
const listCalendarSubscriptionsMock = vi.fn<() => Promise<unknown[]>>(async () => []);
const getCalendarEventsMock = vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []);
const requestNavigationMock = vi.fn();
const requestTaskRevealMock = vi.fn();

const authState = {
  token: null as string | null,
  user: null as { id: string; email: string } | null,
};
const authSubscribers = new Set<(state: typeof authState, prev: typeof authState) => void>();

const prefsState = {
  timeZone: 'Asia/Shanghai',
  legacyDateTimeZone: 'Asia/Shanghai',
  theme: 'system' as 'system' | 'light' | 'dark',
  language: 'zh' as 'zh' | 'en',
  weekStartsOn: 1 as 0 | 1,
  features: {} as Record<string, boolean>,
};
const prefsSubscribers = new Set<(state: typeof prefsState, prev: typeof prefsState) => void>();

vi.mock('@taskora/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taskora/api')>();
  return {
    ...actual,
    createEngineTaskBackend: vi.fn(() => ({ completeTask: completeTaskMock })),
    currentTaskBackend: () => ({ getTasks: getTasksMock, completeTask: completeTaskMock }),
    getProjects: () => getProjectsMock(),
    getAreas: () => getAreasMock(),
    getTags: () => getTagsMock(),
    listCalendarSubscriptions: () => listCalendarSubscriptionsMock(),
    getCalendarEvents: (...args: unknown[]) => getCalendarEventsMock(...args),
    i18n: { t: (key: string) => key },
    requestNavigation: (...args: unknown[]) => requestNavigationMock(...args),
    requestTaskReveal: (...args: unknown[]) => requestTaskRevealMock(...args),
    useAuthStore: {
      getState: () => authState,
      subscribe: (cb: (state: typeof authState, prev: typeof authState) => void) => {
        authSubscribers.add(cb);
        return () => authSubscribers.delete(cb);
      },
    },
    usePreferencesStore: {
      getState: () => prefsState,
      subscribe: (cb: (state: typeof prefsState, prev: typeof prefsState) => void) => {
        prefsSubscribers.add(cb);
        return () => prefsSubscribers.delete(cb);
      },
    },
  };
});

vi.mock('../engine/mobile-engine', () => ({
  getMobileEngine: () => null,
}));

vi.mock('../engine/tauri-storage', () => ({
  isTauriRuntime: () => true,
}));

import { __resetWidgetsForTest, initWidgets } from './index';

function setAuth(next: typeof authState) {
  const prev = { ...authState };
  authState.token = next.token;
  authState.user = next.user;
  for (const cb of authSubscribers) cb({ ...authState }, prev);
}

describe('widgets coordinator', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    addPluginListenerMock.mockClear();
    listeners.clear();
    getTasksMock.mockClear();
    completeTaskMock.mockClear();
    listCalendarSubscriptionsMock.mockReset();
    listCalendarSubscriptionsMock.mockResolvedValue([]);
    getCalendarEventsMock.mockReset();
    getCalendarEventsMock.mockResolvedValue([]);
    requestNavigationMock.mockClear();
    requestTaskRevealMock.mockClear();
    authState.token = null;
    authState.user = null;
    authSubscribers.clear();
    prefsSubscribers.clear();
    __resetWidgetsForTest();
  });

  afterEach(() => {
    __resetWidgetsForTest();
  });

  it('冷启动与热启动点击小组件时分发导航与任务定位', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:widgets|take_launch_action') {
        return { kind: 'navigate', target: '/projects/p-1' };
      }
      if (cmd === 'plugin:widgets|take_pending_completions') return [];
      return undefined;
    });

    initWidgets();
    await vi.waitFor(() => {
      expect(requestNavigationMock).toHaveBeenCalledWith('/projects/p-1');
    });

    listeners.get('widgets:launch-action')?.({ kind: 'reveal', target: 'task-42' });
    expect(requestTaskRevealMock).toHaveBeenCalledWith('task-42');
  });

  it('登录时消费待落库勾选完成并推送快照，登出时清空快照与快速添加数据', async () => {
    const tappedAt = Date.parse('2026-12-15T05:30:00.000Z');
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:widgets|take_launch_action') return null;
      if (cmd === 'plugin:widgets|take_pending_completions') {
        return [{ taskId: 'task-9', tappedAt }];
      }
      return undefined;
    });

    initWidgets();
    setAuth({ token: 'tok', user: { id: 'u-1', email: 'a@b.c' } });

    await vi.waitFor(() => {
      expect(completeTaskMock).toHaveBeenCalledWith('task-9', {
        settledAt: '2026-12-15T05:30:00.000Z',
      });
    });

    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'plugin:widgets|sync_snapshot',
        expect.objectContaining({ args: { data: expect.any(String) } }),
      );
      expect(invokeMock).toHaveBeenCalledWith(
        'plugin:statusbar|set_quick_add_data',
        expect.objectContaining({ args: { data: expect.any(String) } }),
      );
    });

    setAuth({ token: null, user: null });
    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith('plugin:widgets|clear_snapshot');
      expect(invokeMock).toHaveBeenCalledWith('plugin:statusbar|clear_quick_add_data');
    });
  });

  it('有启用日历订阅时拉取日程并写入快照；日程接口失败时不阻断快照推送', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'plugin:widgets|take_launch_action') return null;
      if (cmd === 'plugin:widgets|take_pending_completions') return [];
      return undefined;
    });
    listCalendarSubscriptionsMock.mockResolvedValueOnce([
      { id: 'sub-1', name: 'Work', color: 'blue', enabled: true },
    ]);
    getCalendarEventsMock.mockResolvedValueOnce([
      {
        id: 'ev-1',
        subscriptionId: 'sub-1',
        color: 'blue',
        title: '站会',
        start: '2026-12-17',
        end: '2026-12-18',
        allDay: true,
      },
    ]);

    initWidgets();
    setAuth({ token: 'tok', user: { id: 'u-1', email: 'a@b.c' } });

    await vi.waitFor(() => {
      expect(getCalendarEventsMock).toHaveBeenCalledTimes(1);
      expect(invokeMock).toHaveBeenCalledWith(
        'plugin:widgets|sync_snapshot',
        expect.objectContaining({ args: { data: expect.any(String) } }),
      );
    });

    const syncCall = invokeMock.mock.calls.find(
      (call) => call[0] === 'plugin:widgets|sync_snapshot',
    );
    const payload = JSON.parse((syncCall?.[1] as { args: { data: string } }).args.data);
    expect(payload.weekStartsOn).toBe(1);
    expect(payload.calendarEvents).toEqual([
      { id: 'ev-1', title: '站会', date: '2026-12-17', color: 'blue' },
    ]);

    // 登出再登入且日程请求失败时仍正常推送快照
    invokeMock.mockClear();
    setAuth({ token: null, user: null });
    listCalendarSubscriptionsMock.mockRejectedValueOnce(new Error('offline'));
    setAuth({ token: 'tok2', user: { id: 'u-2', email: 'b@b.c' } });

    await vi.waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'plugin:widgets|sync_snapshot',
        expect.objectContaining({ args: { data: expect.any(String) } }),
      );
    });
  });
});
