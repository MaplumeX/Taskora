/**
 * Repeat Rule 纯函数 — 规范化、下一次出现日期与确定性 id 派生
 * （recurring-tasks spec / ADR 2026-09-23-deterministic-repeat-instance-ids）。
 *
 * 一切与重复任务相关的计算都是纯函数：不触库、不触时钟、可跨端复用
 * （Engine 设备侧派生、REST hub 侧派生共用同一实现，保证两端派生出
 * 同一逻辑实例的同一 id）。日期以日历日期（YYYY-MM-DD）参与运算；
 * 旧 ISO 计划日期及完成时刻先按显式账号时区解码，与运行设备时区无关
 * （ADR 2026-09-26-calendar-dates-and-account-time-zone）。
 *
 * 周模式的周期对齐固定为「周一起始」（ISO 周），与界面周起始偏好无关：
 * 周起始是展示偏好，混入规则语义会让不同偏好的设备派生出不同 id。
 */

import { calendarDateKey, instantDateKey, type RepeatRule, type RepeatUnit } from '@taskora/shared';

/** interval 上限：防整周搜索循环爆炸（Things 也无超长间隔）。 */
const MAX_INTERVAL = 999;

const UNITS: ReadonlySet<RepeatUnit> = new Set(['day', 'week', 'month', 'year']);

// ---------- 规范化 ----------

/**
 * 规则 → 规范形；非法输入返回 null。
 *
 * 规范形契约（哈希稳定性的前提）：
 * - unit ∈ {day, week, month, year}；
 * - interval 为 ≥1 的整数；
 * - weekdays 仅在 unit=week 且非空时存在，升序去重、值域 0-6（0=周日）；
 * - monthDays 仅在 unit=month 且非空时存在，升序去重、值域 1-31；
 * - anchor 恒存在（缺失默认 scheduled）；
 * - until 仅在合法日期时存在，归一为 YYYY-MM-DD。
 */
