import { useEffect, useMemo, useState } from 'react';
import { Archive } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { HeadingStatus, TaskStatus } from '@taskora/shared';
import {
  useIsLogged,
  useProjectHeadingsQuery,
  useTasksQuery,
  useUiInteractionStore,
} from '@taskora/api';

import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ProjectSettledTasks } from './ProjectSettledTasks';

interface Props {
  projectId: string;
  defaultOpen?: boolean;
}

/**
 * 看板态的已了结任务与已归档分组入口：以轻按钮放于工具条，点击后在浮层内
 * 复用 ProjectSettledTasks，避免把看板横向滚动条顶出视口。
 * See ADR 2026-12-14-project-board-surface-contract.
 */
export function ProjectSettledDrawer({ projectId, defaultOpen = false }: Props) {
  const { t } = useTranslation('project');
  const [open, setOpen] = useState(defaultOpen);
  const isLogged = useIsLogged();
  const revealId = useUiInteractionStore((s) => s.revealId);
  const { data: mixedTasks = [] } = useTasksQuery({ projectId, completed: true });
  const { data: allHeadings = [] } = useProjectHeadingsQuery(projectId, {
    includeArchived: true,
  });

  const settledTasks = useMemo(
    () =>
      mixedTasks.filter(
        (task) =>
          (task.status === TaskStatus.COMPLETED || task.status === TaskStatus.CANCELLED) &&
          task.trashedAt === null &&
          isLogged(task),
      ),
    [mixedTasks, isLogged],
  );
  const archivedHeadingsCount = useMemo(
    () => allHeadings.filter((h) => h.status === HeadingStatus.COMPLETED).length,
    [allHeadings],
  );

  // Quick Find / Reveal 定位到本项目内的已了结任务时自动打开抽屉
  useEffect(() => {
    if (!revealId || open) return;
    if (settledTasks.some((task) => task.id === revealId)) {
      setOpen(true);
    }
  }, [revealId, open, settledTasks]);

  const totalCount = settledTasks.length + archivedHeadingsCount;
  if (totalCount === 0) return null;

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 gap-1.5 px-2 text-meta text-muted-foreground hover:text-foreground"
        onClick={() => setOpen(true)}
      >
        <Archive className="h-3.5 w-3.5" />
        <span>
          {t('settled')} ({settledTasks.length})
        </span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[80vh] max-w-2xl flex-col gap-3 overflow-hidden">
          <DialogHeader>
            <DialogTitle>{t('boardSettledTasks')}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <ProjectSettledTasks projectId={projectId} defaultExpanded />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
