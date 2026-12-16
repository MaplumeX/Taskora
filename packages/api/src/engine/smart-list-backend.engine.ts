import {
  positionBetween,
  repositionMinimal,
  type Engine,
  type ReplicaRow,
} from '@taskora/engine';
import {
  DEFAULT_SMART_LIST_COLOR,
  DEFAULT_SMART_LIST_ICON,
  ProjectStatus,
  Start,
  TaskStatus,
  createSmartListEvalIndex,
  defaultSmartListRules,
  evaluateSmartList,
  evaluateSmartLists,
  instantDateKey,
  normalizeSmartListRules,
  resolveFeatureEnabled,
  type CreateSmartListDto,
  type SmartListResponseDto,
  type SmartListRuleGroup,
  type TaskResponseDto,
  type UpdateSmartListDto,
} from '@taskora/shared';

import type { SmartListBackend } from '../api/smart-list-backend';
import { usePreferencesStore } from '../stores/preferences.store';
import { currentLegacyDateTimeZone, currentTimeZone } from '../utils/date';
import {
  blockedByIdsOf,
  buildDependencyIndex,
  smartListRowToDto,
  tagIndexFor,
  taskRowToDto,
} from './mappers';

export interface EngineSmartListBackendOptions {
  engine: Engine;
  now?: () => Date;
}

function lastPositionOf(rows: readonly ReplicaRow[]): string | null {
  let max: string | null = null;
  for (const row of rows) {
    const pos = row.fields.position;
    if (typeof pos === 'string' && (max === null || pos > max)) max = pos;
  }
  return max;
}

