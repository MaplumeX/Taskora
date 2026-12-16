import * as React from 'react';
import { ChevronRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  DEFAULT_SMART_LIST_COLOR,
  DEFAULT_SMART_LIST_ICON,
  SMART_LIST_COLORS,
  SMART_LIST_ICONS,
  calendarDateKey,
  countSmartListRuleNodes,
  defaultSmartListRules,
  type SmartListColor,
  type SmartListIcon,
  type SmartListPreset,
  type SmartListRuleGroup,
} from '@taskora/shared';
import {
  currentLegacyDateTimeZone,
  useAreasQuery,
  useCreateSmartList,
  useFeatureEnabled,
  useProjectsQuery,
  useSmartListLivePreview,
  useSmartListQuery,
  useTagsQuery,
  useUiInteractionStore,
  useUpdateSmartList,
} from '@taskora/api';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { RuleGroupEditor } from './RuleGroupEditor';
import { SmartListPresetBar } from './SmartListPresetBar';
import {
  SMART_LIST_SWATCH_BG,
  smartListColorClass,
  smartListIconComponent,
} from './smartListTheme';

/**
 * Floating modal (desktop max-w-xl) / fullscreen sheet (mobile) for creating and editing Smart Lists.
 * Edits stay in draft until explicit Save so half-finished rules never spam Sync Hub.
 * See ADR 2026-12-16-smart-lists.
 */
