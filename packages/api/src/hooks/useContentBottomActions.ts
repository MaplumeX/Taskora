import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import type { CreateTaskDto } from '@taskora/shared';

import { useProjectsQuery } from '@/hooks/useProjects';
import { useCreateListActions } from '@/hooks/useCreateListActions';
import { useCreateTask } from '@/hooks/useTasks';
import { useCreateProjectHeading } from '@/hooks/useProjectHeadings';
import { useUiInteractionStore } from '@/stores/uiInteraction.store';
import { useSelectionStore } from '@/stores/selection.store';
import { useAreasQuery } from '@/hooks/useAreas';

/** Views where the "add task" action must not appear. */
/** 不显示「添加任务」的视图（agent 有自己的聊天输入框，底部动作不适用） */
const HIDE_ADD_TASK_VIEWS = ['calendar', 'logbook', 'trash', 'agent'];

/** Route context supplied by the host navigation shell. */
export interface BottomActionsRouteContext {
  /** Current logical view id (e.g. 'today', 'projects', 'areas'). */
  view: string;
  /** Current route param (`:id` of the area/project detail page, if any). */
  routeId?: string;
  /** Partial CreateTaskDto for the current page (bucket/project/area/tags). */
  createTaskContext: Omit<Partial<CreateTaskDto>, 'title'>;
  /** Navigate to a freshly created project's detail view. */
  navigateToProject?: (projectId: string) => void;
  /** Navigate to a freshly created area's detail view. */
  navigateToArea?: (areaId: string) => void;
  /** Navigate to the inbox (home 视图新建的任务落在收件箱). */
  navigateToInbox?: () => void;
}

/**
 * 底部操作栏（桌面 ContentBottomBar / 手机 MobileFab）共享的添加动作逻辑：
 * 按当前视图决定各按钮显隐，并封装空标题创建任务/项目/标题 + 自动编辑。
 * 路由上下文由宿主（web router / desktop shell）通过参数注入，
 * toast 错误提示留在本 hook 内（与原 ContentBottomBar 行为一致）。
 */
export function useContentBottomActions(route: BottomActionsRouteContext) {
  const { t } = useTranslation();
  const createTask = useCreateTask();
  const createHeading = useCreateProjectHeading();
  const ctx = route.createTaskContext;
  const setExpandedId = useUiInteractionStore((s) => s.setExpandedId);
  const setPendingAutoEditId = useUiInteractionStore((s) => s.setPendingAutoEditId);
  const { handleNewProject, handleNewArea, newProjectPending, newAreaPending } =
    useCreateListActions({
      navigateToProject: route.navigateToProject,
      navigateToArea: route.navigateToArea,
    });
  const { data: areas } = useAreasQuery();
  const { data: projects } = useProjectsQuery();

  const view = route.view;
  const routeId = route.routeId;
  const showAddTask = !HIDE_ADD_TASK_VIEWS.includes(view);

  // 首页（手机端列表总览，对应 Things 的主屏）可新建任务（落收件箱）、
  // 不归属区域的项目与区域；area 详情页仅在当前 area 存在时才显示添加项目
  const isHome = view === 'home';
  const isAreaDetail = view === 'areas' && !!routeId;
  const areaExists = areas?.some((a) => a.id === routeId) ?? false;
  const showAddProject = isHome || (isAreaDetail && areaExists);
  const showAddArea = isHome;
  const isProjectDetail = view === 'projects' && !!routeId;
  const projectExists = projects?.some((project) => project.id === routeId) ?? false;
  const showAddHeading = (isProjectDetail && projectExists) || (isAreaDetail && areaExists);

  const handleAddTask = useCallback(() => {
    const id = crypto.randomUUID();
    const payload: CreateTaskDto = { id, title: '', ...ctx };
    // Pre-generate UUID and expand immediately on the same frame instead of waiting for onSuccess.
    // See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
    setExpandedId(id);
    useSelectionStore.getState().setSelection([id]);
    if (isHome) route.navigateToInbox?.();
    createTask.mutate(payload, {
      onSuccess: (created) => {
        if (created.id !== id) {
          setExpandedId(created.id);
          useSelectionStore.getState().setSelection([created.id]);
        }
      },
      onError: () => toast.error(t('common:createFailed')),
    });
  }, [ctx, createTask, setExpandedId, isHome, route, t]);

  const handleAddProject = useCallback(() => {
    if (isHome) handleNewProject();
    else if (isAreaDetail && routeId) handleNewProject(routeId);
  }, [isHome, isAreaDetail, routeId, handleNewProject]);

  const handleAddHeading = useCallback(() => {
    if (!routeId) return;
    const payload = isAreaDetail
      ? { areaId: routeId, title: '' }
      : { projectId: routeId, title: '' };
    createHeading.mutate(payload, {
      onSuccess: (heading) => {
        setPendingAutoEditId(heading.id);
        // 与新建任务一致：Selection 移到新 heading 行，释放旧行焦点。
        useSelectionStore.getState().setSelection([heading.id]);
      },
      onError: () => toast.error(t('heading:createFailed')),
    });
  }, [routeId, isAreaDetail, createHeading, setPendingAutoEditId, t]);

  return {
    showAddTask,
    showAddProject,
    showAddHeading,
    showAddArea,
    handleAddTask,
    handleAddProject,
    handleAddHeading,
    handleAddArea: handleNewArea,
    addTaskPending: createTask.isPending,
    addProjectPending: newProjectPending,
    addAreaPending: newAreaPending,
    addHeadingPending: createHeading.isPending,
  };
}
