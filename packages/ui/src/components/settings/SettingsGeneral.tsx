import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { toast } from 'sonner';

import {
  LOGGING_MODES,
  REVIEW_DEFAULT_KINDS,
  type LoggingMode,
  type ReviewDefaultKind,
  type ReviewInterval,
} from '@taskora/shared';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { ReviewIntervalEditor, useReviewIntervalLabel } from '@/components/review/ReviewFields';
import { cn } from '@/lib/utils';
import { useListboxNavigation } from '../../lib/useListboxNavigation';
import ReminderReliabilitySection from './ReminderReliabilitySection';
import { detectKeyPlatform, shortcutLabel } from '@/components/keyboard/keymap';
import {
  OptionButton,
  SettingsGroup,
  SettingsOptionGroup,
  SettingsPage,
  SettingsRow,
  useSettingsNav,
  SettingsRadio,
} from './SettingsList';
import {
  currentStatusBarController,
  getClientKind,
  getNotificationShell,
  useKeybindingsStore,
  useLoggingActions,
  usePreferencesStore,
  useUpdatePreferences,
} from '@taskora/api';

/**
 * 开机自启走桌面壳 Rust 命令（launch_at_login.rs）而非 autostart 插件
 * guest-js：壳层会持久化用户意图，启动时补回被安装包覆盖安装删掉的
 * 登录项。invoke 按需动态 import，不进入 web 端运行路径。
 */
const invokeShell = async <T,>(cmd: string, args?: Record<string, unknown>) => {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
};

/**
 * 桌面端专属系统设置（如开机自启）只在桌面 Tauri 运行时出现。
 * 注意：移动端同样是 Tauri shell（webview 里也会注入 __TAURI_INTERNALS__），
 * 所以仅靠 __TAURI_INTERNALS__ 无法区分桌面与移动，必须同时校验 clientKind。
 */
const isDesktopRuntime = () => '__TAURI_INTERNALS__' in globalThis && getClientKind() === 'desktop';

/** 状态栏常驻通知（android-status-bar）：仅 Android 渲染，且控制器已注册。 */
const getStatusBar = () => (getClientKind() === 'mobile' ? currentStatusBarController() : null);

/** 提醒可靠性（ADR 2026-09-27-android-native-reminder-delivery）：仅实现了投递诊断的通知薄壳（Android）渲染。 */
const getReliabilityShell = () => {
  const shell = getNotificationShell();
  return shell?.reliability && shell.openSystemSettings ? shell : null;
};

const formatZone = (zone: string) => zone.replaceAll('_', ' ');

/** 窄屏时区选项页：顶部搜索框 + ✓ 列表，选中后返回上一级。 */
function TimeZonePicker({
  zones,
  onSelect,
}: {
  zones: string[];
  onSelect: (zone: string) => void;
}) {
  const { t } = useTranslation(['settings', 'search']);
  const current = usePreferencesStore((s) => s.timeZone);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase().replaceAll(' ', '_');
  const filtered = q ? zones.filter((z) => z.toLowerCase().includes(q)) : zones;

  // 打开时把当前时区滚到视口中间（列表按字母序有数百项）。
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: 'center' });
  }, []);

  return (
    <SettingsPage>
      <div className="relative flex items-center">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-4 h-4 w-4 text-muted-foreground"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('settings:timeZoneSearch')}
          aria-label={t('settings:timeZoneSearch')}
          className="h-12 w-full rounded-full bg-card pl-10 pr-10 text-base outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {query.length > 0 && (
          <button
            type="button"
            aria-label={t('search:clearSearch')}
            onClick={() => setQuery('')}
            className="absolute right-2 flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground active:bg-accent"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
      <SettingsGroup role={filtered.length > 0 ? 'radiogroup' : undefined}>
        {filtered.length === 0 ? (
          <SettingsRow
            label={<span className="text-muted-foreground">{t('settings:noMatches')}</span>}
          />
        ) : (
          filtered.map((zone) => (
            <button
              key={zone}
              ref={zone === current ? currentRef : undefined}
              type="button"
              role="radio"
              aria-checked={zone === current}
              onClick={() => onSelect(zone)}
              className="flex min-h-14 w-full items-center gap-4 px-4 py-2 text-left text-base transition-colors active:bg-accent"
            >
              <SettingsRadio checked={zone === current} />
              <span className="min-w-0 flex-1 truncate">{formatZone(zone)}</span>
            </button>
          ))
        )}
      </SettingsGroup>
    </SettingsPage>
  );
}

