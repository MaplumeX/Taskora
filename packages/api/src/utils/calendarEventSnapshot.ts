import type { CalendarEventDto } from '@taskora/shared';

/**
 * 日程的本机可丢弃只读快照（localStorage，按 userId 隔离）：不进 Local Replica、不同步，
 * 仅用于冷启动 / 跨天 / 短时离线时先展示最近拉取的日程，同时后台静默刷新。
 * See ADR 2027-01-02-calendar-event-swr-and-local-snapshot.
 */

const STORAGE_KEY = 'taskora.calendarEventsSnapshot';
const MAX_ENTRIES = 6;
export const CALENDAR_SNAPSHOT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface CalendarSnapshotEntry {
  from: string;
  to: string;
  timeZone: string;
  savedAt: number;
  events: CalendarEventDto[];
}

interface CalendarSnapshotStore {
  userId: string;
  entries: CalendarSnapshotEntry[];
}

let snapshotEpoch = 0;

/** 每次清空快照时递增；用于阻止登出或订阅变更前发出的在途请求回写旧数据。 */
export function currentCalendarSnapshotEpoch(): number {
  return snapshotEpoch;
}

function getStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function isSnapshotEntry(value: unknown): value is CalendarSnapshotEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.from === 'string' &&
    typeof entry.to === 'string' &&
    typeof entry.timeZone === 'string' &&
    typeof entry.savedAt === 'number' &&
    Number.isFinite(entry.savedAt) &&
    Array.isArray(entry.events)
  );
}

function readStore(): CalendarSnapshotStore | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed?.userId !== 'string' || !Array.isArray(parsed.entries)) return null;
    return {
      userId: parsed.userId,
      entries: parsed.entries.filter(isSnapshotEntry),
    };
  } catch {
    return null;
  }
}

/**
 * 读取与目标区间同账号时区的最近快照：
 * 1. 精确命中 `(from, to)`；
 * 2. 完整覆盖目标区间（如跨天后昨日 `upcomingDateRange` 仍覆盖今天至后月）；
 * 3. 与目标区间重叠的条目按保存时间新者优先合并去重。
 */
export function readCalendarEventSnapshot(
  userId: string,
  from: string,
  to: string,
  timeZone: string,
  now = Date.now(),
): CalendarEventDto[] | undefined {
  const store = readStore();
  if (!store || store.userId !== userId) return undefined;

  const valid = store.entries
    .filter(
      (entry) =>
        entry.timeZone === timeZone &&
        entry.savedAt <= now + 60_000 &&
        now - entry.savedAt <= CALENDAR_SNAPSHOT_MAX_AGE_MS,
    )
    .sort((a, b) => b.savedAt - a.savedAt);

  if (valid.length === 0) return undefined;

  const exact = valid.find((entry) => entry.from === from && entry.to === to);
  if (exact) return exact.events;

  const covering = valid.find((entry) => entry.from <= from && entry.to >= to);
  if (covering) return covering.events;

  const overlapping = valid.filter((entry) => entry.from <= to && entry.to >= from);
  if (overlapping.length === 0) return undefined;

  const seen = new Set<string>();
  const merged: CalendarEventDto[] = [];
  for (const entry of overlapping) {
    for (const event of entry.events) {
      if (seen.has(event.id)) continue;
      seen.add(event.id);
      merged.push(event);
    }
  }
  return merged;
}

/**
 * 写入指定区间的日程快照（LRU 最多保留 6 个区间）；遇到存储配额不足时逐步淘汰旧条目，
 * 仍失败则静默放弃，不影响正常展示。
 */
export function writeCalendarEventSnapshot(
  userId: string,
  from: string,
  to: string,
  timeZone: string,
  events: CalendarEventDto[],
  now = Date.now(),
  expectedEpoch?: number,
): void {
  if (expectedEpoch !== undefined && expectedEpoch !== snapshotEpoch) return;
  const storage = getStorage();
  if (!storage) return;

  const existing = readStore();
  const kept =
    existing && existing.userId === userId
      ? existing.entries
          .filter(
            (entry) =>
              !(entry.from === from && entry.to === to && entry.timeZone === timeZone) &&
              now - entry.savedAt <= CALENDAR_SNAPSHOT_MAX_AGE_MS,
          )
          .sort((a, b) => b.savedAt - a.savedAt)
      : [];

  const nextEntries: CalendarSnapshotEntry[] = [
    { from, to, timeZone, savedAt: now, events },
    ...kept,
  ].slice(0, MAX_ENTRIES);

  // 配额不足时逐步丢弃较旧区间；极端大日历即使单条写不下也静默降级为纯内存缓存。
  for (let count = nextEntries.length; count >= 1; count--) {
    try {
      const payload: CalendarSnapshotStore = { userId, entries: nextEntries.slice(0, count) };
      storage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return;
    } catch {
      // retry with fewer entries
    }
  }
}

/** 清空本机日程快照（登出、401、订阅增删改、数据包导入时调用）。 */
export function clearCalendarEventSnapshot(): void {
  snapshotEpoch += 1;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
