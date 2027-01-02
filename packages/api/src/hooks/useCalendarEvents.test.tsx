import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CalendarEventDto, CalendarSubscriptionDto } from '@taskora/shared';

import * as calendarApi from '@/api/calendar.api';
import { useAuthStore } from '@/stores/auth.store';
import { usePreferencesStore } from '@/stores/preferences.store';
import {
  CALENDAR_SNAPSHOT_MAX_AGE_MS,
  clearCalendarEventSnapshot,
  readCalendarEventSnapshot,
  writeCalendarEventSnapshot,
} from '@/utils/calendarEventSnapshot';
import {
  useCalendarEvents,
  useDeleteCalendarSubscription,
  useUpdateCalendarSubscription,
} from './useCalendarEvents';

vi.mock('@/api/calendar.api', () => ({
  listCalendarSubscriptions: vi.fn(),
  createCalendarSubscription: vi.fn(),
  updateCalendarSubscription: vi.fn(),
  deleteCalendarSubscription: vi.fn(),
  getCalendarEvents: vi.fn(),
}));

const listSubscriptionsMock = vi.mocked(calendarApi.listCalendarSubscriptions);
const getEventsMock = vi.mocked(calendarApi.getCalendarEvents);
const updateSubscriptionMock = vi.mocked(calendarApi.updateCalendarSubscription);
const deleteSubscriptionMock = vi.mocked(calendarApi.deleteCalendarSubscription);

function makeEvent(id: string, title: string, date: string, endDate: string): CalendarEventDto {
  return {
    id,
    subscriptionId: 'sub-1',
    color: 'blue',
    title,
    location: null,
    allDay: true,
    start: date,
    end: endDate,
  };
}

function setSignedIn(userId: string) {
  useAuthStore.setState({
    token: 'test-token',
    user: {
      id: userId,
      email: `${userId}@example.com`,
      displayName: userId,
      avatarUrl: null,
      preferences: null,
    },
    refreshing: false,
  });
}

function createWrapper(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearCalendarEventSnapshot();
  usePreferencesStore.setState({ timeZone: 'Asia/Shanghai' });
  setSignedIn('user-1');
});

afterEach(() => {
  cleanup();
  useAuthStore.setState({ token: null, user: null, refreshing: false });
  localStorage.clear();
  clearCalendarEventSnapshot();
  vi.restoreAllMocks();
});

