import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Start, TaskStatus, type TaskResponseDto } from '@taskora/shared';

import { TaskBlockedBadge } from './TaskBlockedBadge';
import { TaskDependencySection } from './TaskDependencySection';

const revealMock = vi.fn();
const mockTasks: TaskResponseDto[] = [
  {
    id: 't-current',
    title: 'Ship release',
    notes: null,
    scheduledDate: null,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: 'p1',
    headingId: null,
    areaId: null,
    blockedByIds: ['t-pred-1'],
    blockedBy: [
      {
        id: 't-pred-1',
        title: 'Write release notes',
        status: TaskStatus.ACTIVE,
        trashedAt: null,
        projectId: 'p2',
        areaId: null,
      },
    ],
    blocks: [
      {
        id: 't-succ-1',
        title: 'Announce release',
        status: TaskStatus.ACTIVE,
        trashedAt: null,
        projectId: 'p1',
        areaId: null,
      },
    ],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  },
  {
    id: 't-pred-1',
    title: 'Write release notes',
    notes: null,
    scheduledDate: null,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: 'p2',
    headingId: null,
    areaId: null,
    blockedByIds: [],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  },
  {
    id: 't-succ-1',
    title: 'Announce release',
    notes: null,
    scheduledDate: null,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: 'p1',
    headingId: null,
    areaId: null,
    blockedByIds: ['t-current'],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  },
  {
    id: 't-eligible',
    title: 'Run QA smoke check',
    notes: null,
    scheduledDate: null,
    start: Start.ANYTIME,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: 'p1',
    headingId: null,
    areaId: null,
    blockedByIds: [],
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  },
];

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useRevealTask: () => revealMock,
  useTasksQuery: () => ({ data: mockTasks, isLoading: false }),
  useProjectsQuery: () => ({
    data: [
      { id: 'p1', title: 'Core Release' },
      { id: 'p2', title: 'Marketing' },
    ],
  }),
}));

describe('TaskBlockedBadge & TaskDependencySection', () => {
  it('renders blocked badge only when active non-trashed predecessors exist', () => {
    const { container, rerender } = render(
      <TaskBlockedBadge
        blockedBy={[
          {
            id: '1',
            title: 'Done',
            status: TaskStatus.COMPLETED,
            trashedAt: null,
            projectId: null,
            areaId: null,
          },
          {
            id: '2',
            title: 'Trashed',
            status: TaskStatus.ACTIVE,
            trashedAt: '2026-12-14T00:00:00.000Z',
            projectId: null,
            areaId: null,
          },
        ]}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <TaskBlockedBadge
        blockedBy={[
          {
            id: '1',
            title: 'A',
            status: TaskStatus.ACTIVE,
            trashedAt: null,
            projectId: null,
            areaId: null,
          },
          {
            id: '2',
            title: 'B',
            status: TaskStatus.ACTIVE,
            trashedAt: null,
            projectId: null,
            areaId: null,
          },
        ]}
      />,
    );
    expect(screen.getByTestId('task-blocked-badge')).toHaveTextContent('2');
  });

  it('displays cross-project predecessors, reveals on click, removes, and filters cycles in picker', async () => {
    const user = userEvent.setup();
    const onPatch = vi.fn();
    const current = mockTasks[0];

    render(<TaskDependencySection task={current} current={current} onPatch={onPatch} />);

    // Cross-project predecessor shows its project badge and reveals on click
    expect(screen.getByText('Write release notes')).toBeInTheDocument();
    expect(screen.getByText('Marketing')).toBeInTheDocument();
    expect(screen.getByText('Announce release')).toBeInTheDocument();

    await user.click(screen.getByText('Write release notes'));
    expect(revealMock).toHaveBeenCalledWith('t-pred-1', { allowTrash: false });

    // Remove predecessor emits updated blockedByIds
    await user.click(screen.getByRole('button', { name: /remove dependency|移除依赖/i }));
    expect(onPatch).toHaveBeenCalledWith({ blockedByIds: [] });

    // Open picker: eligible task appears, cycle-forming successor (t-succ-1) and self are excluded
    await user.click(screen.getByRole('button', { name: /add predecessor|添加前置任务/i }));
    expect(screen.getByText('Run QA smoke check')).toBeInTheDocument();
    expect(screen.queryAllByText('Announce release')).toHaveLength(1); // Only in blocks list, not picker

    await user.click(screen.getByText('Run QA smoke check'));
    expect(onPatch).toHaveBeenCalledWith({ blockedByIds: ['t-pred-1', 't-eligible'] });
  });
});