function extractStringArray(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * Engine local-first implementation of SmartListBackend:
 * all CRUD, ordering, single-list task queries, batch counts, and live draft previews
 * evaluate directly on the Local Replica using @taskora/shared.
 * See ADR 2026-12-16-smart-lists.
 */
export function createEngineSmartListBackend(
  options: EngineSmartListBackendOptions,
): SmartListBackend {
  const { engine } = options;
  const now = options.now ?? (() => new Date());

  async function buildEvalSnapshot() {
    const [taskRows, projectRows, areaRows, tagRows, subtaskRows, attachmentRows, tagIndex] =
      await Promise.all([
        engine.list('task'),
        engine.list('project'),
        engine.list('area'),
        engine.list('tag'),
        engine.list('subtask'),
        engine.list('attachment'),
        tagIndexFor(engine),
      ]);

    const depsIndex = buildDependencyIndex(taskRows);
    const incompleteSubtaskTaskIds = new Set<string>();
    for (const row of subtaskRows) {
      if (row.fields.status === TaskStatus.ACTIVE && typeof row.fields.taskId === 'string') {
        incompleteSubtaskTaskIds.add(row.fields.taskId);
      }
    }
    const attachmentTaskIds = new Set<string>();
    for (const row of attachmentRows) {
      if (typeof row.fields.taskId === 'string') {
        attachmentTaskIds.add(row.fields.taskId);
      }
    }

    const tz = currentTimeZone();
    const legacyTz = currentLegacyDateTimeZone();
    const todayKey = instantDateKey(now(), tz);
    const taskDependenciesEnabled = resolveFeatureEnabled(
      usePreferencesStore.getState().features,
      'taskDependencies',
    );

    const activeTaskRows = taskRows.filter(
      (row) => row.fields.status === TaskStatus.ACTIVE && row.fields.trashedAt == null,
    );

    const evalIndex = createSmartListEvalIndex({
      todayKey,
      legacyTimeZone: legacyTz,
      taskDependenciesEnabled,
      tasks: activeTaskRows.map((row) => ({
        id: row.id,
        title: (row.fields.title as string) ?? '',
        notes: (row.fields.notes as string | null) ?? null,
        start: (row.fields.start as Start) ?? Start.INBOX,
        status: (row.fields.status as TaskStatus) ?? TaskStatus.ACTIVE,
        trashedAt: (row.fields.trashedAt as string | null) ?? null,
        scheduledDate: (row.fields.scheduledDate as string | null) ?? null,
        dueDate: (row.fields.dueDate as string | null) ?? null,
        reminderTime: (row.fields.reminderTime as string | null) ?? null,
        repeatRule: row.fields.repeatRule ?? null,
        projectId: (row.fields.projectId as string | null) ?? null,
        areaId: (row.fields.areaId as string | null) ?? null,
        position: typeof row.fields.position === 'string' ? row.fields.position : null,
        createdAt: (row.fields.createdAt as string | null) ?? null,
        tagIds: extractStringArray(row.fields.tagIds),
        blockedByIds: blockedByIdsOf(row),
        hasIncompleteSubtasks: incompleteSubtaskTaskIds.has(row.id),
        hasAttachments: attachmentTaskIds.has(row.id),
      })),
      projects: projectRows.map((row) => ({
        id: row.id,
        title: (row.fields.title as string) ?? '',
        areaId: (row.fields.areaId as string | null) ?? null,
        status: (row.fields.status as ProjectStatus) ?? ProjectStatus.ACTIVE,
        trashedAt: (row.fields.trashedAt as string | null) ?? null,
        start: (row.fields.start as Start) ?? Start.ANYTIME,
        scheduledDate: (row.fields.scheduledDate as string | null) ?? null,
        position: typeof row.fields.position === 'string' ? row.fields.position : null,
        tagIds: extractStringArray(row.fields.tagIds),
      })),
      areas: areaRows.map((row) => ({
        id: row.id,
        title: (row.fields.title as string) ?? '',
        position: typeof row.fields.position === 'string' ? row.fields.position : null,
        tagIds: extractStringArray(row.fields.tagIds),
      })),
      tags: tagRows.map((row) => ({
        id: row.id,
        parentId: typeof row.fields.parentId === 'string' ? row.fields.parentId : null,
      })),
      incompleteSubtaskTaskIds,
      attachmentTaskIds,
    });

    const rowById = new Map(activeTaskRows.map((r) => [r.id, r]));
    return { evalIndex, rowById, tagIndex, depsIndex };
  }

  async function dtoById(id: string): Promise<SmartListResponseDto> {
    const row = await engine.get('smart-list', id);
    if (!row) throw new Error(`Smart list not found: ${id}`);
    return smartListRowToDto(row);
  }

  return {
    async getSmartLists(): Promise<SmartListResponseDto[]> {
      const rows = await engine.list('smart-list');
      return rows.map(smartListRowToDto);
    },

    async getSmartList(id: string): Promise<SmartListResponseDto> {
      return dtoById(id);
    },

    async getSmartListTasks(id: string): Promise<TaskResponseDto[]> {
      const smartList = await dtoById(id);
      const { evalIndex, rowById, tagIndex, depsIndex } = await buildEvalSnapshot();
      const matched = evaluateSmartList(smartList.rules, evalIndex);
      return matched.map((item) => taskRowToDto(rowById.get(item.id)!, tagIndex, depsIndex));
    },

    async getSmartListCounts(ids?: readonly string[]): Promise<Record<string, number>> {
      const rows = await engine.list('smart-list');
      const lists = rows
        .map(smartListRowToDto)
        .filter((l) => (ids ? ids.includes(l.id) : l.showCount));
      if (lists.length === 0) return {};
      const { evalIndex } = await buildEvalSnapshot();
      return evaluateSmartLists(lists, evalIndex);
    },

    async countSmartListDraft(rules: SmartListRuleGroup): Promise<number> {
      const normalized = normalizeSmartListRules(rules);
      if (!normalized) return 0;
      const { evalIndex } = await buildEvalSnapshot();
      return evaluateSmartList(normalized, evalIndex).length;
    },

    async previewSmartListDraft(rules: SmartListRuleGroup, limit = 5) {
      const normalized = normalizeSmartListRules(rules);
      if (!normalized) return { count: 0, sampleTasks: [] };
      const { evalIndex } = await buildEvalSnapshot();
      const matched = evaluateSmartList(normalized, evalIndex);
      return {
        count: matched.length,
        sampleTasks: matched.slice(0, limit).map((item) => ({
          id: item.id,
          title: item.title,
          dueDate: typeof item.dueDate === 'string' ? item.dueDate : null,
          scheduledDate: typeof item.scheduledDate === 'string' ? item.scheduledDate : null,
        })),
      };
    },

    async createSmartList(data: CreateSmartListDto): Promise<SmartListResponseDto> {
      const title = data.title.trim();
      if (!title) throw new Error('Smart list title is required');
      const rules =
        data.rules !== undefined ? normalizeSmartListRules(data.rules) : defaultSmartListRules();
      if (!rules) throw new Error('Invalid smart list rules');
      const existing = await engine.list('smart-list');
      const id = await engine.create('smart-list', {
        title,
        icon: data.icon ?? DEFAULT_SMART_LIST_ICON,
        color: data.color ?? DEFAULT_SMART_LIST_COLOR,
        rules,
        showCount: data.showCount ?? true,
        position: positionBetween(lastPositionOf(existing), null),
      });
      return dtoById(id);
    },

    async updateSmartList(id: string, data: UpdateSmartListDto): Promise<SmartListResponseDto> {
      const patch: Record<string, unknown> = {};
      if (data.title !== undefined) {
        const title = data.title.trim();
        if (!title) throw new Error('Smart list title is required');
        patch.title = title;
      }
      if (data.icon !== undefined) patch.icon = data.icon;
      if (data.color !== undefined) patch.color = data.color;
      if (data.rules !== undefined) {
        const rules = normalizeSmartListRules(data.rules);
        if (!rules) throw new Error('Invalid smart list rules');
        patch.rules = rules;
      }
      if (data.showCount !== undefined) patch.showCount = data.showCount;
      if (Object.keys(patch).length > 0) {
        await engine.update('smart-list', id, patch);
      }
      return dtoById(id);
    },

    async deleteSmartList(id: string): Promise<void> {
      await engine.delete('smart-list', [id]);
    },

    async reorderSmartLists(orderedIds: string[]): Promise<void> {
      const rows = await engine.list('smart-list');
      const byId = new Map(rows.map((row) => [row.id, row]));
      const changes = repositionMinimal(
        orderedIds.flatMap((id) => {
          const row = byId.get(id);
          if (!row) return [];
          const position = row.fields.position;
          return [{ id, position: typeof position === 'string' ? position : null }];
        }),
      );
      await engine.updateMany(
        'smart-list',
        changes.map(({ id, position }) => ({ id, patch: { position } })),
      );
    },
  };
}
