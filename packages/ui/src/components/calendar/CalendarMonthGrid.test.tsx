import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ProjectStatus, Start, TaskStatus } from '@taskora/shared';
import type {
  ProjectResponseDto,
  TaskFeedItem,
  TaskResponseDto,
} from '@taskora/shared';
import {
  useUiInteractionStore,
  type CalendarDayBucket,
  type DayCalendarEvent,
  type RepeatPreview,
} from '@taskora/api';

import { AppDndProvider } from '../../lib/appDnd';
import { CalendarDaySheet } from './CalendarDaySheet';
import { CalendarMonthGrid } from './CalendarMonthGrid';

const createTaskMutateAsync = vi.fn();

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useTaskQuery: () => ({ data: null }),
  useProjectsQuery: () => ({ data: [] }),
  useAreasQuery: () => ({ data: [] }),
  useCreateTask: () => ({
    mutateAsync: createTaskMutateAsync,
    isPending: false,
  }),
}));

function task(id: string, scheduledDate: string, status = TaskStatus.ACTIVE): TaskResponseDto {
  return {
    id,
    title: id,
    notes: null,
    scheduledDate,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status,
    completedAt: null,
    trashedAt: null,
    projectId: null,
    headingId: null,
    areaId: null,
    tags: [],
    subtasks: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  };
}

function Harness({
  tasksByDate,
  previewsByDate = new Map(),
  eventsByDate = new Map(),
}: {
  tasksByDate: Map<string, TaskResponseDto[]>;
  previewsByDate?: Map<string, RepeatPreview[]>;
  eventsByDate?: Map<string, DayCalendarEvent[]>;
}) {
  const [open, setOpen] = useState<Date | null>(null);
  const key = open
    ? `${open.getFullYear()}-${String(open.getMonth() + 1).padStart(2, '0')}-${String(open.getDate()).padStart(2, '0')}`
    : '';
  return (
    <>
      <CalendarMonthGrid
        anchor={new Date(2026, 8, 15)}
        tasksByDate={tasksByDate}
        previewsByDate={previewsByDate}
        eventsByDate={eventsByDate}
        weekStartsOn={1}
        locale="en"
        onOpenDay={setOpen}
      />
      <CalendarDaySheet
        date={open}
        tasks={tasksByDate.get(key) ?? []}
        previews={previewsByDate.get(key) ?? []}
        events={eventsByDate.get(key) ?? []}
        onClose={() => setOpen(null)}
      />
    </>
  );
}

function renderGrid(
  tasksByDate: Map<string, TaskResponseDto[]>,
  previewsByDate?: Map<string, RepeatPreview[]>,
  eventsByDate?: Map<string, DayCalendarEvent[]>,
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Harness
        tasksByDate={tasksByDate}
        previewsByDate={previewsByDate}
        eventsByDate={eventsByDate}
      />
    </QueryClientProvider>,
  );
}

const cell = (date: string) =>
  document.querySelector<HTMLElement>(`[data-calendar-date="${date}"]`)!;

function allDayEvent(id: string, title: string, day: string): DayCalendarEvent {
  return {
    event: {
      id,
      subscriptionId: 's',
      color: 'green',
      title,
      location: 'Office',
      allDay: true,
      start: day,
      end: day,
    },
    dateKey: day,
    allDay: true,
    startTime: null,
    endTime: null,
    endsAt: 0,
  };
}

