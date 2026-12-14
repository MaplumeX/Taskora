import {
  DEFAULT_LOGGING_MODE,
  DEFAULT_REVIEW_INTERVALS,
  isLoggingMode,
  isValidTimeZone,
  mergeTodaySeenKeys,
  normalizeFeatureFlags,
  normalizeReviewIntervalDefaults,
  type FeatureFlags,
  type LoggingMode,
  type ReviewIntervalDefaults,
} from '@taskora/shared';

export type ThemeMode = 'light' | 'dark' | 'system';
export type Language = 'zh' | 'en';
export type WeekStartsOn = 0 | 1;

export interface ValidPreferences {
  timeZone: string;
  theme: ThemeMode;
  language: Language;
  weekStartsOn: WeekStartsOn;
  bucketGrouping: boolean;
  todayReviewedOn: string | null;
  todaySeenKeys: string[];
  defaultReviewIntervals: ReviewIntervalDefaults;
  loggingMode: LoggingMode;
  loggedThrough: string | null;
  hideLaterItemsInMovePicker: boolean;
  features: FeatureFlags;
}

export interface PreferencesDefaults {
  timeZone?: string;
  theme: ThemeMode;
  language: Language;
  weekStartsOn: WeekStartsOn;
  bucketGrouping: boolean;
  todayReviewedOn?: string | null;
  todaySeenKeys?: string[];
  defaultReviewIntervals?: ReviewIntervalDefaults;
  loggingMode?: LoggingMode;
  loggedThrough?: string | null;
  hideLaterItemsInMovePicker?: boolean;
  features?: FeatureFlags;
}

const THEME_MODES: readonly ThemeMode[] = ['light', 'dark', 'system'];
const LANGUAGES: readonly Language[] = ['zh', 'en'];

/**
 * Normalize an unknown preferences payload (server `User.preferences` Json
 * column, persisted localStorage state, or legacy keys) against strict
 * whitelists. Invalid or missing fields fall back to the provided defaults.
 *
 * Legacy tolerance: `weekStartsOn` may be the string `"0"`/`"1"` (older
 * hand-written localStorage / dirty Json column values) — accepted and
 * converted to numbers.
 */
export function normalizePreferences(
  raw: unknown,
  defaults: PreferencesDefaults,
): ValidPreferences {
  const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;

  const themeRaw = obj.theme;
  const theme: ThemeMode = THEME_MODES.includes(themeRaw as ThemeMode)
    ? (themeRaw as ThemeMode)
    : defaults.theme;

  const languageRaw = obj.language;
  const language: Language = LANGUAGES.includes(languageRaw as Language)
    ? (languageRaw as Language)
    : defaults.language;

  const weekRaw = obj.weekStartsOn;
  let weekStartsOn: WeekStartsOn;
  if (weekRaw === 0 || weekRaw === '0') {
    weekStartsOn = 0;
  } else if (weekRaw === 1 || weekRaw === '1') {
    weekStartsOn = 1;
  } else {
    weekStartsOn = defaults.weekStartsOn;
  }

  // 只接受真布尔值；缺失/脏值回落到调用方给的默认（本地现状或 true）。
  const groupingRaw = obj.bucketGrouping;
  const bucketGrouping = typeof groupingRaw === 'boolean' ? groupingRaw : defaults.bucketGrouping;

  const timeZone = isValidTimeZone(obj.timeZone) ? obj.timeZone : (defaults.timeZone ?? 'UTC');

  // 已确认日期只进不退：取载荷与默认（本地现状）中较晚者，脏值忽略。
  const reviewedRaw = isDateKey(obj.todayReviewedOn) ? obj.todayReviewedOn : null;
  const todayReviewedOn = laterDateKey(reviewedRaw, defaults.todayReviewedOn ?? null);
  // 单条已读取并集，剔除已确认日期覆盖的元素。
  const todaySeenKeys = mergeTodaySeenKeys(
    Array.isArray(obj.todaySeenKeys) ? obj.todaySeenKeys : [],
    defaults.todaySeenKeys,
    todayReviewedOn,
  );

  // 默认回顾间隔：逐档规范化，不合法的档回退默认（本地现状或初始值）。
  const defaultReviewIntervals = normalizeReviewIntervalDefaults(
    obj.defaultReviewIntervals,
    defaults.defaultReviewIntervals ?? DEFAULT_REVIEW_INTERVALS,
  );
  // 移入时机（ADR 2026-10-10-logging-mode-derived-from-account-watermark）：LWW，载荷里有就以载荷为准（null 也是值），
  // 缺失或脏值保留默认（本地现状）。
  const loggingMode = isLoggingMode(obj.loggingMode)
    ? obj.loggingMode
    : (defaults.loggingMode ?? DEFAULT_LOGGING_MODE);
  const loggedThrough =
    obj.loggedThrough === null || isInstant(obj.loggedThrough)
      ? (obj.loggedThrough as string | null)
      : (defaults.loggedThrough ?? null);
  // Hide Later Items（Move 选择器）：只接受真布尔值，缺省显示。
  const hideLaterItemsInMovePicker =
    typeof obj.hideLaterItemsInMovePicker === 'boolean'
      ? obj.hideLaterItemsInMovePicker
      : (defaults.hideLaterItemsInMovePicker ?? false);
  // 可选功能开关：未出现在载荷中的键保留本地默认，过滤非法键值。
  const features: FeatureFlags = {
    ...normalizeFeatureFlags(defaults.features),
    ...normalizeFeatureFlags(obj.features),
  };
  return {
    theme,
    language,
    weekStartsOn,
    bucketGrouping,
    timeZone,
    todayReviewedOn,
    todaySeenKeys,
    defaultReviewIntervals,
    loggingMode,
    loggedThrough,
    hideLaterItemsInMovePicker,
    features,
  };
}

function isInstant(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

function isDateKey(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** 两个 YYYY-MM-DD 中较晚者（字典序即日期序）；缺失一方取另一方。 */
export function laterDateKey(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

/** Whether a raw value is a valid theme mode. */
export function isValidThemeMode(value: unknown): value is ThemeMode {
  return THEME_MODES.includes(value as ThemeMode);
}

/** Whether a raw value is a valid language. */
export function isValidLanguage(value: unknown): value is Language {
  return LANGUAGES.includes(value as Language);
}
