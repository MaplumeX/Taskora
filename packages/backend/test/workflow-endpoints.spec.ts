import { describe, expect, it, vi } from 'vitest';
import { planTaskCreate, projectMatchesView, taskMatchesView } from '@taskora/engine';
import { ProjectStatus, Start, TaskStatus } from '@taskora/shared';

import { FeedService } from '../src/feed/feed.service';
import { ProjectsService } from '../src/projects/projects.service';
import { ReviewService } from '../src/review/review.service';

describe('Step 2 workflow endpoints and domain rules', () => {
  const ctx = {
    now: new Date('2026-12-15T10:00:00Z'),
    timeZone: 'UTC',
    legacyDateTimeZone: 'UTC',
    loggingMode: 'immediate' as const,
    loggedThrough: null,
  };

  it('tomorrow view matches only items scheduled for tomorrow, excluding due-tomorrow only', () => {
    const base = {
      status: TaskStatus.ACTIVE,
      start: Start.ANYTIME,
      scheduledDate: null as string | null,
      dueDate: null as string | null,
      trashedAt: null,
    };

    expect(taskMatchesView({ ...base, scheduledDate: '2026-12-16' }, 'tomorrow', ctx)).toBe(true);
    expect(taskMatchesView({ ...base, scheduledDate: '2026-12-15' }, 'tomorrow', ctx)).toBe(false);
    expect(taskMatchesView({ ...base, dueDate: '2026-12-16' }, 'tomorrow', ctx)).toBe(false);
    expect(
      taskMatchesView(
        { ...base, start: Start.SOMEDAY, scheduledDate: '2026-12-16' },
        'tomorrow',
        ctx,
      ),
    ).toBe(false);

    expect(
      projectMatchesView(
        {
          status: ProjectStatus.ACTIVE,
          start: Start.ANYTIME,
          scheduledDate: '2026-12-16',
          dueDate: null,
          trashedAt: null,
        },
        'tomorrow',
        ctx,
      ),
    ).toBe(true);
  });

  it('planTaskCreate keeps reminderTime and repeatRule only when scheduledDate is present', () => {
    const zones = { timeZone: 'UTC', legacyDateTimeZone: 'UTC' };
    const withDate = planTaskCreate(
      {
        title: 'Standup',
        scheduledDate: '2026-12-16',
        reminderTime: '09:30',
        repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
      },
      zones,
    );
    expect(withDate.reminderTime).toBe('09:30');
    expect(withDate.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });

    const withoutDate = planTaskCreate(
      {
        title: 'Unscheduled',
        reminderTime: '09:30',
        repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
      },
      zones,
    );
    expect(withoutDate.reminderTime).toBeNull();
    expect(withoutDate.repeatRule).toBeNull();
  });

  it('FeedService.logCompleted advances loggedThrough in user preferences', async () => {
    const update = vi.fn(async () => ({}));
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({ preferences: { loggingMode: 'manual' } })),
        update,
      },
    };
    const service = new FeedService(prisma as never, {} as never);

    const res = await service.logCompleted('user-1');
    expect(typeof res.loggedThrough).toBe('string');
    expect(Number.isNaN(Date.parse(res.loggedThrough))).toBe(false);
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { preferences: { loggingMode: 'manual', loggedThrough: res.loggedThrough } },
    });
  });

  it('ProjectsService.findAll filters logged projects by completedAt desc', async () => {
    const now = new Date('2026-12-15T10:00:00Z');
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({ preferences: { timeZone: 'UTC', loggingMode: 'immediate' } })),
      },
      project: {
        findMany: vi.fn(async () => [
          {
            id: 'p-old',
            title: 'Old',
            notes: null,
            areaId: null,
            headingId: null,
            status: ProjectStatus.COMPLETED,
            start: Start.ANYTIME,
            scheduledDate: null,
            dueDate: null,
            repeatRule: null,
            repeatSourceId: null,
            occurrenceDate: null,
            reviewInterval: null,
            nextReviewDate: null,
            lastReviewedOn: null,
            hideLaterItems: false,
            hideBlockedItems: false,
            viewMode: 'LIST',
            position: 'a0',
            feedPosition: null,
            completedAt: new Date('2026-12-10T10:00:00Z'),
            trashedAt: null,
            createdAt: now,
            updatedAt: now,
            tags: [],
          },
          {
            id: 'p-new',
            title: 'New',
            notes: null,
            areaId: null,
            headingId: null,
            status: ProjectStatus.COMPLETED,
            start: Start.ANYTIME,
            scheduledDate: null,
            dueDate: null,
            repeatRule: null,
            repeatSourceId: null,
            occurrenceDate: null,
            reviewInterval: null,
            nextReviewDate: null,
            lastReviewedOn: null,
            hideLaterItems: false,
            hideBlockedItems: false,
            viewMode: 'LIST',
            position: 'a1',
            feedPosition: null,
            completedAt: new Date('2026-12-14T10:00:00Z'),
            trashedAt: null,
            createdAt: now,
            updatedAt: now,
            tags: [],
          },
        ]),
      },
      task: {
        findMany: vi.fn(async () => []),
      },
    };
    const service = new ProjectsService(prisma as never, {} as never);
    const list = await service.findAll('user-1', 'logged');
    expect(list.map((p) => p.id)).toEqual(['p-new', 'p-old']);
  });

  it('ReviewService.getQueue builds due queue and upcoming summary', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({ preferences: { timeZone: 'UTC' } })),
      },
      project: {
        findMany: vi.fn(async () => [
          {
            id: 'p-due',
            title: 'Due Project',
            notes: null,
            areaId: null,
            status: ProjectStatus.ACTIVE,
            start: Start.ANYTIME,
            scheduledDate: null,
            trashedAt: null,
            position: 'a0',
            nextReviewDate: new Date('2020-01-01T00:00:00Z'),
            lastReviewedOn: null,
            reviewInterval: JSON.stringify({ unit: 'week', count: 1 }),
          },
          {
            id: 'p-future',
            title: 'Future Project',
            notes: null,
            areaId: null,
            status: ProjectStatus.ACTIVE,
            start: Start.ANYTIME,
            scheduledDate: null,
            trashedAt: null,
            position: 'a1',
            nextReviewDate: new Date('2099-01-05T00:00:00Z'),
            lastReviewedOn: null,
            reviewInterval: JSON.stringify({ unit: 'week', count: 1 }),
          },
        ]),
      },
      area: {
        findMany: vi.fn(async () => [
          {
            id: 'a-due',
            title: 'Work',
            notes: null,
            position: 'a0',
            nextReviewDate: new Date('2020-01-02T00:00:00Z'),
            lastReviewedOn: null,
            reviewInterval: JSON.stringify({ unit: 'month', count: 1 }),
          },
        ]),
      },
      task: {
        findMany: vi.fn(async () => []),
      },
    };
    const service = new ReviewService(prisma as never);
    const queue = await service.getQueue('user-1');

    expect(queue.items.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'project:p-due',
      'area:a-due',
    ]);
    expect(queue.upcoming).toEqual({ date: '2099-01-05', count: 1 });
  });
});
