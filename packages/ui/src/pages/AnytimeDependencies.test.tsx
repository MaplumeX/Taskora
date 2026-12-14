import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Start, TaskStatus, type FeedItem } from '@taskora/shared';

import { useUiInteractionStore } from '@taskora/api';
import Anytime from './Anytime';

const harness = vi.hoisted(() => ({
  depsEnabled: true,
  items: [] as FeedItem[],
}));

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useFeatureEnabled: (id: string) => (id === 'taskDependencies' ? harness.depsEnabled : false),
  useFeedQuery: () => ({ data: harness.items, isLoading: false, isError: false }),
  useEffectiveTags: () => ({ ofFeedItem: () => [] }),
  useTasksQuery: () => ({ data: [], isLoading: false, isError: false }),
  useProjectsQuery: () => ({ data: [] }),
  useAreasQuery: () => ({ data: [] }),
  useTagsQuery: () => ({ data: [] }),
}));

vi.mock('@/components/feed/TimeViewFeedList', () => ({
  TimeViewFeedList: ({ items }: { items: FeedItem[] }) => (
    <div data-testid="feed-list">
      {items.map((item) => (
        <div key={item.id}>{item.title}</div>
      ))}
    </div>
  ),
}));

vi.mock('@/components/layout/PageHeading', () => ({
  PageHeading: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
}));

vi.mock('@/components/tags/TagFilterBar', () => ({
  TagFilterBar: () => null,
  useTagFilter: (items: FeedItem[]) => ({ visible: items, filtering: false, bar: {} }),
}));

describe('Anytime task dependencies filtering', () => {
  beforeEach(() => {
    harness.depsEnabled = true;
    useUiInteractionStore.getState().setAnytimeShowBlocked(false);
    useUiInteractionStore.getState().setExpandedId(null);
    harness.items = [
      {
        id: 't-ready',
        type: 'task',
        title: 'Ready task',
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
        projectId: null,
        headingId: null,
        areaId: null,
        tags: [],
        blockedByIds: [],
        blockedBy: [],
        blocks: [],
        createdAt: '2026-12-14T00:00:00.000Z',
        updatedAt: '2026-12-14T00:00:00.000Z',
      },
      {
        id: 't-blocked',
        type: 'task',
        title: 'Blocked task',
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
        projectId: null,
        headingId: null,
        areaId: null,
        tags: [],
        blockedByIds: ['t-ready'],
        blockedBy: [
          {
            id: 't-ready',
            title: 'Ready task',
            status: TaskStatus.ACTIVE,
            trashedAt: null,
            projectId: null,
            areaId: null,
          },
        ],
        blocks: [],
        createdAt: '2026-12-14T00:00:00.000Z',
        updatedAt: '2026-12-14T00:00:00.000Z',
      },
    ];
  });

  it('hides blocked tasks by default when feature is enabled and toggles them on click', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Anytime />
      </MemoryRouter>,
    );

    expect(screen.getByText('Ready task')).toBeInTheDocument();
    expect(screen.queryByText('Blocked task')).not.toBeInTheDocument();

    const toggle = screen.getByTestId('blocked-items-toggle');
    await user.click(toggle);
    expect(screen.getByText('Blocked task')).toBeInTheDocument();
  });

  it('shows all tasks and hides the toggle when taskDependencies feature is off', () => {
    harness.depsEnabled = false;
    render(
      <MemoryRouter>
        <Anytime />
      </MemoryRouter>,
    );

    expect(screen.getByText('Ready task')).toBeInTheDocument();
    expect(screen.getByText('Blocked task')).toBeInTheDocument();
    expect(screen.queryByTestId('blocked-items-toggle')).not.toBeInTheDocument();
  });
});
