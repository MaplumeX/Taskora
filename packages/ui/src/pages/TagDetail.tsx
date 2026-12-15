import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

import { isTaskBlocked, ProjectStatus } from '@taskora/shared';
import {
  useEffectiveTags,
  useFeatureEnabled,
  useIsLogged,
  useProjectsQuery,
  useTagsQuery,
  useTasksQuery,
  useUiInteractionStore,
} from '@taskora/api';

import { BlockedItemsToggle } from '@/components/common/BlockedItemsToggle';
import { GroupedFeedListView } from '@/components/feed/GroupedFeedListView';
import { projectFeedItem, taskFeedItem } from '@/components/feed/feedItems';
import { TagFilterBar, useTagFilter } from '@/components/tags/TagFilterBar';
import { tagAncestors, tagForest } from '@/components/tags/tagTree';

/**
 * Tag 详情（tags-things3 issue 06）：按有效 Tag（ADR 2026-10-01-effective-tags）列出带这个 Tag
 * 或其任一子孙 Tag（ADR 2026-10-06-nested-tags）的未了结 Project 与任务，按 Area / Project
 * 分组。页头带父路径；过滤栏只列本 Tag 的子 Tag，用来收窄。
 */
export default function TagDetail() {
  const { t } = useTranslation();
  const { tagId } = useParams<{ tagId: string }>();
  const { data: tags = [] } = useTagsQuery();
  const tag = tags.find((it) => it.id === tagId);
  const forest = useMemo(() => tagForest(tags), [tags]);
  const ancestors = tagId ? tagAncestors(forest, tagId) : [];

  const { data: tasks = [], isLoading, isError } = useTasksQuery({ tagId });
  const { data: projects = [] } = useProjectsQuery();
  const effectiveTags = useEffectiveTags();
  const isLogged = useIsLogged();

  const items = useMemo(() => {
    const subtree = tagId ? forest.tree.descendantsOf(tagId) : new Set<string>();
    const tagged = projects.filter(
      (project) =>
        // 已移入 Logbook 的已完成项目不显示（Logging Mode）
        (project.status !== ProjectStatus.COMPLETED || !isLogged(project)) &&
        project.trashedAt == null &&
        effectiveTags.ofProject(project).some((id) => subtree.has(id)),
    );
    return [...tagged.map(projectFeedItem), ...tasks.map(taskFeedItem)];
  }, [projects, tasks, tagId, forest, effectiveTags, isLogged]);
  const { visible, filtering, bar } = useTagFilter(items, effectiveTags.ofFeedItem, tagId ?? null);
  const depsEnabled = useFeatureEnabled('taskDependencies');
  const expandedId = useUiInteractionStore((s) => s.expandedId);
  const [hideBlocked, setHideBlocked] = useState(false);
  useEffect(() => setHideBlocked(false), [tagId]);

  const blockedCount = useMemo(
    () =>
      depsEnabled
        ? visible.filter((item) => item.type === 'task' && isTaskBlocked(item)).length
        : 0,
    [depsEnabled, visible],
  );
  const displayed = useMemo(() => {
    if (!depsEnabled || !hideBlocked || blockedCount === 0) return visible;
    return visible.filter(
      (item) => item.type !== 'task' || !isTaskBlocked(item) || item.id === expandedId,
    );
  }, [depsEnabled, hideBlocked, blockedCount, visible, expandedId]);

  return (
    <div className="flex flex-col gap-4">
      {ancestors.length > 0 && (
        <nav
          aria-label={t('tag:parentPath')}
          className="-mb-3 flex flex-wrap items-center gap-1 text-meta text-muted-foreground"
        >
          {ancestors.map((ancestor) => (
            <span key={ancestor.id} className="flex items-center gap-1">
              <Link to={`/tags/${ancestor.id}`} className="hover:text-foreground hover:underline">
                {ancestor.title}
              </Link>
              <span aria-hidden>›</span>
            </span>
          ))}
        </nav>
      )}
      <div className="flex items-center gap-2.5">
        {tag && (
          <span
            aria-hidden
            className="h-4 w-4 shrink-0 rounded-full"
            style={{ backgroundColor: tag.color }}
          />
        )}
        <h1 className="truncate text-title-1">{tag?.title ?? t('tag:defaultTitle')}</h1>
      </div>

      {!isLoading && !isError && <TagFilterBar {...bar} />}

      {isLoading ? null : isError ? (
        <p className="py-8 text-center text-sm text-destructive">{t('common:loadFailed')}</p>
      ) : (
        <>
          <GroupedFeedListView
            items={displayed}
            emptyHint={filtering ? t('tag:filterEmpty') : t('tag:noTasks')}
          />
          {depsEnabled && (
            <BlockedItemsToggle
              count={blockedCount}
              hidden={hideBlocked}
              onToggle={() => setHideBlocked((prev) => !prev)}
            />
          )}
        </>
      )}
    </div>
  );
}
