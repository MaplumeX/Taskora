import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAreasQuery, useLaterProjectKind, useProjectsQuery } from '@taskora/api';

import { MovePickerList } from '@/components/common/MovePickerList';
import { MoveTargetRow, useHiddenLaterTargets } from '@/components/task/fields/MovePicker';
import { buildMoveTargets, type MoveTarget } from '@/components/task/fields/moveTargets';

type HeadingMoveTarget = Exclude<MoveTarget, { kind: 'inbox' }>;

interface Props {
  /** 分组当前所在项目或区域（打勾，选中不写入）。 */
  currentProjectId?: string | null;
  currentAreaId?: string | null;
  /** 分组下包含未进 Trash 的项目时仅允许移往其他区域（项目不可嵌套）。 */
  areaOnly?: boolean;
  onSelect: (target: { projectId?: string; areaId?: string }) => void;
}

/**
 * 分组标题的「移动」选择器：分组可移入任意未了结项目或区域（含项目时仅可选区域），
 * 候选与任务的移动选择器同源（与侧边栏同序），去掉 Inbox。
 */
export function HeadingMovePicker({
  currentProjectId,
  currentAreaId,
  areaOnly = false,
  onSelect,
}: Props) {
  const { t } = useTranslation();
  const { data: projects = [] } = useProjectsQuery();
  const { data: areas = [] } = useAreasQuery();
  const kindOf = useLaterProjectKind();
  const [query, setQuery] = useState('');

  const targets = useMemo(() => {
    return buildMoveTargets({
      query,
      projects: areaOnly ? [] : projects,
      areas,
      inboxNames: [],
      isLater: (project) => kindOf(project) !== null,
    }).filter((target): target is HeadingMoveTarget =>
      areaOnly ? target.kind === 'area' : target.kind !== 'inbox',
    );
  }, [query, projects, areas, kindOf, areaOnly]);
  const currentId = currentProjectId
    ? `project:${currentProjectId}`
    : currentAreaId
      ? `area:${currentAreaId}`
      : null;
  const later = useHiddenLaterTargets(targets, currentId);

  return (
    <MovePickerList
      targets={later.targets}
      currentId={currentId}
      query={query}
      onQueryChange={setQuery}
      onSelect={(target) =>
        onSelect(
          target.kind === 'project'
            ? { projectId: target.project.id }
            : { areaId: target.area.id },
        )
      }
      searchPlaceholder={
        areaOnly ? t('heading:moveAreaOnlySearchPlaceholder') : t('heading:moveSearchPlaceholder')
      }
      emptyMessage={areaOnly ? t('heading:moveAreaOnlyNoResults') : t('heading:moveNoResults')}
      renderTarget={(target) => <MoveTargetRow target={target} />}
      isNested={(target) => target.kind === 'project' && target.nested}
      footer={later.footer}
      onInputKeyDown={later.onInputKeyDown}
    />
  );
}