export function SmartListEditorDialog() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const editorState = useUiInteractionStore((s) => s.smartListEditor);
  const closeEditor = useUiInteractionStore((s) => s.closeSmartListEditor);
  const open = editorState !== null;
  const editId = editorState?.mode === 'edit' ? editorState.smartListId : undefined;

  const { data: existing } = useSmartListQuery(editId, { enabled: Boolean(editId) });
  const { data: tags = [] } = useTagsQuery();
  const { data: areas = [] } = useAreasQuery();
  const { data: projects = [] } = useProjectsQuery();
  const depsEnabled = useFeatureEnabled('taskDependencies');

  const createSmartList = useCreateSmartList();
  const updateSmartList = useUpdateSmartList();

  const [title, setTitle] = React.useState('');
  const [icon, setIcon] = React.useState<SmartListIcon>(DEFAULT_SMART_LIST_ICON);
  const [color, setColor] = React.useState<SmartListColor>(DEFAULT_SMART_LIST_COLOR);
  const [rules, setRules] = React.useState<SmartListRuleGroup>(defaultSmartListRules);
  const [showCount, setShowCount] = React.useState(true);
  const [iconPickerOpen, setIconPickerOpen] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);

  const hydratedIdRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!open) {
      hydratedIdRef.current = null;
      setPreviewOpen(false);
      return;
    }
    if (editorState?.mode === 'create') {
      if (hydratedIdRef.current !== '__create__') {
        hydratedIdRef.current = '__create__';
        setTitle('');
        setIcon(DEFAULT_SMART_LIST_ICON);
        setColor(DEFAULT_SMART_LIST_COLOR);
        setRules(defaultSmartListRules());
        setShowCount(true);
      }
      return;
    }
    if (editorState?.mode === 'edit' && existing && hydratedIdRef.current !== existing.id) {
      hydratedIdRef.current = existing.id;
      setTitle(existing.title);
      setIcon(existing.icon);
      setColor(existing.color);
      setRules(existing.rules);
      setShowCount(existing.showCount);
    }
  }, [open, editorState, existing]);

  const preview = useSmartListLivePreview(rules, open, 5);
  const totalNodes = React.useMemo(() => countSmartListRuleNodes(rules), [rules]);
  const SelectedIcon = smartListIconComponent(icon);
  const legacyTz = currentLegacyDateTimeZone();

  const applyPreset = (preset: SmartListPreset) => {
    setTitle(t(preset.titleKey));
    setIcon(preset.icon);
    setColor(preset.color);
    setRules(preset.rules);
  };

  const pending = createSmartList.isPending || updateSmartList.isPending;
  const canSave = title.trim().length > 0 && !pending;

  const handleSave = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    const payload = {
      title: title.trim(),
      icon,
      color,
      rules,
      showCount,
    };
    if (editorState?.mode === 'edit') {
      updateSmartList.mutate(
        { id: editorState.smartListId, data: payload },
        {
          onSuccess: () => closeEditor(),
          onError: () => toast.error(t('common:saveFailed')),
        },
      );
    } else {
      createSmartList.mutate(payload, {
        onSuccess: (created) => {
          closeEditor();
          navigate(`/smart-lists/${created.id}`);
        },
        onError: () => toast.error(t('common:createFailed')),
      });
    }
  };

  const remainingPreviewCount = Math.max(0, preview.count - preview.sampleTasks.length);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && closeEditor()}>
      <DialogContent
        mobileFullscreen
        className="flex max-h-dvh flex-col gap-0 p-0 md:max-h-[85vh] md:max-w-xl"
      >
        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader className="shrink-0 border-b border-border/70 px-6 pb-4 pt-5 text-left max-md:pt-[calc(1rem+var(--safe-area-top))]">
            <DialogTitle>
              {editorState?.mode === 'edit'
                ? t('smartList:editTitle')
                : t('smartList:createTitle')}
            </DialogTitle>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5">
            {editorState?.mode === 'create' && <SmartListPresetBar onSelect={applyPreset} />}

            {/* Name + Icon/Color */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="smart-list-title" className="text-meta font-medium text-muted-foreground">
                {t('smartList:nameLabel')}
              </Label>
              <div className="flex items-center gap-2">
                <Popover open={iconPickerOpen} onOpenChange={setIconPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('smartList:iconAndColor')}
                      className="h-10 w-10 max-md:h-11 max-md:w-11 shrink-0 rounded-lg border border-input bg-background hover:bg-accent"
                    >
                      <SelectedIcon className={cn('h-5 w-5', smartListColorClass(color))} />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-72 p-3">
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-wrap gap-2">
                        {SMART_LIST_COLORS.map((swatch) => (
                          <button
                            key={swatch}
                            type="button"
                            aria-label={swatch}
                            aria-pressed={color === swatch}
                            onClick={() => setColor(swatch)}
                            className={cn(
                              'flex h-7 w-7 items-center justify-center rounded-full transition-transform',
                              color === swatch && 'ring-2 ring-ring ring-offset-2 ring-offset-popover',
                            )}
                          >
                            <span className={cn('h-5 w-5 rounded-full', SMART_LIST_SWATCH_BG[swatch])} />
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-7 gap-1 border-t border-border/70 pt-2.5">
                        {SMART_LIST_ICONS.map((iconName) => {
                          const Glyph = smartListIconComponent(iconName);
                          const selected = icon === iconName;
                          return (
                            <button
                              key={iconName}
                              type="button"
                              aria-label={iconName}
                              aria-pressed={selected}
                              onClick={() => {
                                setIcon(iconName);
                                setIconPickerOpen(false);
                              }}
                              className={cn(
                                'flex h-8 w-8 items-center justify-center rounded-md transition-colors',
                                selected
                                  ? 'bg-selection text-foreground'
                                  : 'hover:bg-accent text-muted-foreground hover:text-foreground',
                              )}
                            >
                              <Glyph className={cn('h-4 w-4', selected && smartListColorClass(color))} />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>

                <Input
                  id="smart-list-title"
                  autoFocus
                  value={title}
                  maxLength={120}
                  placeholder={t('smartList:namePlaceholder')}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-10 max-md:h-11 flex-1"
                />
              </div>
            </div>

            {/* Recursive Sentence-Pill Rule Builder */}
            <div className="flex flex-col gap-2">
              <span className="text-meta font-medium text-muted-foreground">
                {t('smartList:rulesLabel')}
              </span>
              <RuleGroupEditor
                group={rules}
                depth={1}
                totalNodes={totalNodes}
                tags={tags}
                areas={areas}
                projects={projects}
                taskDependenciesEnabled={depsEnabled}
                onChange={setRules}
              />
            </div>

            {/* Sidebar Count */}
            <div className="flex min-h-[36px] items-center justify-between gap-3 pt-1">
              <Label htmlFor="smart-list-show-count" className="cursor-pointer text-body font-normal">
                {t('smartList:showCount')}
              </Label>
              <Switch
                id="smart-list-show-count"
                checked={showCount}
                onCheckedChange={setShowCount}
              />
            </div>
          </div>

          {/* Expandable live sample preview */}
          {previewOpen && (
            <div
              data-smart-list-preview-panel=""
              className="shrink-0 max-h-40 overflow-y-auto border-t border-border/60 bg-muted/25 px-6 py-2.5"
            >
              {preview.sampleTasks.length === 0 ? (
                <p className="py-1 text-meta text-muted-foreground">
                  {t('smartList:previewEmpty')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {preview.sampleTasks.map((task) => {
                    const dateMeta = task.dueDate
                      ? calendarDateKey(task.dueDate, legacyTz)
                      : task.scheduledDate
                        ? calendarDateKey(task.scheduledDate, legacyTz)
                        : null;
                    return (
                      <li
                        key={task.id}
                        className="flex items-center gap-2 py-0.5 text-meta text-foreground"
                      >
                        <span
                          aria-hidden
                          className="h-3 w-3 shrink-0 rounded-[3px] border border-muted-foreground/45"
                        />
                        <span className="min-w-0 flex-1 truncate">{task.title}</span>
                        {dateMeta && (
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {dateMeta}
                          </span>
                        )}
                      </li>
                    );
                  })}
                  {remainingPreviewCount > 0 && (
                    <li className="pl-5 pt-0.5 text-meta text-muted-foreground">
                      {t('smartList:previewMore', { count: remainingPreviewCount })}
                    </li>
                  )}
                </ul>
              )}
            </div>
          )}

          <DialogFooter className="shrink-0 flex-row items-center justify-between gap-2 border-t border-border/70 px-6 py-4 max-md:pb-[calc(1rem+var(--safe-area-bottom))]">
            <button
              type="button"
              data-smart-list-preview-count=""
              aria-expanded={previewOpen}
              onClick={() => setPreviewOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-meta tabular-nums text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight
                className={cn(
                  'h-3.5 w-3.5 shrink-0 transition-transform duration-fast',
                  previewOpen && 'rotate-90',
                )}
                aria-hidden
              />
              <span>{t('smartList:previewCount', { count: preview.count })}</span>
            </button>
            <div className="flex items-center gap-2">
              <Button type="button" variant="ghost" onClick={closeEditor}>
                {t('common:cancel')}
              </Button>
              <Button type="submit" disabled={!canSave}>
                {t('common:save')}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
