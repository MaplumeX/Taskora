import { Type } from 'typebox';
import { TaskStatus } from '@taskora/shared';
import type { SubtasksService } from '../../../subtasks/subtasks.service';
import { compact } from '../taskora-tool';
import { defineSharedTool, type AnySharedTool, type ToolCatalogDeps } from '../tool-definition';

export function buildSubtaskTools(deps: ToolCatalogDeps, userId: string): AnySharedTool[] {
  return [
    defineSharedTool({
      name: 'create_subtask',
      label: 'Create subtask',
      description: 'Add a subtask (checklist step) to an existing task.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      parameters: Type.Object({
        taskId: Type.String(),
        title: Type.String(),
      }),
      execute: async (params) => {
        const subtask = await deps.subtasks.create(userId, params.taskId, {
          title: params.title,
        });
        return compact({ id: subtask.id, title: subtask.title, taskId: subtask.taskId });
      },
    }),
    defineSharedTool({
      name: 'complete_subtask',
      label: 'Complete subtask',
      description:
        'Mark a subtask as completed, cancel it (gives up on it, reversible), or reopen it with completed=false / cancelled=false.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        id: Type.String(),
        completed: Type.Optional(
          Type.Boolean({ description: 'true completes the subtask, false reopens it' }),
        ),
        cancelled: Type.Optional(
          Type.Boolean({
            description:
              'true cancels the subtask (gives up on it, reversible), false uncancels it',
          }),
        ),
      }),
      execute: async (params) => {
        let subtask: Awaited<ReturnType<SubtasksService['complete']>>;
        if (params.cancelled !== undefined) {
          subtask = params.cancelled
            ? await deps.subtasks.cancel(userId, params.id)
            : await deps.subtasks.uncancel(userId, params.id);
        } else {
          subtask = await deps.subtasks.update(userId, params.id, {
            status: (params.completed ?? true) ? TaskStatus.COMPLETED : TaskStatus.ACTIVE,
          });
        }
        return compact({ id: subtask.id, title: subtask.title, status: subtask.status });
      },
    }),
    defineSharedTool({
      name: 'reorder_subtasks',
      label: 'Reorder subtasks',
      description:
        'Set the order of all subtasks of one task by passing the subtask ids in the desired order. Fetch ids first with get_task.',
      scope: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      parameters: Type.Object({
        taskId: Type.String(),
        orderedIds: Type.Array(Type.String(), { description: 'Subtask ids in the new order' }),
      }),
      execute: async (params) => {
        await deps.subtasks.reorder(userId, params.taskId, params.orderedIds);
        return { taskId: params.taskId, reordered: params.orderedIds.length };
      },
    }),
    defineSharedTool({
      name: 'delete_subtask',
      label: 'Delete subtask',
      description:
        'Permanently delete a subtask (hard delete, cannot be undone). Destructive: requires admin scope / user approval.',
      scope: 'admin',
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      approvalRequired: true,
      parameters: Type.Object({ id: Type.String() }),
      execute: async (params) => {
        await deps.subtasks.remove(userId, params.id);
        return { id: params.id, deleted: true };
      },
    }),
  ];
}
