import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { CalendarSubscription } from '@prisma/client';
import {
  CALENDAR_COLORS,
  CALENDAR_EVENTS_MAX_DAYS,
  isCalendarColor,
  type CalendarColor,
  type CalendarEventDto,
  type CalendarSubscriptionDto,
} from '@taskora/shared';

import { PrismaService } from '../prisma/prisma.service';
import { userCalendarZones } from '../users/account-time-zone';
import type {
  CreateCalendarSubscriptionBody,
  UpdateCalendarSubscriptionBody,
} from './dto/calendar.dto';
import { CalendarFetchError, fetchCalendarText, normalizeCalendarUrl } from './fetch-calendar';
import { expandCalendar, parseCalendar, type ParsedCalendar } from './ics';

/** 解析结果的缓存时长：过期后下次查询走 SWR 后台刷新。 */
export const CACHE_TTL_MS = 15 * 60 * 1000;
/** 后台刷新失败后的重试冷却：避免异常上游在每次查询时被反复击穿。 */
export const FAILED_RETRY_COOLDOWN_MS = 5 * 60 * 1000;
/** 缓存的订阅数上限（超出时淘汰最早拉取的）。 */
const CACHE_MAX_ENTRIES = 500;

interface CacheEntry {
  url: string;
  fetchedAt: number;
  /** 最近一次刷新失败后的冷却截止时刻；为空或已过表示允许再次后台刷新。 */
  retryAfter: number | null;
  calendar: ParsedCalendar;
}

/**
 * 日历订阅（ADR 2026-10-10-calendar-subscriptions-fetched-by-hub）：订阅存在 hub，日程由 hub 拉取 ICS、按订阅缓存
 * 解析结果，查询时按账号时区展开到区间。不是同步实体，不经 merger。
 */