export function normalizeRepeatRule(input: unknown): RepeatRule | null {
  if (input == null || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;

  const unit = raw.unit;
  if (typeof unit !== 'string' || !UNITS.has(unit as RepeatUnit)) return null;

  const interval = raw.interval;
  if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1) return null;
  if (interval > MAX_INTERVAL) return null;

  const anchor =
    raw.anchor === 'completion' ? 'completion' : raw.anchor === 'scheduled' ? 'scheduled' : null;
  if (anchor === null) return null;

  let weekdays: number[] | undefined;
  if (unit === 'week' && Array.isArray(raw.weekdays)) {
    const cleaned = [
      ...new Set(
        raw.weekdays.filter(
          (d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6,
        ),
      ),
    ].sort((a, b) => a - b);
    if (cleaned.length > 0) weekdays = cleaned;
  }

  let monthDays: number[] | undefined;
  if (unit === 'month' && Array.isArray(raw.monthDays)) {
    const cleaned = [
      ...new Set(
        raw.monthDays.filter(
          (d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 31,
        ),
      ),
    ].sort((a, b) => a - b);
    if (cleaned.length > 0) monthDays = cleaned;
  }

  let until: string | undefined;
  if (typeof raw.until === 'string') {
    const parsed = dayKey(raw.until);
    if (parsed !== null) until = parsed;
  }

  // 键序与 canonicalRepeatRule 保持一致：unit, interval, weekdays?, monthDays?, anchor, until?
  return {
    unit: unit as RepeatUnit,
    interval,
    ...(weekdays ? { weekdays } : {}),
    ...(monthDays ? { monthDays } : {}),
    anchor,
    ...(until ? { until } : {}),
  };
}

/** 规则的规范序列化（键序固定）。哈希前必须经此函数。 */
export function canonicalRepeatRule(rule: RepeatRule): string {
  const normalized = normalizeRepeatRule(rule);
  if (normalized === null) throw new Error('canonicalRepeatRule: 非法规则');
  // 键序即构造序：unit, interval, weekdays?, monthDays?, anchor, until?
  // 可选键缺省时不出现，新增可选键不改变存量规则的规范串（派生 id 稳定）
  const parts: string[] = [
    `"unit":${JSON.stringify(normalized.unit)}`,
    `"interval":${normalized.interval}`,
  ];
  if (normalized.weekdays) parts.push(`"weekdays":${JSON.stringify(normalized.weekdays)}`);
  if (normalized.monthDays) parts.push(`"monthDays":${JSON.stringify(normalized.monthDays)}`);
  parts.push(`"anchor":${JSON.stringify(normalized.anchor)}`);
  if (normalized.until) parts.push(`"until":${JSON.stringify(normalized.until)}`);
  return `{${parts.join(',')}}`;
}

// ---------- 日期运算（UTC 日） ----------

/** 任意日期串（YYYY-MM-DD 或完整 ISO）→ 规范日历日键；非法或不存在的日期（如 2026-02-31）返回 null。 */
function dayKey(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month - 1)) return null;
  if (value.length > 10 && Number.isNaN(Date.parse(value))) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/** UTC 日键 → Date（UTC 零点），便于统一用 getUTC* 运算。 */
function utcDate(key: string): Date | null {
  const date = new Date(`${key}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function keyOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(
    date.getUTCDate(),
  ).padStart(2, '0')}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** 加 N 个月，日溢出钳制到目标月末日（1-31 + 1M → 2-28）。 */
function addMonthsClamped(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const total = year * 12 + month + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  return new Date(
    Date.UTC(targetYear, targetMonth, Math.min(day, daysInMonth(targetYear, targetMonth))),
  );
}

/** 自 date 起的第 N 天（UTC）。 */
function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

/** 距 ISO 周起始（周一）的天偏移：周一=0 … 周日=6。 */
function isoWeekdayIndex(date: Date): number {
  return (date.getUTCDay() + 6) % 7;
}

/** 该日所在 ISO 周的周一。 */
function startOfIsoWeek(date: Date): Date {
  return addDays(date, -isoWeekdayIndex(date));
}

/**
 * 下一次出现日期。
 *
 * - anchor=scheduled：从出现日（Occurrence Date，`occurrenceDate ?? scheduledDate`）
 *   推进（固定节奏：房租/例会不漂移，改期只挪这一次），结果须晚于计划日期——
 *   例外挪到下一次之后时，被它越过的出现日一并跳过；已过的计划日期保留计算值
 *   （落 Today 由视图口径表达）；
 * - anchor=completion：从 settledAt（了结时刻的账号时区日）推进（间隔型：
 *   换床单/备份从实际完成时算起）；settledAt 缺失时退回 scheduledDate；
 * - 结果超过 until（不含当天）→ null：链终止，不派生实例；
 * - 锚点缺失/非法 → null。
 */
export function nextOccurrenceDate(
  rule: RepeatRule,
  input: {
    scheduledDate: string | null;
    /** 出现日（recurring-tasks-v4）：为空即等于计划日期；只对 anchor=scheduled 生效。 */
    occurrenceDate?: string | null;
    settledAt?: string | null;
    timeZone?: string;
    legacyDateTimeZone?: string;
  },
): string | null {
  const normalized = normalizeRepeatRule(rule);
  if (normalized === null) return null;

  let anchorValue: string | null;
  let scheduledValue: string | null = null;
  try {
    const zone = input.timeZone ?? 'UTC';
    const legacyZone = input.legacyDateTimeZone ?? zone;
    if (normalized.anchor === 'completion' && input.settledAt) {
      anchorValue = instantDateKey(input.settledAt, zone);
    } else {
      scheduledValue = input.scheduledDate
        ? calendarDateKey(input.scheduledDate, legacyZone)
        : null;
      anchorValue =
        normalized.anchor === 'scheduled' && input.occurrenceDate
          ? calendarDateKey(input.occurrenceDate, legacyZone)
          : scheduledValue;
    }
  } catch {
    return null;
  }
  if (anchorValue === null) return null;
  const anchor = utcDate(anchorValue);
  if (anchor === null) return null;

  let next = stepOccurrence(normalized, anchor);
  // 例外挪到了下一次之后：沿链推进到计划日期之后（每步严格前进，必然终止）
  if (scheduledValue !== null && anchorValue !== scheduledValue) {
    while (keyOf(next) <= scheduledValue) next = stepOccurrence(normalized, next);
  }

  const nextKey = keyOf(next);
  if (normalized.until && nextKey > normalized.until) return null;
  return nextKey;
}

/** 锚点之后（不含）规则的下一个出现日；不看 until。 */
function stepOccurrence(rule: RepeatRule, anchor: Date): Date {
  switch (rule.unit) {
    case 'day':
      return addDays(anchor, rule.interval);
    case 'week':
      return nextWeeklyOccurrence(anchor, rule);
    case 'month':
      return nextMonthlyOccurrence(anchor, rule);
    case 'year':
      return addMonthsClamped(anchor, rule.interval * 12);
  }
}

/**
 * 未了结就推进（跳过本次 / Next Copy）时传给 nextOccurrenceDate 的 settledAt。
 *
 * 真正完成时 anchor=completion 从完成日推算，可以早于计划日期；但这里任务并未
 * 完成，结果不能不晚于当前计划日期。所以计划日期在未来（账号时区）时返回 null，
 * 让推算退回计划日期；其余情况返回 now（今天视作完成日）。anchor=scheduled 不看
 * settledAt。
 */
export function earlyAdvanceSettledAt(
  rule: RepeatRule,
  input: {
    scheduledDate: string | null;
    now: string;
    timeZone?: string;
    legacyDateTimeZone?: string;
  },
): string | null {
  if (normalizeRepeatRule(rule)?.anchor !== 'completion' || !input.scheduledDate) return input.now;
  try {
    const zone = input.timeZone ?? 'UTC';
    const scheduled = calendarDateKey(input.scheduledDate, input.legacyDateTimeZone ?? zone);
    return scheduled > instantDateKey(input.now, zone) ? null : input.now;
  } catch {
    return input.now;
  }
}

/**
 * 跳过本次的目标日期（recurring-tasks-v2 issue 02）。
 *
 * - anchor=scheduled：从出现日（`occurrenceDate ?? scheduledDate`）沿链反复推进，
 *   取第一个晚于出现日与计划日期、且不早于今天（账号时区）的出现日——计划在
 *   今天或未来时即严格下一次，已错过多轮计划日期时跳过全部错过的；
 * - anchor=completion：计划在今天或已过时以今天为锚推进一次（等同「今天完成」时
 *   的下一次）；计划在未来时从计划日期推进，结果总晚于计划日期；
 * - 链在此之前终结（until）→ null：无可跳到的日期。
 */
export function skipOccurrenceDate(
  rule: RepeatRule,
  input: {
    scheduledDate: string | null;
    /** 出现日（recurring-tasks-v4）：为空即等于计划日期。 */
    occurrenceDate?: string | null;
    now: Date | string;
    timeZone?: string;
    legacyDateTimeZone?: string;
  },
): string | null {
  const zone = input.timeZone ?? 'UTC';
  const now = typeof input.now === 'string' ? input.now : input.now.toISOString();
  const zones = { timeZone: zone, legacyDateTimeZone: input.legacyDateTimeZone };
  if (normalizeRepeatRule(rule)?.anchor === 'completion') {
    return nextOccurrenceDate(rule, {
      ...zones,
      scheduledDate: input.scheduledDate,
      settledAt: earlyAdvanceSettledAt(rule, { ...zones, scheduledDate: input.scheduledDate, now }),
    });
  }
  let today: string;
  try {
    today = instantDateKey(now, zone);
  } catch {
    return null;
  }
  // 每步严格前进至少一天，until 或到达今天必然终止
  let next = nextOccurrenceDate(rule, {
    ...zones,
    scheduledDate: input.scheduledDate,
    occurrenceDate: input.occurrenceDate,
  });
  while (next !== null && next < today) {
    next = nextOccurrenceDate(rule, { ...zones, scheduledDate: next });
  }
  return next;
}

/**
 * 更新规则（recurring-tasks-v4）：把规则对齐到新日期——这一环从出现日 from
 * 挪到 to，此后按新规则重复。
 *
 * - week 且有 weekdays：去掉 from 的星期几（不在集合中则不去），加入 to 的星期几；
 * - month 且有 monthDays：去掉在 from 所在月钳制后落在 from 那天的日子（优先
 *   恰好等于的那个），加入 to 的日子；
 * - 其他（day、year、无星期几 / 日子的 week / month）：规则不变，新计划日期
 *   即新锚点。
 *
 * interval、anchor、until 不变；结果为规范形。非法规则或日期原样返回规范形。
 */
export function retargetRepeatRule(rule: RepeatRule, from: string, to: string): RepeatRule {
  const normalized = normalizeRepeatRule(rule);
  if (normalized === null) return rule;
  const fromKey = dayKey(from);
  const toKey = dayKey(to);
  const fromDate = fromKey === null ? null : utcDate(fromKey);
  const toDate = toKey === null ? null : utcDate(toKey);
  if (fromDate === null || toDate === null) return normalized;

  if (normalized.unit === 'week' && normalized.weekdays) {
    const weekdays = normalized.weekdays.filter((day) => day !== fromDate.getUTCDay());
    return normalizeRepeatRule({ ...normalized, weekdays: [...weekdays, toDate.getUTCDay()] })!;
  }
  if (normalized.unit === 'month' && normalized.monthDays) {
    const fromDay = fromDate.getUTCDate();
    const lastDay = daysInMonth(fromDate.getUTCFullYear(), fromDate.getUTCMonth());
    const exact = normalized.monthDays.includes(fromDay);
    const monthDays = normalized.monthDays.filter((day) =>
      exact ? day !== fromDay : Math.min(day, lastDay) !== fromDay,
    );
    return normalizeRepeatRule({ ...normalized, monthDays: [...monthDays, toDate.getUTCDate()] })!;
  }
  return normalized;
}

/**
 * week 单位的下一次出现：锚点所在周为第 0 周，第 k×interval 周为活跃周；
 * 活跃周内的指定星期几（0=周日…6=周六）都是出现日。取锚点之后（不含）
 * 的最小出现日。无 weekdays 时为「锚点 + interval 周」。
 */
function nextWeeklyOccurrence(anchor: Date, rule: RepeatRule): Date {
  if (!rule.weekdays || rule.weekdays.length === 0) {
    return addDays(anchor, rule.interval * 7);
  }
  const weekdays = new Set(rule.weekdays);
  const anchorWeekStart = startOfIsoWeek(anchor);
  // 最坏间隔：interval 周内的最后一个可能星期几 → 锚点后 interval*7 + 6 天内必有一次出现
  for (let offset = 1; offset <= rule.interval * 7 + 6; offset += 1) {
    const candidate = addDays(anchor, offset);
    if (!weekdays.has(candidate.getUTCDay())) continue;
    const weeks = Math.round(
      (startOfIsoWeek(candidate).getTime() - anchorWeekStart.getTime()) / (7 * 86_400_000),
    );
    if (weeks >= 0 && weeks % rule.interval === 0) return candidate;
  }
  // 理论不可达（interval 周内必有活跃出现日）；防御性返回
  return addDays(anchor, rule.interval * 7);
}

/**
 * month 单位的下一次出现：无 monthDays 时为「锚点 + interval 月」（日溢出
 * 钳制到月末）。有 monthDays 时锚点所在月为第 0 月，第 k×interval 月为
 * 活跃月；活跃月内每个日子钳制到当月天数后都是出现日，取锚点之后（不含）
 * 的最小出现日。钳制只作用于当月，[31] 下个月仍回到 31 号，不漂移。
 */
function nextMonthlyOccurrence(anchor: Date, rule: RepeatRule): Date {
  if (!rule.monthDays || rule.monthDays.length === 0) {
    return addMonthsClamped(anchor, rule.interval);
  }
  const anchorKey = keyOf(anchor);
  // 第 0 个活跃月若已无晚于锚点的出现日，第 1 个活跃月必有
  for (let k = 0; k <= 1; k += 1) {
    const total = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() + k * rule.interval;
    const year = Math.floor(total / 12);
    const month = total % 12;
    const lastDay = daysInMonth(year, month);
    for (const day of rule.monthDays) {
      const candidate = new Date(Date.UTC(year, month, Math.min(day, lastDay)));
      if (keyOf(candidate) > anchorKey) return candidate;
    }
  }
  // 理论不可达；防御性返回
  return addMonthsClamped(anchor, rule.interval);
}

// ---------- 确定性 id 派生（ADR 2026-09-23-deterministic-repeat-instance-ids） ----------

/** FNV-1a 32 位（Math.imul 保持 32 位语义，跨端确定）。 */
function fnv1a32(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 四种子 FNV-1a → 32 位十六进制串（跨端稳定的拼接哈希）。 */
function stableHash(...parts: string[]): string {
  const canonical = parts.join('\u0000');
  const seeds = [0x811c9dc5, 0x01000193, 0xdeadbeef, 0x9e3779b9];
  return seeds.map((seed) => fnv1a32(canonical, seed).toString(16).padStart(8, '0')).join('');
}

/**
 * Repeat Instance id = hash(parentTaskId, canonicalRule, occurrenceDate)。
 * 同一逻辑实例无论由哪台设备派生，id 相同 —— 多设备并发完成天然去重，
 * 字段级 LWW 照常收敛（ADR 2026-09-23-deterministic-repeat-instance-ids）。rule 必须先规范化再入哈希。
 */
export function deriveRepeatInstanceId(
  parentTaskId: string,
  rule: RepeatRule,
  occurrenceDate: string,
): string {
  return stableHash('repeat', parentTaskId, canonicalRepeatRule(rule), occurrenceDate);
}

/**
 * 派生 Subtask id = hash(parentInstanceId, subtask 序号)。
 * 两台并发派生的设备对同一父实例产出同一子任务集合。
 */
export function deriveSubtaskId(parentInstanceId: string, ordinal: number): string {
  return stableHash('subtask', parentInstanceId, String(ordinal));
}

/**
 * 派生 Attachment id = hash(parentInstanceId, 附件序号)（ADR 2026-10-07-task-attachments-and-blob-store）。
 * 与 Subtask 同一口径：并发派生的两台设备对同一父实例产出同一组附件。
 */
export function deriveAttachmentId(parentInstanceId: string, ordinal: number): string {
  return stableHash('attachment', parentInstanceId, String(ordinal));
}

/**
 * 重复项目实例 id = hash(parentProjectId, canonicalRule, occurrenceDate)
 * （recurring-projects spec）。与任务实例同一口径，另起命名空间。
 */
export function deriveRepeatProjectId(
  parentProjectId: string,
  rule: RepeatRule,
  occurrenceDate: string,
): string {
  return stableHash('repeat-project', parentProjectId, canonicalRepeatRule(rule), occurrenceDate);
}

/**
 * 重复项目实例内的副本 id = hash(实例项目 id, 实体种类, 来源实体 id)。
 * 按来源 id 而非序号派生：两端数据尚有未同步的差异时，同一来源仍得到
 * 同一 id，不会错位。
 */
export function deriveRepeatCopyId(
  instanceProjectId: string,
  kind: 'project-heading' | 'task' | 'subtask' | 'attachment',
  sourceId: string,
): string {
  return stableHash('repeat-copy', instanceProjectId, kind, sourceId);
}
