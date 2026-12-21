import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Start, TaskStatus, type TaskResponseDto } from '@taskora/shared';

const useTaskQueryMock = vi.fn();

vi.mock('@taskora/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taskora/api')>();
  return {
    ...actual,
    useTaskQuery: (...args: unknown[]) => useTaskQueryMock(...args),
    useUpdateTask: () => ({ mutate: vi.fn(), isPending: false }),
    useTaskSettlePreview: () => ({ show: vi.fn(), clear: vi.fn() }),
    useCalendarDay: () => undefined,
    useFeatureEnabled: () => false,
  };
});

vi.mock('./TaskContextMenu', () => ({
  TaskContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('./TaskRowExpanded', () => ({
  TaskRowExpanded: () => <div data-testid="expanded-panel" />,
}));

import { TaskItem } from './TaskItem';

function makeTask(overrides: Partial<TaskResponseDto> = {}): TaskResponseDto {
  return {
    id: 'task-1',
    title: '折叠任务',
    notes: null,
    scheduledDate: null,
    start: Start.INBOX,
    reminderTime: null,
    repeatRule: null,
    repeatSourceId: null,
    dueDate: null,
    status: TaskStatus.ACTIVE,
    completedAt: null,
    trashedAt: null,
    projectId: null,
    headingId: null,
    areaId: null,
    tags: [],
    createdAt: '2026-12-21T00:00:00.000Z',
    updatedAt: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

describe('TaskItem 按需详情订阅（消除折叠态 N+1）', () => {
  beforeEach(() => {
    useTaskQueryMock.mockReset().mockReturnValue({ data: undefined });
  });

  it('折叠态禁用 useTaskQuery，仍根据 subtaskCount 与 attachmentCount 渲染徽标', () => {
    const { container } = render(
      <TaskItem
        task={makeTask({ subtaskCount: 2, attachmentCount: 1 })}
        selectionState="idle"
        onToggleComplete={vi.fn()}
      />,
    );

    expect(useTaskQueryMock).toHaveBeenCalledWith('task-1', { enabled: false });
    expect(container.querySelector('[data-subtasks-badge]')).not.toBeNull();
    expect(container.querySelector('[data-attachments-badge]')).not.toBeNull();
  });

  it('展开态启用 useTaskQuery', () => {
    render(
      <TaskItem
        task={makeTask()}
        selectionState="expanded"
        onToggleComplete={vi.fn()}
      />,
    );

    expect(useTaskQueryMock).toHaveBeenCalledWith('task-1', { enabled: true });
  });
});