@Injectable()
export class CalendarService {
  private readonly logger = new Logger(CalendarService.name);
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<ParsedCalendar | null>>();

  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string): Promise<CalendarSubscriptionDto[]> {
    const rows = await this.prisma.calendarSubscription.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toDto);
  }

  async create(userId: string, body: CreateCalendarSubscriptionBody) {
    const url = toUrl(body.url);
    // 添加前先拉取一次：链接无效当场告知，而不是留下一个永远失败的订阅
    let calendar: ParsedCalendar;
    try {
      calendar = await downloadAndParse(url);
    } catch (error) {
      throw new UnprocessableEntityException(fetchErrorCode(error));
    }
    const color = body.color ?? (await this.leastUsedColor(userId));
    const row = await this.prisma.calendarSubscription.create({
      data: {
        userId,
        url,
        name: body.name?.trim() || calendar.name || new URL(url).hostname,
        color,
        lastFetchedAt: new Date(),
      },
    });
    this.remember(row.id, url, calendar);
    return toDto(row);
  }

  async update(userId: string, id: string, body: UpdateCalendarSubscriptionBody) {
    await this.findOwned(userId, id);
    const row = await this.prisma.calendarSubscription.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name.trim() || undefined } : {}),
        ...(body.color !== undefined ? { color: body.color } : {}),
        ...(body.enabled !== undefined ? { enabled: body.enabled } : {}),
      },
    });
    return toDto(row);
  }

  async remove(userId: string, id: string) {
    await this.findOwned(userId, id);
    await this.prisma.calendarSubscription.delete({ where: { id } });
    this.cache.delete(id);
    return { ok: true };
  }

  /** 所有启用订阅在 [from, to]（账号时区的日期键，含首尾）内的日程。 */
  async events(userId: string, from: string, to: string): Promise<CalendarEventDto[]> {
    const span = daySpan(from, to);
    if (span === null || span < 1 || span > CALENDAR_EVENTS_MAX_DAYS) {
      throw new BadRequestException('invalid_range');
    }
    const [zones, subscriptions] = await Promise.all([
      userCalendarZones(this.prisma, userId),
      this.prisma.calendarSubscription.findMany({
        where: { userId, enabled: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const perSubscription = await Promise.all(
      subscriptions.map(async (subscription) => {
        const calendar = await this.load(subscription);
        if (!calendar) return [];
        const color = isCalendarColor(subscription.color) ? subscription.color : 'blue';
        return expandCalendar(calendar, { from, to, timeZone: zones.timeZone }).map(
          (occurrence): CalendarEventDto => {
            const id = `${subscription.id}:${occurrence.uid}:${occurrence.start}`;
            const base = {
              id,
              subscriptionId: subscription.id,
              color,
              title: occurrence.title,
              location: occurrence.location,
            };
            return occurrence.allDay
              ? { ...base, allDay: true, start: occurrence.start, end: occurrence.end }
              : {
                  ...base,
                  allDay: false,
                  start: new Date(occurrence.start).toISOString(),
                  end: new Date(occurrence.end).toISOString(),
                };
          },
        );
      }),
    );
    return perSubscription.flat();
  }

  /**
   * 订阅的解析结果：新鲜缓存直接用；过期缓存走 SWR（立即返回旧值并在后台刷新，
   * 失败后进入 5 分钟冷却）；冷未命中则等待拉取。
   * See ADR 2027-01-02-calendar-event-swr-and-local-snapshot.
   */
  private async load(subscription: CalendarSubscription): Promise<ParsedCalendar | null> {
    const cached = this.cache.get(subscription.id);
    const hasSameUrl = cached !== undefined && cached.url === subscription.url;
    const now = Date.now();
    if (hasSameUrl && now - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.calendar;
    }
    if (hasSameUrl) {
      // 过期命中时绝不阻塞当前请求，否则用户会卡在外部 ICS 超时（最长 15s）上；
      // 若上游刚失败则遵守冷却窗口，防止反复击穿异常源。
      // See ADR 2027-01-02-calendar-event-swr-and-local-snapshot.
      if (cached.retryAfter === null || now >= cached.retryAfter) {
        void this.refresh(subscription, cached.calendar);
      }
      return cached.calendar;
    }
    return this.refresh(subscription, null);
  }

  private refresh(
    subscription: CalendarSubscription,
    fallback: ParsedCalendar | null,
  ): Promise<ParsedCalendar | null> {
    const existing = this.inflight.get(subscription.id);
    if (existing) return existing;
    const pending = this.executeRefresh(subscription, fallback).finally(() => {
      if (this.inflight.get(subscription.id) === pending) {
        this.inflight.delete(subscription.id);
      }
    });
    this.inflight.set(subscription.id, pending);
    return pending;
  }

  private async executeRefresh(
    subscription: CalendarSubscription,
    fallback: ParsedCalendar | null,
  ): Promise<ParsedCalendar | null> {
    let calendar: ParsedCalendar;
    try {
      calendar = await downloadAndParse(subscription.url);
    } catch (error) {
      const code = fetchErrorCode(error);
      const current = this.cache.get(subscription.id);
      if (current && current.url === subscription.url) {
        current.retryAfter = Date.now() + FAILED_RETRY_COOLDOWN_MS;
      }
      if (subscription.lastError !== code) {
        this.logger.warn(`calendar subscription ${subscription.id} failed: ${code}`);
        await this.recordFetch(subscription.id, { lastError: code });
      }
      return fallback;
    }
    const stillExists = await this.recordFetch(subscription.id, {
      lastFetchedAt: new Date(),
      lastError: null,
    });
    // 订阅若已在拉取期间被删除，不再回填内存缓存。
    // See ADR 2027-01-02-calendar-event-swr-and-local-snapshot.
    if (stillExists) {
      this.remember(subscription.id, subscription.url, calendar);
    }
    return calendar;
  }

  private async recordFetch(
    id: string,
    data: { lastFetchedAt?: Date; lastError: string | null },
  ): Promise<boolean> {
    try {
      // 订阅可能在拉取期间被删除
      const result = await this.prisma.calendarSubscription.updateMany({ where: { id }, data });
      return result.count > 0;
    } catch (error) {
      // 后台 SWR 刷新不得因数据库异常产生未捕获拒绝
      this.logger.warn(`calendar subscription ${id} status update failed: ${String(error)}`);
      return false;
    }
  }

  private remember(id: string, url: string, calendar: ParsedCalendar) {
    this.cache.delete(id);
    this.cache.set(id, { url, fetchedAt: Date.now(), retryAfter: null, calendar });
    while (this.cache.size > CACHE_MAX_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private async findOwned(userId: string, id: string) {
    const row = await this.prisma.calendarSubscription.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Calendar subscription not found');
    return row;
  }

  /** 新订阅的颜色：调色板里用得最少的一个（同数取靠前的）。 */
  private async leastUsedColor(userId: string): Promise<CalendarColor> {
    const rows = await this.prisma.calendarSubscription.findMany({
      where: { userId },
      select: { color: true },
    });
    const counts = new Map<string, number>(CALENDAR_COLORS.map((color) => [color, 0]));
    for (const { color } of rows) counts.set(color, (counts.get(color) ?? 0) + 1);
    return CALENDAR_COLORS.reduce((best, color) =>
      (counts.get(color) ?? 0) < (counts.get(best) ?? 0) ? color : best,
    );
  }
}

async function downloadAndParse(url: string): Promise<ParsedCalendar> {
  const text = await fetchCalendarText(url);
  try {
    return parseCalendar(text);
  } catch {
    throw new CalendarFetchError('not_ics');
  }
}

function toUrl(input: string): string {
  try {
    return normalizeCalendarUrl(input).toString();
  } catch (error) {
    throw new BadRequestException(fetchErrorCode(error));
  }
}

function fetchErrorCode(error: unknown): string {
  return error instanceof CalendarFetchError ? error.storedCode : 'unreachable';
}

/** 两个日期键之间的天数（含首尾）；不合法时为 null。 */
function daySpan(from: string, to: string): number | null {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return Math.round((end - start) / 86_400_000) + 1;
}

function toDto(row: CalendarSubscription): CalendarSubscriptionDto {
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    color: isCalendarColor(row.color) ? row.color : 'blue',
    enabled: row.enabled,
    lastFetchedAt: row.lastFetchedAt?.toISOString() ?? null,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
  };
}
