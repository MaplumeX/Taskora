import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { Start, TaskStatus, type TaskResponseDto } from '@taskora/shared';

import Calendar from './Calendar';

const TASKS: TaskResponseDto[] = [
  {
    id: 'task-dec-25',
    title: '圣诞安排',
    notes: null,
    scheduledDate: '2026-12-25T00:00:00.000Z',
    start: Start.ANYTIME,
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
    subtasks: [],
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
  },
];

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useScheduledTasksQuery: () => ({ data: TASKS, isLoading: false, isError: false }),
  useCalendarEvents: () => new Map(),
  useRepeatPreviews: () => [],
  useTaskQuery: () => ({ data: null }),
  useProjectsQuery: () => ({ data: [] }),
  useAreasQuery: () => ({ data: [] }),
}));

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-search">{location.search}</div>;
}

function renderCalendar(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route
            path="/calendar"
            element={
              <>
                <Calendar />
                <LocationProbe />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Calendar deep-link query params', () => {
  it('支持 ?date=YYYY-MM-DD 切换月份、打开当天面板并消费查询参数', async () => {
    renderCalendar('/calendar?date=2026-12-25');

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('圣诞安排');
    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });
  });

  it('支持 ?month=YYYY-MM 切换到目标月份而不自动打开当天面板', async () => {
    renderCalendar('/calendar?month=2027-03');

    await waitFor(() => {
      expect(screen.getByTestId('location-search')).toHaveTextContent('');
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(document.querySelector('[data-calendar-date="2027-03-15"]')).toBeInTheDocument();
  });

  it('忽略非法的 date 查询参数', () => {
    renderCalendar('/calendar?date=2026-02-31');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
