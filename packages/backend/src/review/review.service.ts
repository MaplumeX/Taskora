import { Injectable } from '@nestjs/common';
import { buildReviewQueue, countProjectTasks } from '@taskora/engine';
import {
  calendarDateKey,
  isLaterProject,
  type ReviewQueueEntryDto,
  type ReviewQueueResponseDto,
} from '@taskora/shared';
import { PrismaService } from '../prisma/prisma.service';
import { countedTasksOf } from '../common/domain-storage';
import { parseReviewInterval } from '../common/review-dto';
import { userReviewSettings } from '../users/account-time-zone';

@Injectable()
export class ReviewService {
  constructor(private readonly prisma: PrismaService) {}

  async getQueue(userId: string): Promise<ReviewQueueResponseDto> {
    const [{ zones, review }, projects, areas] = await Promise.all([
      userReviewSettings(this.prisma, userId),
      this.prisma.project.findMany({
        where: { userId, trashedAt: null },
      }),
      this.prisma.area.findMany({
        where: { userId },
      }),
    ]);

    const queue = buildReviewQueue(projects, areas, review.today, zones);
    const projectMap = new Map(projects.map((p) => [p.id, p]));
    const areaMap = new Map(areas.map((a) => [a.id, a]));

    const dueProjectIds = queue.items
      .filter((item) => item.kind === 'project')
      .map((item) => item.id);
    const counts = dueProjectIds.length
      ? countProjectTasks(dueProjectIds, await countedTasksOf(this.prisma, userId, dueProjectIds))
      : new Map<string, { total: number; completed: number }>();

    const items: ReviewQueueEntryDto[] = [];
    for (const item of queue.items) {
      if (item.kind === 'project') {
        const project = projectMap.get(item.id);
        if (!project) continue;
        const count = counts.get(project.id) ?? { total: 0, completed: 0 };
        items.push({
          kind: 'project',
          id: project.id,
          title: project.title,
          notes: project.notes,
          areaId: project.areaId,
          nextReviewDate: project.nextReviewDate
            ? calendarDateKey(project.nextReviewDate, zones.timeZone)
            : null,
          lastReviewedOn: project.lastReviewedOn
            ? calendarDateKey(project.lastReviewedOn, zones.timeZone)
            : null,
          reviewInterval: parseReviewInterval(project.reviewInterval),
          isLater: isLaterProject(
            {
              status: project.status,
              trashedAt: project.trashedAt,
              start: project.start,
              scheduledDate: project.scheduledDate,
            },
            zones.timeZone,
          ),
          taskTotalCount: count.total,
          taskCompletedCount: count.completed,
        });
      } else {
        const area = areaMap.get(item.id);
        if (!area) continue;
        items.push({
          kind: 'area',
          id: area.id,
          title: area.title,
          notes: area.notes,
          areaId: null,
          nextReviewDate: area.nextReviewDate
            ? calendarDateKey(area.nextReviewDate, zones.timeZone)
            : null,
          lastReviewedOn: area.lastReviewedOn
            ? calendarDateKey(area.lastReviewedOn, zones.timeZone)
            : null,
          reviewInterval: parseReviewInterval(area.reviewInterval),
        });
      }
    }

    return {
      today: review.today,
      items,
      upcoming: queue.upcoming,
    };
  }
}
