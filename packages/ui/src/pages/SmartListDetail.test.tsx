import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Start, TaskStatus, type SmartListResponseDto, type TaskResponseDto } from '@taskora/shared';

import {
  useFeatureEnabled,
  useSmartListQuery,
  useSmartListTasksQuery,
} from '@taskora/api';

import SmartListDetail from './SmartListDetail';

const openSmartListEditor = vi.fn();

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useFeatureEnabled: vi.fn(),
  useSmartListQuery: vi.fn(),
  useSmartListTasksQuery: vi.fn(),
  useTaskQuery: () => ({ data: undefined }),
  useTagsQuery: () => ({ data: [{ id: 'tag-1', title: 'Work', color: '#3B82F6', parentId: null }] }),
  useProjectsQuery: () => ({ data: [] }),
  useAreasQuery: () => ({ data: [] }),
  useEffectiveTags: () => ({
    ofTask: () => [],
    ofProject: () => [],
    ofFeedItem: () => [],
  }),
  useCreateSmartList: () => ({ mutate: vi.fn() }),
  useDeleteSmartList: () => ({ mutate: vi.fn() }),
  useCompleteTask: () => ({ mutate: vi.fn() }),
  useUncompleteTask: () => ({ mutate: vi.fn() }),
  useSelectionScope: vi.fn(),
  useTaskRowSelection: () => ({
    selectedIds: [] as string[],
    expandedId: null,
    handleRowClick: vi.fn(),
    handleBlankClick: vi.fn(),
  }),
  useUiInteractionStore: (selector: (s: { openSmartListEditor: typeof openSmartListEditor; expandedId: null }) => unknown) =>
    selector({ openSmartListEditor, expandedId: null }),
}));

vi.mock('@/components/feed/GroupedFeedListView', () => ({
  GroupedFeedListView: ({ items }: { items: Array<{ id: string; title: string }> }) => (
    <div data-testid="grouped-feed">
      {items.map((item) => (
        <div key={item.id}>{item.title}</div>
      ))}
    </div>
  ),
}));

vi.mock('@/components/feed/FeedItemRow', () => ({
  FeedItemRow: ({ item }: { item: { id: string; title: string } }) => (
    <div data-testid="feed-row">{item.title}</div>
  ),
}));

const BASE_LIST: SmartListResponseDto = {
  id: 'sl-1',
  title: 'Urgent Work',
  icon: 'flame',
  color: 'amber',
  rules: {
    type: 'group',
    combinator: 'AND',
    children: [{ type: 'condition', field: 'tags', op: 'hasAny', tagIds: ['tag-1'] }],
  },
  showCount: true,
  position: 'a0',
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
};

const SAMPLE_TASK: TaskResponseDto = {
  id: 't-1',
  title: 'Finalize roadmap',
  notes: null,
  scheduledDate: '2026-12-16T00:00:00.000Z',
  dueDate: '2026-12-18T00:00:00.000Z',
  start: Start.ANYTIME,
  status: TaskStatus.ACTIVE,
  reminderTime: null,
  repeatRule: null,
  repeatSourceId: null,
  occurrenceDate: null,
  completedAt: null,
  trashedAt: null,
  position: 'a0',
  projectId: null,
  headingId: null,
  areaId: null,
  tags: [],
  createdAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/smart-lists/sl-1']}>
      <Routes>
        <Route path="/smart-lists/:id" element={<SmartListDetail />} />
        <Route path="/today" element={<div data-testid="today-fallback">Today</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('SmartListDetail', () => {
  beforeEach(() => {
    openSmartListEditor.mockReset();
    vi.mocked(useFeatureEnabled).mockReturnValue(true);
    vi.mocked(useSmartListQuery).mockReturnValue({
      data: BASE_LIST,
      isLoading: false,
      isError: false,
    } as never);
    vi.mocked(useSmartListTasksQuery).mockReturnValue({
      data: [SAMPLE_TASK],
      isLoading: false,
      isError: false,
    } as never);
  });

  it('redirects to /today when smartLists feature is disabled', () => {
    vi.mocked(useFeatureEnabled).mockReturnValue(false);
    renderPage();
    expect(screen.getByTestId('today-fallback')).toBeTruthy();
  });

  it('renders header, rule summary, and matched tasks', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Urgent Work' })).toBeTruthy();
    expect(screen.getByText(/#Work/)).toBeTruthy();
    expect(screen.getByText('Finalize roadmap')).toBeTruthy();
  });

  it('shows empty state with Edit Rules CTA when zero tasks match', async () => {
    vi.mocked(useSmartListTasksQuery).mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
    } as never);
    renderPage();
    const buttons = screen.getAllByRole('button', { name: /编辑规则|Edit Rules/i });
    await userEvent.click(buttons[buttons.length - 1]);
    expect(openSmartListEditor).toHaveBeenCalledWith({ mode: 'edit', smartListId: 'sl-1' });
  });
});