/** 桌面端可搜索时区浮层主体：每次打开重新挂载以重置搜索词与滚动位置。 */
function TimeZonePopoverBody({
  zones,
  current,
  onSelect,
}: {
  zones: string[];
  current: string;
  onSelect: (zone: string) => void;
}) {
  const { t } = useTranslation(['settings', 'search']);
  const [query, setQuery] = useState('');
  const trimmed = query.trim();
  const filtered = useMemo(() => {
    const q = trimmed.toLowerCase().replaceAll(' ', '_');
    return q ? zones.filter((z) => z.toLowerCase().includes(q)) : zones;
  }, [trimmed, zones]);

  const { listboxId, active, setActiveIndex, optionId, onKeyDown } = useListboxNavigation(
    filtered,
    onSelect,
  );
  const initialIndex = useMemo(
    () => (trimmed ? 0 : Math.max(zones.indexOf(current), 0)),
    [trimmed, zones, current],
  );

  useEffect(() => {
    setActiveIndex(initialIndex);
  }, [initialIndex, setActiveIndex]);

  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView?.({ block: 'center' });
  }, []);

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 border-b border-border px-2 pb-1.5">
        <Search aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <input
          type="text"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={t('settings:timeZoneSearch')}
          aria-label={t('settings:timeZoneSearch')}
          aria-controls={listboxId}
          aria-activedescendant={filtered.length > 0 ? optionId(active) : undefined}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        {query.length > 0 && (
          <button
            type="button"
            aria-label={t('search:clearSearch')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setQuery('')}
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div
        id={listboxId}
        role="listbox"
        aria-label={t('settings:timeZone')}
        // SettingsModal 外层模态 Dialog 的滚动锁会拦截 portal 内的滚轮 / 触摸滚动，截断冒泡让列表自己滚。
        onWheel={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        className="flex max-h-64 flex-col gap-0.5 overflow-y-auto pt-1"
      >
        {filtered.length === 0 ? (
          <p className="px-2 py-4 text-center text-meta text-muted-foreground">
            {t('settings:noMatches')}
          </p>
        ) : (
          filtered.map((zone, index) => {
            const selected = zone === current;
            const highlighted = index === active;
            return (
              <button
                key={zone}
                id={optionId(index)}
                ref={selected ? currentRef : undefined}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseMove={() => index !== active && setActiveIndex(index)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onSelect(zone)}
                className={cn(
                  'flex min-h-7 w-full shrink-0 items-center gap-2 rounded-md px-2.5 py-1 text-left text-sm transition-colors',
                  highlighted
                    ? 'bg-accent text-foreground'
                    : selected
                      ? 'bg-selection text-foreground'
                      : 'text-foreground',
                  selected && 'font-medium',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{formatZone(zone)}</span>
                <Check
                  aria-hidden
                  className={cn(
                    'ml-auto h-3.5 w-3.5 shrink-0 text-primary',
                    selected ? 'opacity-100' : 'opacity-0',
                  )}
                />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

/** 桌面端账号时区可搜索选择器（替代原生 `<select>`）。 */
function DesktopTimeZonePicker({
  id,
  value,
  zones,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  zones: string[];
  disabled?: boolean;
  onChange: (zone: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          disabled={disabled}
          className="inline-flex h-9 w-full select-none items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-body text-foreground transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent/60 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className="truncate">{formatZone(value)}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground/80" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-[16rem] p-1.5"
      >
        <TimeZonePopoverBody
          zones={zones}
          current={value}
          onSelect={(zone) => {
            setOpen(false);
            if (zone !== value) onChange(zone);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** 窄屏某一档默认回顾间隔的选项页：读 store 的当前值，改动即时生效。 */
function DefaultReviewIntervalPage({
  kind,
  onChange,
}: {
  kind: ReviewDefaultKind;
  onChange: (kind: ReviewDefaultKind, next: ReviewInterval) => void;
}) {
  const value = usePreferencesStore((s) => s.defaultReviewIntervals[kind]);
  return (
    <SettingsPage>
      <SettingsGroup>
        <div className="p-2">
          <ReviewIntervalEditor value={value} onChange={(next) => onChange(kind, next)} />
        </div>
      </SettingsGroup>
    </SettingsPage>
  );
}

/**
 * 「通用」设置页。
 *
 * - 「在时间视图中按项目/区域分组任务」：全平台可见，随用户偏好跨设备同步
 *   （与主题/语言同一管线）。
 * - 「登录时自动启动」：仅桌面端（Tauri）渲染，经壳层 launch_at_login
 *   命令读写（见 invokeShell）。
 */
export default function SettingsGeneral() {
  const { t } = useTranslation(['settings', 'common', 'review']);
  const mobileNav = useSettingsNav();
  const desktop = isDesktopRuntime();
  // null = 初始加载中（开关禁用）；boolean = 系统登录项当前状态。
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);

  const timeZone = usePreferencesStore((s) => s.timeZone);
  const zones = Array.from(
    new Set([
      timeZone,
      'UTC',
      ...(typeof Intl.supportedValuesOf === 'function'
        ? Intl.supportedValuesOf('timeZone')
        : [
            'Asia/Shanghai',
            'Asia/Tokyo',
            'Europe/London',
            'America/New_York',
            'America/Los_Angeles',
          ]),
    ]),
  ).sort();
  const handleTimeZoneChange = (zone: string) => {
    const previous = usePreferencesStore.getState().timeZone;
    usePreferencesStore.getState().setTimeZone(zone);
    updatePreferences.mutate(
      { timeZone: zone },
      {
        onError: () => {
          usePreferencesStore.getState().setTimeZone(previous);
          toast.error(t('common:saveFailed'));
        },
      },
    );
  };

  const bucketGrouping = usePreferencesStore((s) => s.bucketGrouping);
  const setBucketGrouping = usePreferencesStore((s) => s.setBucketGrouping);
  const defaultReviewIntervals = usePreferencesStore((s) => s.defaultReviewIntervals);
  const reviewIntervalLabel = useReviewIntervalLabel();
  const updatePreferences = useUpdatePreferences();

  // 状态栏常驻通知（Android）：控制器在 mobile init 时注册；初始值同步读取。
  const statusBar = getStatusBar();
  const [statusBarEnabled, setStatusBarEnabled] = useState(() =>
    statusBar ? statusBar.isEnabled() : null,
  );
  const [statusBarPending, setStatusBarPending] = useState(false);
  const reliabilityShell = getReliabilityShell();

  const handleStatusBarChange = async (next: boolean) => {
    if (!statusBar || statusBarPending) return;
    setStatusBarPending(true);
    try {
      const applied = await statusBar.setEnabled(next);
      if (next && !applied) {
        // 权限被拒：不开，引导文案提示去系统设置授权。
        toast.error(t('settings:statusBarPermissionDenied'));
        return;
      }
    } catch (error) {
      console.warn('[status-bar] setting failed:', error);
      toast.error(t('settings:statusBarFailed'));
    } finally {
      setStatusBarEnabled(statusBar.isEnabled());
      setStatusBarPending(false);
    }
  };

  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    invokeShell<boolean>('launch_at_login_get')
      .then((v) => {
        if (!cancelled) setEnabled(v);
      })
      .catch(() => {
        // 读取失败（权限/平台问题）：显示为关闭，允许用户重试开启。
        if (!cancelled) setEnabled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [desktop]);

  const handleChange = async (next: boolean) => {
    if (pending) return;
    setPending(true);
    try {
      await invokeShell('launch_at_login_set', { enabled: next });
      setEnabled(next);
    } catch {
      toast.error(t('settings:launchAtLoginFailed'));
    } finally {
      setPending(false);
    }
  };

  // 与 SettingsAppearance 同一惯例：本地乐观更新 + 失败回滚。
  const handleGroupingChange = (next: boolean) => {
    const prev = usePreferencesStore.getState().bucketGrouping;
    setBucketGrouping(next);
    updatePreferences.mutate(
      { bucketGrouping: next },
      {
        onError: () => {
          usePreferencesStore.getState().setBucketGrouping(prev);
          toast.error(t('common:saveFailed'));
        },
      },
    );
  };

  // 移入时机（Logging Mode）：本地乐观更新 + 失败回滚，由 useLoggingActions 负责
  const loggingMode = usePreferencesStore((s) => s.loggingMode);
  const { setLoggingMode } = useLoggingActions();
  const keyOverrides = useKeybindingsStore((s) => s.overrides);
  const logShortcut = mobileNav
    ? null
    : shortcutLabel('logCompleted', detectKeyPlatform(), keyOverrides);
  const loggingHint =
    loggingMode === 'MANUAL' && logShortcut
      ? t('settings:loggingModeHint_MANUALShortcut', { shortcut: logShortcut })
      : t(`settings:loggingModeHint_${loggingMode}`);
  const handleLoggingModeChange = (mode: LoggingMode) => {
    setLoggingMode(mode).catch(() => toast.error(t('common:saveFailed')));
  };

  const handleDefaultReviewIntervalChange = (kind: ReviewDefaultKind, next: ReviewInterval) => {
    const prev = usePreferencesStore.getState().defaultReviewIntervals;
    const intervals = { ...prev, [kind]: next };
    usePreferencesStore.getState().setDefaultReviewIntervals(intervals);
    updatePreferences.mutate(
      { defaultReviewIntervals: intervals },
      {
        onError: () => {
          usePreferencesStore.getState().setDefaultReviewIntervals(prev);
          toast.error(t('common:saveFailed'));
        },
      },
    );
  };

  if (mobileNav) {
    // 窄屏：列表单元格（时区推入搜索选项页，开关放行内，说明作分组脚注）
    return (
      <SettingsPage>
        <SettingsGroup footer={t('settings:timeZoneHint')}>
          <SettingsRow
            label={t('settings:timeZone')}
            value={formatZone(timeZone)}
            onClick={() =>
              mobileNav.push({
                title: t('settings:timeZone'),
                render: () => (
                  <TimeZonePicker
                    zones={zones}
                    onSelect={(zone) => {
                      handleTimeZoneChange(zone);
                      mobileNav.pop();
                    }}
                  />
                ),
              })
            }
          />
        </SettingsGroup>

        <SettingsGroup footer={t('settings:groupTasksByParentHint')}>
          <SettingsRow
            label={t('settings:groupTasksByParent')}
            htmlFor="bucket-grouping"
            control={
              <Switch
                id="bucket-grouping"
                checked={bucketGrouping}
                onCheckedChange={handleGroupingChange}
              />
            }
          />
        </SettingsGroup>

        <SettingsOptionGroup
          header={t('settings:loggingMode')}
          footer={loggingHint}
          options={LOGGING_MODES.map((mode) => ({
            value: mode,
            label: t(`settings:loggingMode_${mode}`),
          }))}
          value={loggingMode}
          onChange={handleLoggingModeChange}
        />

        <SettingsGroup
          header={t('review:defaultInterval')}
          footer={t('review:defaultIntervalHint')}
        >
          {REVIEW_DEFAULT_KINDS.map((kind) => (
            <SettingsRow
              key={kind}
              label={t(`review:defaultFor_${kind}`)}
              value={reviewIntervalLabel(defaultReviewIntervals[kind])}
              onClick={() =>
                mobileNav.push({
                  title: t(`review:defaultFor_${kind}`),
                  render: () => (
                    <DefaultReviewIntervalPage
                      kind={kind}
                      onChange={handleDefaultReviewIntervalChange}
                    />
                  ),
                })
              }
            />
          ))}
        </SettingsGroup>

        {statusBar && statusBarEnabled !== null && (
          <SettingsGroup footer={t('settings:statusBarHint')}>
            <SettingsRow
              label={t('settings:statusBar')}
              htmlFor="status-bar"
              control={
                <Switch
                  id="status-bar"
                  checked={statusBarEnabled}
                  disabled={statusBarPending}
                  onCheckedChange={handleStatusBarChange}
                />
              }
            />
          </SettingsGroup>
        )}

        {reliabilityShell && <ReminderReliabilitySection shell={reliabilityShell} />}
      </SettingsPage>
    );
  }

  return (
    <div className="flex max-w-lg flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Label htmlFor="account-time-zone">{t('settings:timeZone')}</Label>
        <DesktopTimeZonePicker
          id="account-time-zone"
          value={timeZone}
          zones={zones}
          disabled={updatePreferences.isPending}
          onChange={handleTimeZoneChange}
        />
        <p className="text-sm text-muted-foreground">{t('settings:timeZoneHint')}</p>
      </div>

      {/* 在时间视图中按项目/区域分组任务 */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="bucket-grouping">{t('settings:groupTasksByParent')}</Label>
          <Switch
            id="bucket-grouping"
            checked={bucketGrouping}
            onCheckedChange={handleGroupingChange}
          />
        </div>
        <p className="text-sm text-muted-foreground">{t('settings:groupTasksByParentHint')}</p>
      </div>

      {/* 完成的条目移入 Logbook 的时机（Logging Mode） */}
      <div className="flex flex-col gap-2">
        <Label>{t('settings:loggingMode')}</Label>
        <div className="flex gap-1">
          {LOGGING_MODES.map((mode) => (
            <OptionButton
              key={mode}
              active={loggingMode === mode}
              onClick={() => handleLoggingModeChange(mode)}
            >
              {t(`settings:loggingMode_${mode}`)}
            </OptionButton>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">{loggingHint}</p>
      </div>

      {/* 默认回顾间隔（Review）：项目 / 区域两档，只决定新建时写入的间隔 */}
      <div className="flex flex-col gap-2">
        <Label>{t('review:defaultInterval')}</Label>
        {REVIEW_DEFAULT_KINDS.map((kind) => (
          <div key={kind} className="flex items-center justify-between gap-4">
            <span className="text-sm">{t(`review:defaultFor_${kind}`)}</span>
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" size="sm">
                  {reviewIntervalLabel(defaultReviewIntervals[kind])}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64 p-1">
                <ReviewIntervalEditor
                  value={defaultReviewIntervals[kind]}
                  onChange={(next) => handleDefaultReviewIntervalChange(kind, next)}
                />
              </PopoverContent>
            </Popover>
          </div>
        ))}
        <p className="text-sm text-muted-foreground">{t('review:defaultIntervalHint')}</p>
      </div>

      {/* 状态栏快速添加（仅 Android） */}
      {statusBar && statusBarEnabled !== null && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="status-bar">{t('settings:statusBar')}</Label>
            <Switch
              id="status-bar"
              checked={statusBarEnabled}
              disabled={statusBarPending}
              onCheckedChange={handleStatusBarChange}
            />
          </div>
          <p className="text-sm text-muted-foreground">{t('settings:statusBarHint')}</p>
        </div>
      )}

      {/* 提醒可靠性（仅 Android） */}
      {reliabilityShell && <ReminderReliabilitySection shell={reliabilityShell} />}

      {/* 登录时自动启动（仅桌面端） */}
      {desktop && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="launch-at-login">{t('settings:launchAtLogin')}</Label>
            <Switch
              id="launch-at-login"
              checked={enabled === true}
              disabled={enabled === null || pending}
              onCheckedChange={handleChange}
            />
          </div>
          <p className="text-sm text-muted-foreground">{t('settings:launchAtLoginHint')}</p>
        </div>
      )}
    </div>
  );
}
