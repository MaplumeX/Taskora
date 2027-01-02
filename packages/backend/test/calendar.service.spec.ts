import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CACHE_TTL_MS,
  CalendarService,
  FAILED_RETRY_COOLDOWN_MS,
} from '../src/calendar/calendar.service';
import { CalendarFetchError, fetchCalendarText } from '../src/calendar/fetch-calendar';
import type { PrismaService } from '../src/prisma/prisma.service';

vi.mock('../src/calendar/fetch-calendar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/calendar/fetch-calendar')>();
  return {
    ...actual,
    fetchCalendarText: vi.fn(),
  };
});

const fetchMock = vi.mocked(fetchCalendarText);

function makeIcs(title: string): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'X-WR-CALNAME:Work',
    'BEGIN:VEVENT',
    'UID:evt-1',
    'DTSTART;VALUE=DATE:20261012',
    'DTEND;VALUE=DATE:20261013',
    `SUMMARY:${title}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarness() {
  const subscription = {
    id: 'sub-1',
    userId: 'user-1',
    name: 'Work',
    url: 'https://calendar.example.com/work.ics',
    color: 'blue',
    enabled: true,
    lastFetchedAt: null as Date | null,
    lastError: null as string | null,
    createdAt: new Date('2026-10-01T00:00:00Z'),
    updatedAt: new Date('2026-10-01T00:00:00Z'),
  };
  let exists = true;

  const updateMany = vi.fn(
    async (args: {
      where: { id: string };
      data: { lastFetchedAt?: Date; lastError: string | null };
    }) => {
      if (!exists || args.where.id !== subscription.id) return { count: 0 };
      if (args.data.lastFetchedAt !== undefined) {
        subscription.lastFetchedAt = args.data.lastFetchedAt;
      }
      subscription.lastError = args.data.lastError;
      return { count: 1 };
    },
  );

  const prisma = {
    user: {
      findUnique: vi.fn(async () => ({
        preferences: { timeZone: 'Asia/Shanghai', legacyDateTimeZone: 'Asia/Shanghai' },
      })),
    },
    calendarSubscription: {
      findMany: vi.fn(async () => (exists && subscription.enabled ? [subscription] : [])),
      findFirst: vi.fn(async () => (exists ? subscription : null)),
      delete: vi.fn(async () => {
        exists = false;
        return subscription;
      }),
      updateMany,
    },
  } as unknown as PrismaService;

  const service = new CalendarService(prisma);
  return {
    service,
    subscription,
    updateMany,
    markDeleted: () => {
      exists = false;
    },
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
}

describe('CalendarService SWR caching', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-12T08:00:00Z'));
    fetchMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('serves fresh cache hits without re-fetching upstream', async () => {
    const { service } = createHarness();
    fetchMock.mockResolvedValueOnce(makeIcs('V1'));

    const first = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(first.map((e) => e.title)).toEqual(['V1']);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(CACHE_TTL_MS - 1_000);
    const second = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(second.map((e) => e.title)).toEqual(['V1']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns stale cache immediately on expiry and refreshes in the background', async () => {
    const { service } = createHarness();
    fetchMock.mockResolvedValueOnce(makeIcs('V1'));

    await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Expire cache and hang the background fetch
    vi.advanceTimersByTime(CACHE_TTL_MS + 1_000);
    const deferred = makeDeferred<string>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    // Must resolve immediately with stale V1 without waiting on deferred
    const stale = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(stale.map((e) => e.title)).toEqual(['V1']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Concurrent stale query reuses inflight refresh
    const staleAgain = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(staleAgain.map((e) => e.title)).toEqual(['V1']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Once background fetch completes, subsequent reads get V2
    deferred.resolve(makeIcs('V2'));
    await flushMicrotasks();

    const fresh = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(fresh.map((e) => e.title)).toEqual(['V2']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('deduplicates concurrent cold misses into one fetch and one DB status write', async () => {
    const { service, updateMany } = createHarness();
    const deferred = makeDeferred<string>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    const p1 = service.events('user-1', '2026-10-12', '2026-10-12');
    const p2 = service.events('user-1', '2026-10-12', '2026-10-12');
    await flushMicrotasks();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    deferred.resolve(makeIcs('Cold'));

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.map((e) => e.title)).toEqual(['Cold']);
    expect(r2.map((e) => e.title)).toEqual(['Cold']);
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it('keeps stale events and applies a retry cooldown when background refresh fails', async () => {
    const { service, subscription } = createHarness();
    fetchMock.mockResolvedValueOnce(makeIcs('V1'));
    await service.events('user-1', '2026-10-12', '2026-10-12');

    vi.advanceTimersByTime(CACHE_TTL_MS + 1_000);
    fetchMock.mockRejectedValueOnce(new CalendarFetchError('timeout'));

    const stale = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(stale.map((e) => e.title)).toEqual(['V1']);
    await flushMicrotasks();
    expect(subscription.lastError).toBe('timeout');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Within cooldown window: serves stale without hammering upstream
    vi.advanceTimersByTime(FAILED_RETRY_COOLDOWN_MS - 1_000);
    const duringCooldown = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(duringCooldown.map((e) => e.title)).toEqual(['V1']);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After cooldown expires: retries in background and clears lastError on recovery
    vi.advanceTimersByTime(2_000);
    fetchMock.mockResolvedValueOnce(makeIcs('Recovered'));
    const beforeRecovery = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(beforeRecovery.map((e) => e.title)).toEqual(['V1']);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    await flushMicrotasks();
    expect(subscription.lastError).toBeNull();
    const afterRecovery = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(afterRecovery.map((e) => e.title)).toEqual(['Recovered']);
  });

  it('does not resurrect cache when a subscription is deleted mid-refresh', async () => {
    const { service, markDeleted } = createHarness();
    fetchMock.mockResolvedValueOnce(makeIcs('V1'));
    await service.events('user-1', '2026-10-12', '2026-10-12');

    vi.advanceTimersByTime(CACHE_TTL_MS + 1_000);
    const deferred = makeDeferred<string>();
    fetchMock.mockReturnValueOnce(deferred.promise);

    await service.events('user-1', '2026-10-12', '2026-10-12');
    await service.remove('user-1', 'sub-1');
    markDeleted();

    deferred.resolve(makeIcs('Ghost'));
    await flushMicrotasks();

    // Access private cache via unknown cast to confirm deleted entry was not re-inserted
    const cache = (service as unknown as { cache: Map<string, unknown> }).cache;
    expect(cache.has('sub-1')).toBe(false);
  });

  it('records error and returns empty array on cold miss failure', async () => {
    const { service, subscription } = createHarness();
    fetchMock.mockRejectedValueOnce(new CalendarFetchError('http_error', 503));

    const result = await service.events('user-1', '2026-10-12', '2026-10-12');
    expect(result).toEqual([]);
    expect(subscription.lastError).toBe('http_error:503');
  });
});