describe('useCalendarEvents caching and local snapshot', () => {
  it('fetches /calendar/events directly without waiting for /calendar/subscriptions', async () => {
    const events = [makeEvent('e1', 'Standup', '2026-10-12', '2026-10-13')];
    getEventsMock.mockResolvedValueOnce(events);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCalendarEvents('2026-10-12', '2026-10-31'), {
      wrapper: createWrapper(client),
    });

    await waitFor(() => {
      expect(result.current.get('2026-10-12')?.map((e) => e.event.title)).toEqual(['Standup']);
    });
    expect(getEventsMock).toHaveBeenCalledTimes(1);
    expect(listSubscriptionsMock).not.toHaveBeenCalled();
  });

  it('retains in-memory cache across unmount/remount beyond default 5-minute gcTime', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-12T08:00:00Z'));
      getEventsMock.mockResolvedValue([makeEvent('e1', 'Standup', '2026-10-12', '2026-10-13')]);

      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const first = renderHook(() => useCalendarEvents('2026-10-12', '2026-10-31'), {
        wrapper: createWrapper(client),
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(first.result.current.get('2026-10-12')?.map((e) => e.event.title)).toEqual([
        'Standup',
      ]);
      first.unmount();

      // Clear localStorage so the remount specifically proves React Query kept memory cache
      localStorage.clear();

      // Advance 10 minutes (> default 5 min gcTime): cache entry must still exist
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      });

      // Second mount shows cached data immediately even while background refetch is pending
      getEventsMock.mockReturnValueOnce(new Promise(() => {}));
      const second = renderHook(() => useCalendarEvents('2026-10-12', '2026-10-31'), {
        wrapper: createWrapper(client),
      });
      expect(second.result.current.get('2026-10-12')?.map((e) => e.event.title)).toEqual([
        'Standup',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('hydrates immediately from localStorage snapshot on cold start and offline failure', async () => {
    writeCalendarEventSnapshot('user-1', '2026-10-12', '2026-12-31', 'Asia/Shanghai', [
      makeEvent('e1', 'Cached Event', '2026-10-12', '2026-10-13'),
    ]);
    getEventsMock.mockRejectedValueOnce(new Error('offline'));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useCalendarEvents('2026-10-12', '2026-12-31'), {
      wrapper: createWrapper(client),
    });

    // Rendered synchronously on first frame before network resolves
    expect(result.current.get('2026-10-12')?.map((e) => e.event.title)).toEqual(['Cached Event']);

    // Stays rendered after background fetch fails offline
    await waitFor(() => expect(getEventsMock).toHaveBeenCalledTimes(1));
    expect(result.current.get('2026-10-12')?.map((e) => e.event.title)).toEqual(['Cached Event']);
  });

  it('reuses yesterday upcoming snapshot on daily rollover while refreshing in background', async () => {
    writeCalendarEventSnapshot('user-1', '2026-10-12', '2026-12-31', 'Asia/Shanghai', [
      makeEvent('e1', 'Tomorrow Meeting', '2026-10-13', '2026-10-14'),
    ]);
    getEventsMock.mockResolvedValueOnce([
      makeEvent('e1', 'Updated Meeting', '2026-10-13', '2026-10-14'),
    ]);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // Day rolled over: from advanced from 2026-10-12 to 2026-10-13
    const { result } = renderHook(() => useCalendarEvents('2026-10-13', '2026-12-31'), {
      wrapper: createWrapper(client),
    });

    // Immediate hit from yesterday's covering snapshot
    expect(result.current.get('2026-10-13')?.map((e) => e.event.title)).toEqual([
      'Tomorrow Meeting',
    ]);

    // Background refresh updates with fresh data
    await waitFor(() => {
      expect(result.current.get('2026-10-13')?.map((e) => e.event.title)).toEqual([
        'Updated Meeting',
      ]);
    });
  });

  it('isolates snapshots by userId and clears snapshot on logout', async () => {
    writeCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai', [
      makeEvent('e1', 'User1 Secret', '2026-10-12', '2026-10-13'),
    ]);

    // Different user must not see user-1 snapshot
    setSignedIn('user-2');
    getEventsMock.mockReturnValueOnce(new Promise(() => {}));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, unmount } = renderHook(() => useCalendarEvents('2026-10-12', '2026-10-31'), {
      wrapper: createWrapper(client),
    });
    expect(result.current.size).toBe(0);
    unmount();

    // Auth store clear() removes snapshot from localStorage
    setSignedIn('user-1');
    expect(
      readCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai'),
    ).toHaveLength(1);
    await useAuthStore.getState().clear();
    expect(
      readCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai'),
    ).toBeUndefined();
  });

  it('clears snapshot on subscription update and delete mutations', async () => {
    writeCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai', [
      makeEvent('e1', 'Old Color', '2026-10-12', '2026-10-13'),
    ]);
    updateSubscriptionMock.mockResolvedValueOnce({
      id: 'sub-1',
      name: 'Work',
      url: 'https://example.com/a.ics',
      color: 'red',
      enabled: false,
      lastFetchedAt: null,
      lastError: null,
      createdAt: '2026-10-01T00:00:00Z',
    } satisfies CalendarSubscriptionDto);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const updateHook = renderHook(() => useUpdateCalendarSubscription(), {
      wrapper: createWrapper(client),
    });
    await act(async () => {
      await updateHook.result.current.mutateAsync({ id: 'sub-1', data: { enabled: false } });
    });
    expect(
      readCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai'),
    ).toBeUndefined();

    writeCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai', [
      makeEvent('e2', 'To Remove', '2026-10-12', '2026-10-13'),
    ]);
    deleteSubscriptionMock.mockResolvedValueOnce({ ok: true });
    const deleteHook = renderHook(() => useDeleteCalendarSubscription(), {
      wrapper: createWrapper(client),
    });
    await act(async () => {
      await deleteHook.result.current.mutateAsync('sub-1');
    });
    expect(
      readCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai'),
    ).toBeUndefined();
  });

  it('ignores expired snapshots and degrades cleanly when localStorage throws QuotaExceededError', () => {
    const now = Date.now();
    writeCalendarEventSnapshot(
      'user-1',
      '2026-10-12',
      '2026-10-31',
      'Asia/Shanghai',
      [makeEvent('e1', 'Old', '2026-10-12', '2026-10-13')],
      now - CALENDAR_SNAPSHOT_MAX_AGE_MS - 1_000,
    );
    expect(
      readCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai', now),
    ).toBeUndefined();

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError', 'QuotaExceededError');
    });
    expect(() =>
      writeCalendarEventSnapshot('user-1', '2026-10-12', '2026-10-31', 'Asia/Shanghai', [
        makeEvent('e2', 'Huge', '2026-10-12', '2026-10-13'),
      ]),
    ).not.toThrow();
  });
});