describe('CalendarMonthGrid', () => {
  it('renders calendar events as chips before tasks and lists them in the day sheet', async () => {
    const user = userEvent.setup();
    renderGrid(
      new Map([['2026-09-10', [task('Pay rent', '2026-09-10')]]]),
      undefined,
      new Map([['2026-09-10', [allDayEvent('e1', 'Offsite', '2026-09-10')]]]),
    );

    const day = cell('2026-09-10');
    const chips = day.querySelectorAll('[data-calendar-event-chip], [data-calendar-chip]');
    expect([...chips].map((chip) => chip.textContent)).toEqual(['Offsite', 'Pay rent']);
    expect(chips[0].querySelector('[data-calendar-event-bar]')).toHaveClass('bg-green-500');
    expect(chips[0]).not.toHaveClass('border-green-500');

    await user.click(day);
    const sheet = await screen.findByRole('dialog', { name: /September 10/ });
    const row = within(sheet).getByRole('listitem');
    expect(row).toHaveTextContent(/^Offsite$/);
    expect(within(sheet).getByText('Pay rent')).toBeInTheDocument();
  });

  it('shows task titles as chips inside the day cell', () => {
    renderGrid(new Map([['2026-09-10', [task('Pay rent', '2026-09-10')]]]));

    expect(within(cell('2026-09-10')).getByText('Pay rent')).toBeInTheDocument();
  });

  it('collapses tasks beyond the cell capacity into a +N chip', () => {
    // 测不到高度时默认容量 4：显示 3 条 + 「+3」
    const tasks = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => task(id, '2026-09-10'));
    renderGrid(new Map([['2026-09-10', tasks]]));

    const day = cell('2026-09-10');
    expect(day.querySelectorAll('[data-calendar-chip]')).toHaveLength(3);
    expect(within(day).getByText('+3')).toBeInTheDocument();
  });

  it('marks days outside the anchor month', () => {
    renderGrid(new Map());

    expect(cell('2026-08-31')).toHaveAttribute('data-out-of-month', 'true');
    expect(cell('2026-09-01')).not.toHaveAttribute('data-out-of-month');
  });

  it('opens the day sheet with every task of that day', async () => {
    const user = userEvent.setup();
    const tasks = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => task(id, '2026-09-10'));
    renderGrid(new Map([['2026-09-10', tasks]]));

    await user.click(cell('2026-09-10'));

    const sheet = await screen.findByRole('dialog', { name: /September 10/ });
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
      expect(within(sheet).getByText(id)).toBeInTheDocument();
    }

    await user.click(within(sheet).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders repeat previews as dashed chips after tasks, excluded from the task count', () => {
    const preview: RepeatPreview = {
      sourceTaskId: 'water',
      title: 'Water plants',
      dateKey: '2026-09-10',
      projectId: null,
      areaId: null,
    };
    renderGrid(
      new Map([['2026-09-10', [task('Pay rent', '2026-09-10')]]]),
      new Map([['2026-09-10', [preview]]]),
    );

    const day = cell('2026-09-10');
    const chip = day.querySelector('[data-calendar-preview-chip]');
    expect(chip).toHaveTextContent('Water plants');
    expect(day.querySelectorAll('[data-calendar-chip]')).toHaveLength(1);
    expect(day.getAttribute('aria-label')).toMatch(/1 task/);
  });

  it('lists previews in the day sheet as read-only rows (no empty hint)', async () => {
    const user = userEvent.setup();
    const preview: RepeatPreview = {
      sourceTaskId: 'water',
      title: 'Water plants',
      dateKey: '2026-09-12',
      projectId: null,
      areaId: null,
    };
    renderGrid(new Map(), new Map([['2026-09-12', [preview]]]));

    await user.click(cell('2026-09-12'));
    const sheet = await screen.findByRole('dialog', { name: /September 12/ });
    const row = sheet.querySelector('[data-repeat-preview-row="water"]');
    expect(row).toHaveTextContent('Water plants');
    expect(within(sheet).queryByRole('checkbox')).toBeNull();
  });

  it('renders project, deadline, and blocked chips in priority order and passes clicked task id', async () => {
    const user = userEvent.setup();
    const onOpenDay = vi.fn();
    const projectItem: ProjectResponseDto = {
      id: 'proj-1',
      title: 'Website Launch',
      notes: null,
      status: ProjectStatus.ACTIVE,
      completedAt: null,
      trashedAt: null,
      scheduledDate: '2026-09-10',
      start: Start.ANYTIME,
      dueDate: null,
      repeatRule: null,
      repeatSourceId: null,
      areaId: null,
      headingId: null,
      position: 'a0',
      hideLaterItems: false,
      hideBlockedItems: false,
      tags: [],
      taskTotalCount: 3,
      taskCompletedCount: 1,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
    };
    const blockedTask: TaskResponseDto = {
      ...task('Blocked work', '2026-09-10'),
      blockedBy: [
        {
          id: 'pred-1',
          title: 'Prep',
          status: TaskStatus.ACTIVE,
          trashedAt: null,
          projectId: null,
          areaId: null,
        },
      ],
    };
    const dueTask: TaskFeedItem = {
      ...task('Tax filing', null as unknown as string),
      scheduledDate: null,
      dueDate: '2026-09-10',
      tags: [],
      type: 'task',
    };
    const bucket: CalendarDayBucket = {
      scheduledProjects: [projectItem],
      scheduledTasks: [blockedTask],
      deadlineProjects: [],
      deadlineTasks: [dueTask],
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CalendarMonthGrid
          anchor={new Date(2026, 8, 15)}
          bucketsByDate={new Map([['2026-09-10', bucket]])}
          depsEnabled
          weekStartsOn={1}
          locale="en"
          onOpenDay={onOpenDay}
        />
      </QueryClientProvider>,
    );

    const day = cell('2026-09-10');
    const chips = day.querySelectorAll(
      '[data-calendar-project-chip], [data-calendar-chip], [data-calendar-deadline-chip]',
    );
    expect([...chips].map((c) => c.textContent)).toEqual([
      'Website Launch',
      'Blocked work',
      'Tax filing',
    ]);
    expect(chips[1]).toHaveAttribute('data-calendar-blocked', 'true');

    await user.click(chips[1]);
    expect(onOpenDay).toHaveBeenLastCalledWith(expect.any(Date), 'Blocked work');

    await user.click(chips[2]);
    expect(onOpenDay).toHaveBeenLastCalledWith(expect.any(Date), 'Tax filing');

    await user.click(day);
    expect(onOpenDay).toHaveBeenLastCalledWith(expect.any(Date));
  });

  it('drags a scheduled task chip to another day on desktop to reschedule while keeping deadline anchors non-draggable', async () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(min-width: 768px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const onOpenDay = vi.fn();
      const onRescheduleTask = vi.fn();
      const movedTask = task('Move me', '2026-09-10');
      const dueOnly: TaskFeedItem = {
        ...task('Hard deadline', null as unknown as string),
        scheduledDate: null,
        dueDate: '2026-09-10',
        tags: [],
        type: 'task',
      };
      const buckets = new Map<string, CalendarDayBucket>([
        [
          '2026-09-10',
          {
            scheduledProjects: [],
            scheduledTasks: [movedTask],
            deadlineProjects: [],
            deadlineTasks: [dueOnly],
          },
        ],
      ]);

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <AppDndProvider>
            <CalendarMonthGrid
              anchor={new Date(2026, 8, 15)}
              bucketsByDate={buckets}
              weekStartsOn={1}
              locale="en"
              onOpenDay={onOpenDay}
              onRescheduleTask={onRescheduleTask}
            />
          </AppDndProvider>
        </QueryClientProvider>,
      );

      const sourceCell = cell('2026-09-10');
      const targetCell = cell('2026-09-12');
      const chip = sourceCell.querySelector<HTMLElement>('[data-calendar-chip="Move me"]')!;
      const deadlineChip = sourceCell.querySelector<HTMLElement>(
        '[data-calendar-deadline-chip="Hard deadline"]',
      )!;

      expect(chip).toHaveAttribute('data-calendar-draggable', 'true');
      expect(deadlineChip).not.toHaveAttribute('data-calendar-draggable');

      vi.spyOn(sourceCell, 'getBoundingClientRect').mockReturnValue({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 100,
        bottom: 100,
        width: 100,
        height: 100,
        toJSON: () => ({}),
      });
      vi.spyOn(targetCell, 'getBoundingClientRect').mockReturnValue({
        x: 200,
        y: 0,
        left: 200,
        top: 0,
        right: 300,
        bottom: 100,
        width: 100,
        height: 100,
        toJSON: () => ({}),
      });
      vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue({
        x: 10,
        y: 30,
        left: 10,
        top: 30,
        right: 90,
        bottom: 50,
        width: 80,
        height: 20,
        toJSON: () => ({}),
      });

      fireEvent.mouseDown(chip, { button: 0, clientX: 40, clientY: 40 });
      fireEvent.mouseMove(document, { clientX: 60, clientY: 40 });
      fireEvent.mouseMove(document, { clientX: 250, clientY: 40 });
      expect(targetCell).toHaveAttribute('data-drop-target', 'true');
      fireEvent.mouseUp(document, { clientX: 250, clientY: 40 });

      expect(onRescheduleTask).toHaveBeenCalledTimes(1);
      expect(onRescheduleTask).toHaveBeenCalledWith(movedTask, '2026-09-12');
      expect(onOpenDay).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it('creates a scheduled task from CalendarDaySheet and renders projects and deadlines sections', async () => {
    const user = userEvent.setup();
    createTaskMutateAsync.mockReset();
    createTaskMutateAsync.mockResolvedValue({
      ...task('created-1', '2026-09-10'),
      title: '',
    });
    useUiInteractionStore.getState().setExpandedId(null);

    const scheduledProject: ProjectResponseDto = {
      id: 'proj-sheet',
      title: 'Q4 Plan',
      notes: null,
      status: ProjectStatus.ACTIVE,
      completedAt: null,
      trashedAt: null,
      scheduledDate: '2026-09-10',
      start: Start.ANYTIME,
      dueDate: null,
      repeatRule: null,
      repeatSourceId: null,
      areaId: null,
      headingId: null,
      position: 'a0',
      hideLaterItems: false,
      hideBlockedItems: false,
      tags: [],
      taskTotalCount: 2,
      taskCompletedCount: 0,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
    };
    const deadlineOnly: TaskFeedItem = {
      ...task('Submit report', null as unknown as string),
      scheduledDate: null,
      dueDate: '2026-09-10',
      tags: [],
      type: 'task',
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <CalendarDaySheet
            date={new Date(2026, 8, 10)}
            tasks={[]}
            projects={[scheduledProject]}
            deadlineTasks={[deadlineOnly]}
            defaultTagIds={['tag-work']}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const sheet = await screen.findByRole('dialog');
    expect(within(sheet).getByText('Q4 Plan')).toBeInTheDocument();
    expect(sheet.querySelector('[data-calendar-deadlines-section]')).toHaveTextContent(
      'Submit report',
    );
    expect(within(sheet).queryByText('No tasks on this day')).not.toBeInTheDocument();

    await user.click(within(sheet).getByRole('button', { name: 'Add task' }));
    expect(createTaskMutateAsync).toHaveBeenCalledWith({
      title: '',
      start: Start.ANYTIME,
      scheduledDate: '2026-09-10',
      tagIds: ['tag-work'],
    });
    expect(useUiInteractionStore.getState().expandedId).toBe('created-1');
  });
});
