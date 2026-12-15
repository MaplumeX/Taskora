import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderTree, Heading, Layers } from 'lucide-react';

import { useActiveHeadingsQuery, useAreasQuery } from '@taskora/api';
import type { ProjectResponseDto, UpdateProjectDto } from '@taskora/shared';

import { MovePickerList } from '@/components/common/MovePickerList';
import { needleOf, rankByName } from '../../lib/nameMatch';

interface Props {
  /** 整组移动时为 {}：各项目归属不一，不标记当前位置。 */
  current: Partial<Pick<ProjectResponseDto, 'areaId' | 'headingId'>>;
  onSelect: (data: UpdateProjectDto) => void;
}

interface ProjectMoveTarget {
  id: string;
  kind: 'none' | 'area' | 'heading';
  areaId: string | null;
  headingId: string | null;
  title: string;
  names: string[];
  nested: boolean;
}

/**
 * 项目移动选择器：列出「无区域」与各 Area，每个 Area 下缩进列出其活跃分组标题
 * （对齐任务 MovePicker 的区域 → 项目层级，See ADR 2026-12-15-area-heading-projects）。
 */
export function ProjectMovePicker({ current, onSelect }: Props) {
  const { t, i18n } = useTranslation();
  const { data: areas = [] } = useAreasQuery();
  const { data: activeHeadings = [] } = useActiveHeadingsQuery();
  const [query, setQuery] = useState('');
  const needle = needleOf(query);
  const targets = useMemo(() => {
    const noArea: ProjectMoveTarget = {
      id: 'no-area',
      kind: 'none',
      areaId: null,
      headingId: null,
      title: t('project:noArea'),
      names: [t('project:noArea'), i18n.getFixedT('en')('project:noArea')],
      nested: false,
    };
    const headingsByArea = new Map<string, typeof activeHeadings>();
    for (const heading of activeHeadings) {
      if (heading.projectId != null || !heading.areaId) continue;
      const list = headingsByArea.get(heading.areaId) ?? [];
      list.push(heading);
      headingsByArea.set(heading.areaId, list);
    }
    const all: ProjectMoveTarget[] = [noArea];
    for (const area of areas) {
      const areaTitle = area.title || t('area:newItemPlaceholder');
      all.push({
        id: `area:${area.id}`,
        kind: 'area',
        areaId: area.id,
        headingId: null,
        title: areaTitle,
        names: [areaTitle],
        nested: false,
      });
      for (const heading of headingsByArea.get(area.id) ?? []) {
        const headingTitle = heading.title || t('heading:placeholder');
        all.push({
          id: `heading:${heading.id}`,
          kind: 'heading',
          areaId: area.id,
          headingId: heading.id,
          title: headingTitle,
          names: [headingTitle],
          nested: !needle,
        });
      }
    }
    return rankByName(all, (target) => target.names, needle);
  }, [areas, activeHeadings, needle, t, i18n]);

  const currentId = useMemo(() => {
    if (current.areaId === undefined) return null;
    if (!current.areaId) return 'no-area';
    if (current.headingId && targets.some((target) => target.id === `heading:${current.headingId}`)) {
      return `heading:${current.headingId}`;
    }
    return `area:${current.areaId}`;
  }, [current.areaId, current.headingId, targets]);

  return (
    <MovePickerList
      targets={targets}
      currentId={currentId}
      query={query}
      onQueryChange={setQuery}
      onSelect={(target) => {
        if (target.kind === 'heading') {
          onSelect({ areaId: target.areaId, headingId: target.headingId });
          return;
        }
        onSelect(
          current.headingId ? { areaId: target.areaId, headingId: null } : { areaId: target.areaId },
        );
      }}
      searchPlaceholder={t('project:moveSearchPlaceholder')}
      emptyMessage={t('project:moveNoResults')}
      isNested={(target) => target.nested}
      renderTarget={(target) => {
        if (target.kind === 'heading') {
          return (
            <>
              <Heading className="h-3.5 w-3.5 shrink-0 text-primary" />
              <span className="truncate font-medium">{target.title}</span>
            </>
          );
        }
        const Icon = target.areaId === null ? FolderTree : Layers;
        return (
          <>
            <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="truncate font-semibold">{target.title}</span>
          </>
        );
      }}
    />
  );
}
