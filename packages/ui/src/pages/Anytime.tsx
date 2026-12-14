import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isTaskBlocked } from '@taskora/shared';

import {
  useEffectiveTags,
  useFeatureEnabled,
  useFeedQuery,
  useUiInteractionStore,
} from '@taskora/api';
import { BlockedItemsToggle } from '@/components/common/BlockedItemsToggle';
import { TimeViewFeedList } from '@/components/feed/TimeViewFeedList';
import { PageHeading } from '@/components/layout/PageHeading';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';

export default function Anytime() {
  const { t } = useTranslation();
  const { data: items = [], isLoading, isError } = useFeedQuery('anytime');
  const effectiveTags = useEffectiveTags();
  const { visible, filtering, bar } = useTagFilter(items, effectiveTags.ofFeedItem);

  const depsEnabled = useFeatureEnabled('taskDependencies');
  const showBlocked = useUiInteractionStore((s) => s.anytimeShowBlocked);
  const setShowBlocked = useUiInteractionStore((s) => s.setAnytimeShowBlocked);
  const expandedId = useUiInteractionStore((s) => s.expandedId);

  // 离开 Anytime 时恢复默认「聚焦可执行」（隐藏被阻塞项）。
  // See ADR 2026-12-14-task-dependencies.
  useEffect(() => () => useUiInteractionStore.getState().setAnytimeShowBlocked(false), []);

  const blockedCount = useMemo(
    () =>
      depsEnabled
        ? visible.filter((item) => item.type === 'task' && isTaskBlocked(item)).length
        : 0,
    [depsEnabled, visible],
  );

  const displayed = useMemo(() => {
    if (!depsEnabled || showBlocked || blockedCount === 0) return visible;
    return visible.filter(
      (item) => item.type !== 'task' || !isTaskBlocked(item) || item.id === expandedId,
    );
  }, [depsEnabled, showBlocked, blockedCount, visible, expandedId]);

  return (
    <div className="flex flex-col gap-4">
      <PageHeading nav="/anytime">{t('nav:anytime')}</PageHeading>
      {!isLoading && !isError && <TagFilterBar {...bar} />}
      {isLoading ? null : isError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : (
        <>
          <TimeViewFeedList
            items={displayed}
            emptyHint={filtering ? t('tag:filterEmpty') : t('task:anytimeEmpty')}
          />
          {depsEnabled && (
            <BlockedItemsToggle
              count={blockedCount}
              hidden={!showBlocked}
              onToggle={() => setShowBlocked(!showBlocked)}
            />
          )}
        </>
      )}
    </div>
  );
}
