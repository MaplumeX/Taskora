import { randomUUID } from 'node:crypto';

import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { planReorder, positionBetween } from '@taskora/engine';
import {
  DEFAULT_SMART_LIST_COLOR,
  DEFAULT_SMART_LIST_ICON,
  TaskStatus,
  accountTimeZone,
  createSmartListEvalIndex,
  defaultSmartListRules,
  evaluateSmartList,
  instantDateKey,
  isSmartListColor,
  isSmartListIcon,
  legacyDateTimeZone,
  normalizeSmartListRules,
  resolveFeatureEnabled,
  type SmartListColor,
  type SmartListIcon,
  type SmartListResponseDto,
  type SmartListRuleGroup,
  type UserPreferences,
} from '@taskora/shared';

import { edgePositions } from '../common/domain-storage';
import { sortByPosition } from '../common/position-order';
import { PrismaService } from '../prisma/prisma.service';
import { SyncHubService } from '../sync/sync-hub.service';
import {
  TASK_DEPENDENCY_INCLUDE,
  mapTaskDependencies,
  settledToCompletedAt,
  withRepeatRuleDto,
} from '../tasks/task-dto.mapper';
import type { CreateSmartListDto, UpdateSmartListDto } from './dto/smart-lists.dto';

interface SmartListRow {
  id: string;
  title: string;
  icon: string;
  color: string;
  rules: string;
  showCount: boolean;
  position: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function parseRules(raw: string): SmartListRuleGroup {
  try {
    return normalizeSmartListRules(JSON.parse(raw)) ?? defaultSmartListRules();
  } catch {
    return defaultSmartListRules();
  }
}

export function mapSmartListDto(row: SmartListRow): SmartListResponseDto {
  return {
    id: row.id,
    title: row.title,
    icon: (isSmartListIcon(row.icon) ? row.icon : DEFAULT_SMART_LIST_ICON) as SmartListIcon,
    color: (isSmartListColor(row.color) ? row.color : DEFAULT_SMART_LIST_COLOR) as SmartListColor,
    rules: parseRules(row.rules),
    showCount: Boolean(row.showCount),
    position: row.position,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * Smart List 的 REST 路径（web fallback / Assistant / MCP / CLI）：
 * 所有写入经 SyncHubService.writeAsHub，查询复用 @taskora/shared 纯函数求值器。
 * See ADR 2026-12-16-smart-lists.
 */
@Injectable()
export class SmartListsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hub: SyncHubService,
  ) {}

  private validateRules(raw: unknown): SmartListRuleGroup {
    const normalized = normalizeSmartListRules(raw);
    if (!normalized) {
      throw new BadRequestException('Invalid smart list rules');
    }
    return normalized;
  }

  async findAll(userId: string): Promise<SmartListResponseDto[]> {
    const rows = await this.prisma.smartList.findMany({ where: { userId } });
    return sortByPosition(rows).map(mapSmartListDto);
  }

  async findOne(userId: string, id: string): Promise<SmartListResponseDto> {
    const row = await this.prisma.smartList.findFirst({ where: { id, userId } });
    if (!row) throw new NotFoundException('Smart list not found');
    return mapSmartListDto(row);
  }

  async create(userId: string, dto: CreateSmartListDto): Promise<SmartListResponseDto> {
    const title = dto.title.trim();
    if (!title) throw new BadRequestException('Title is required');
    const rules = dto.rules !== undefined ? this.validateRules(dto.rules) : defaultSmartListRules();
    const id = randomUUID();
    const row = await this.hub.writeAsHub(userId, async (batch) => {
      const { last } = await edgePositions(batch.tx, 'SmartList', userId);
      await batch.write('smart-list', id, {
        title,
        icon: dto.icon ?? DEFAULT_SMART_LIST_ICON,
        color: dto.color ?? DEFAULT_SMART_LIST_COLOR,
        rules,
        showCount: dto.showCount ?? true,
        position: positionBetween(last, null),
      });
      return batch.tx.smartList.findUniqueOrThrow({ where: { id } });
    });
    return mapSmartListDto(row);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateSmartListDto,
  ): Promise<SmartListResponseDto> {
    await this.findOne(userId, id);
    const fields: Record<string, unknown> = {};
    if (dto.title !== undefined) {
      const title = dto.title.trim();
      if (!title) throw new BadRequestException('Title is required');
      fields.title = title;
    }
    if (dto.icon !== undefined) fields.icon = dto.icon;
    if (dto.color !== undefined) fields.color = dto.color;
    if (dto.rules !== undefined) fields.rules = this.validateRules(dto.rules);
    if (dto.showCount !== undefined) fields.showCount = dto.showCount;

    const row = await this.hub.writeAsHub(userId, async (batch) => {
      if (Object.keys(fields).length > 0) {
        await batch.write('smart-list', id, fields);
      }
      return batch.tx.smartList.findUniqueOrThrow({ where: { id } });
    });
    return mapSmartListDto(row);
  }

  async reorder(userId: string, orderedIds: string[]): Promise<void> {
    const owned = await this.prisma.smartList.findMany({
      where: { id: { in: orderedIds }, userId },
      select: { id: true, position: true },
    });
    if (owned.length !== new Set(orderedIds).size || owned.length !== orderedIds.length) {
      throw new NotFoundException('Smart list not found');
    }
    await this.hub.writeAsHub(userId, async (batch) => {
      for (const { id, patch } of planReorder(owned, orderedIds)) {
        await batch.write('smart-list', id, patch);
      }
    });
  }

  async remove(userId: string, id: string): Promise<SmartListResponseDto> {
    const existing = await this.findOne(userId, id);
    await this.hub.writeAsHub(userId, (batch) => batch.delete('smart-list', [id]));
    return existing;
  }

  async findTasks(userId: string, id: string, now = new Date()) {
    const smartList = await this.findOne(userId, id);
    const [user, tasks, projects, areas, tags] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { preferences: true } }),
      this.prisma.task.findMany({
        where: { userId, status: TaskStatus.ACTIVE, trashedAt: null },
        include: {
          tags: { include: { tag: true } },
          subtasks: { select: { status: true } },
          attachments: { select: { id: true } },
          ...TASK_DEPENDENCY_INCLUDE,
        },
      }),
      this.prisma.project.findMany({
        where: { userId },
        include: { tags: { select: { tagId: true } } },
      }),
      this.prisma.area.findMany({
        where: { userId },
        include: { tags: { select: { tagId: true } } },
      }),
      this.prisma.tag.findMany({
        where: { userId },
        select: { id: true, parentId: true },
      }),
    ]);

    const prefs = (user?.preferences ?? null) as UserPreferences | null;
    const tz = accountTimeZone(prefs);
    const legacyTz = legacyDateTimeZone(prefs);
    const todayKey = instantDateKey(now, tz);
    const taskDependenciesEnabled = resolveFeatureEnabled(prefs?.features, 'taskDependencies');

    const hydratedTasks = tasks.map((row) => {
      const deps = mapTaskDependencies(row);
      const base = settledToCompletedAt(
        withRepeatRuleDto({
          ...row,
          tags: row.tags.map((tt) => tt.tag),
          ...deps,
        }),
      );
      return {
        dto: base,
        evalInput: {
          id: row.id,
          title: row.title,
          notes: row.notes,
          start: row.start,
          status: row.status,
          trashedAt: row.trashedAt,
          scheduledDate: row.scheduledDate,
          dueDate: row.dueDate,
          reminderTime: row.reminderTime,
          repeatRule: base.repeatRule,
          projectId: row.projectId,
          areaId: row.areaId,
          position: row.position,
          createdAt: row.createdAt,
          tagIds: row.tags.map((tt) => tt.tagId),
          blockedByIds: deps.blockedByIds,
          blockedBy: deps.blockedBy,
          hasIncompleteSubtasks: row.subtasks.some((s) => s.status === TaskStatus.ACTIVE),
          hasAttachments: row.attachments.length > 0,
        },
      };
    });

    const evalIndex = createSmartListEvalIndex({
      todayKey,
      legacyTimeZone: legacyTz,
      taskDependenciesEnabled,
      tasks: hydratedTasks.map((entry) => entry.evalInput),
      projects: projects.map((p) => ({
        id: p.id,
        title: p.title,
        areaId: p.areaId,
        status: p.status,
        trashedAt: p.trashedAt,
        start: p.start,
        scheduledDate: p.scheduledDate,
        position: p.position,
        tagIds: p.tags.map((pt) => pt.tagId),
      })),
      areas: areas.map((a) => ({
        id: a.id,
        title: a.title,
        position: a.position,
        tagIds: a.tags.map((at) => at.tagId),
      })),
      tags,
    });

    const matched = evaluateSmartList(smartList.rules, evalIndex);
    const dtoById = new Map(hydratedTasks.map((entry) => [entry.evalInput.id, entry.dto]));
    return sortByPosition(matched).map((t) => dtoById.get(t.id)!);
  }
}
