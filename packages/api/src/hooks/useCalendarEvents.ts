import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import type { CreateCalendarSubscriptionDto, UpdateCalendarSubscriptionDto } from '@taskora/shared';

import {
  createCalendarSubscription,
  deleteCalendarSubscription,
  getCalendarEvents,
  listCalendarSubscriptions,
  updateCalendarSubscription,
} from '@/api/calendar.api';
import { useAuthStore } from '@/stores/auth.store';
import { usePreferencesStore } from '@/stores/preferences.store';
import { groupCalendarEventsByDay, type DayCalendarEvent } from '@/utils/calendarEvents';
import {
  clearCalendarEventSnapshot,
  currentCalendarSnapshotEpoch,
  readCalendarEventSnapshot,
  writeCalendarEventSnapshot,
} from '@/utils/calendarEventSnapshot';

export const calendarKeys = {
  all: ['calendar'] as const,
  subscriptions: ['calendar', 'subscriptions'] as const,
  events: (from: string, to: string, timeZone: string) =>
    ['calendar', 'events', from, to, timeZone] as const,
};

/** 日历订阅（ADR 2026-10-10-calendar-subscriptions-fetched-by-hub），设置页管理用。 */
export function useCalendarSubscriptions() {
  return useQuery({
    queryKey: calendarKeys.subscriptions,
    queryFn: listCalendarSubscriptions,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
}

const EMPTY = new Map<string, DayCalendarEvent[]>();

/**
 * [from, to]（账号时区的日期键，含首尾）内的日程，按天分组。
 * 直接请求 `/calendar/events`（避免先查订阅列表造成的串行瀑布），会话内常驻内存并用
 * 本机可丢弃只读快照承接冷启动、跨天与短时离线展示。
 */
export function useCalendarEvents(from: string, to: string): Map<string, DayCalendarEvent[]> {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const timeZone = usePreferencesStore((s) => s.timeZone);
  const enabled = Boolean(userId);
  const { data: events } = useQuery({
    queryKey: [...calendarKeys.events(from, to, timeZone), userId] as const,
    queryFn: async () => {
      const epoch = currentCalendarSnapshotEpoch();
      const result = await getCalendarEvents(from, to);
      if (userId && useAuthStore.getState().user?.id === userId) {
        writeCalendarEventSnapshot(userId, from, to, timeZone, result, Date.now(), epoch);
      }
      return result;
    },
    enabled,
    // 禁用 5 分钟默认回收并用本地只读快照承接冷启动；回退为默认 gcTime 会导致切页 5 分钟后再次空白等待。
    // See ADR 2027-01-02-calendar-event-swr-and-local-snapshot.
    gcTime: Infinity,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
    retry: false,
    initialData: () => (userId ? readCalendarEventSnapshot(userId, from, to, timeZone) : undefined),
    initialDataUpdatedAt: 0,
  });
  return useMemo(
    () => (enabled && events ? groupCalendarEventsByDay(events, from, to, timeZone) : EMPTY),
    [enabled, events, from, to, timeZone],
  );
}

function useInvalidateCalendar() {
  const queryClient = useQueryClient();
  return () => {
    clearCalendarEventSnapshot();
    void queryClient.invalidateQueries({ queryKey: calendarKeys.all });
  };
}

export function useCreateCalendarSubscription() {
  const invalidate = useInvalidateCalendar();
  return useMutation({
    mutationFn: (data: CreateCalendarSubscriptionDto) => createCalendarSubscription(data),
    onSuccess: invalidate,
  });
}

export function useUpdateCalendarSubscription() {
  const invalidate = useInvalidateCalendar();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateCalendarSubscriptionDto }) =>
      updateCalendarSubscription(id, data),
    onSuccess: invalidate,
  });
}

export function useDeleteCalendarSubscription() {
  const invalidate = useInvalidateCalendar();
  return useMutation({
    mutationFn: (id: string) => deleteCalendarSubscription(id),
    onSuccess: invalidate,
  });
}
