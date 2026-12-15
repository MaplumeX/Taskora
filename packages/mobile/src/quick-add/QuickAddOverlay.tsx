/**
 * Android 快速添加浮层的页面（QuickAddActivity 内嵌 WebView）。
 *
 * 卡片就是桌面 quick-add 窗口与展开任务同一张 QuickAddCard：标题、备注、
 * 字段栏（归属 / 计划日期 / Tag / 截止日期，窄屏选择器走居中卡片）。触屏
 * 没有快捷键，底部提示行换成按钮：在应用中继续 · 连续添加 · 添加。
 *
 * 透明区域点击 = 放弃并关闭（有选择器开着时只关选择器，与桌面一致）。
 */
import * as React from 'react';
import { Repeat, SquareArrowOutUpRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { QuickAddDraft } from '@taskora/api';
import { Start } from '@taskora/shared';
import {
  QuickAddCard,
  type QuickAddCardHandle,
  type QuickAddCardState,
  type QuickAddSubmitOptions,
} from '@taskora/ui/components/task/QuickAddCard';
import { Button } from '@taskora/ui/components/ui/button';
import { cn } from '@taskora/ui/lib/utils';

import type { QuickAddHost } from './host';

/** 连续添加开关（本机记忆；浮层 WebView 自己的 localStorage）。 */
export const CONTINUOUS_KEY = 'taskora-quick-add-continuous';
const NOTICE_MS = 1500;

/** 点按钮不抢标题的焦点：键盘保持弹出（连续添加时尤其要紧）。 */
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

/** 是否有字段选择器（窄屏 Dialog / 宽屏 Popover）开着。 */
const pickerOpen = () =>
  !!document.querySelector('[role="dialog"], [data-radix-popper-content-wrapper]');

/** 返回键：有选择器开着时以 Escape 关掉它（Radix 在 document 上监听）。 */
export function closeOpenPicker(): boolean {
  if (!pickerOpen()) return false;
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return true;
}

function readContinuous(): boolean {
  try {
    return window.localStorage.getItem(CONTINUOUS_KEY) === '1';
  } catch {
    return false;
  }
}

const DATE_YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 解析小组件等外部入口传入的初始预填 JSON（日期 / 归属 / Tag）。
 * 格式不合法时返回 undefined，浮层退回普通空白草稿。
 */
export function parseInitialDraft(
  raw: string | null | undefined,
): Partial<QuickAddCardState> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const state: Partial<QuickAddCardState> = {};
    if (typeof parsed.scheduledDate === 'string' && DATE_YMD_RE.test(parsed.scheduledDate)) {
      state.scheduledDate = parsed.scheduledDate;
      state.start = Start.ANYTIME;
    } else if (parsed.start === Start.SOMEDAY) {
      state.start = Start.SOMEDAY;
    }
    if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
      state.projectId = parsed.projectId;
      state.areaId = null;
      if (state.start !== Start.SOMEDAY) state.start = Start.ANYTIME;
    } else if (typeof parsed.areaId === 'string' && parsed.areaId.trim()) {
      state.areaId = parsed.areaId;
      state.projectId = null;
      if (state.start !== Start.SOMEDAY) state.start = Start.ANYTIME;
    }
    if (Array.isArray(parsed.tagIds)) {
      const ids = parsed.tagIds.filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      );
      if (ids.length > 0) state.tagIds = ids;
    }
    return Object.keys(state).length > 0 ? state : undefined;
  } catch {
    return undefined;
  }
}

export function QuickAddOverlay({ host }: { host: QuickAddHost }) {
  const { t } = useTranslation();
  const cardRef = React.useRef<QuickAddCardHandle>(null);
  const [continuous, setContinuous] = React.useState(readContinuous);
  const [notice, setNotice] = React.useState<string | null>(null);
  const initialState = React.useMemo(
    () => parseInitialDraft(host.getInitialDraft?.()),
    [host],
  );

  React.useEffect(() => {
    cardRef.current?.focusTitle();
    host.ready();
  }, [host]);

  React.useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const toggleContinuous = () => {
    const next = !continuous;
    setContinuous(next);
    try {
      window.localStorage.setItem(CONTINUOUS_KEY, next ? '1' : '0');
    } catch {
      // 存不下只影响下次打开的默认值
    }
  };

  const handleSubmit = (draft: QuickAddDraft, { keepOpen, openInApp }: QuickAddSubmitOptions) => {
    if (openInApp) {
      host.submit(JSON.stringify({ ...draft, openInApp: true }), 'openInApp');
      return;
    }
    host.submit(JSON.stringify(draft), keepOpen ? 'continue' : 'close');
    if (keepOpen) setNotice(t('statusbar:quickAddAdded'));
  };

  return (
    <div
      className="h-full px-3 pt-14"
      onClick={(e) => {
        if (e.target === e.currentTarget && !pickerOpen()) host.dismiss();
      }}
    >
      <QuickAddCard
        ref={cardRef}
        initialState={initialState}
        onSubmit={handleSubmit}
        onCancel={() => host.dismiss()}
        keepOpenOnEnter={continuous}
        footer={({ canSubmit, submit }) => (
          <div className="-mb-1 flex items-center gap-1 pl-6">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={!canSubmit}
              onClick={() => submit({ keepOpen: false, openInApp: true })}
              className="-ml-2.5 h-9 gap-1.5 px-2.5 text-muted-foreground"
            >
              <SquareArrowOutUpRight className="h-3.5 w-3.5" />
              {t('statusbar:quickAddContinueInApp')}
            </Button>
            <span
              role="status"
              className="min-w-0 flex-1 truncate text-right text-meta text-muted-foreground"
            >
              {notice}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={continuous}
              onMouseDown={keepFocus}
              onClick={toggleContinuous}
              className={cn(
                'h-9 gap-1.5 px-2.5',
                continuous
                  ? 'bg-selection text-primary hover:bg-selection hover:text-primary'
                  : 'text-muted-foreground',
              )}
            >
              <Repeat className="h-3.5 w-3.5" />
              {t('statusbar:quickAddContinuous')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!canSubmit}
              onMouseDown={keepFocus}
              onClick={() => submit({ keepOpen: continuous })}
              className="h-9 px-4 text-sm"
            >
              {t('statusbar:quickAddSubmit')}
            </Button>
          </div>
        )}
      />
    </div>
  );
}
