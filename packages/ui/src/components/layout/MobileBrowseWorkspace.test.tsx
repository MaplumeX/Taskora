import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ProjectStatus, Start, type AreaResponseDto, type ProjectResponseDto } from '@taskora/shared';
import { MobileBrowseWorkspace } from './MobileBrowseWorkspace';

vi.mock('@/components/search/QuickFind', () => ({
  QuickFind: () => null,
}));

vi.mock('@/components/layout/MobileFab', () => ({
  MobileFab: () => null,
}));

const AREAS: AreaResponseDto[] = [
  {
    id: 'a-work',
    title: '工作',
    notes: null,
    position: 'a0',
    tags: [],
    hideLaterItems: false,
    hideBlockedItems: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'a-life',
    title: '生活',
    notes: null,
    position: 'a1',
    tags: [],
    hideLaterItems: false,
    hideBlockedItems: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

const PROJECTS: ProjectResponseDto[] = [
  {
    id: 'p1',
    title: 'Taskora 改版',
    notes: null,
    areaId: 'a-work',
    status: ProjectStatus.ACTIVE,
    start: Start.ANYTIME,
    scheduledDate: null,
    dueDate: '2026-12-30',
    completedAt: null,
    trashedAt: null,
    position: 'a0',
    tags: [],
    taskTotalCount: 8,
    taskCompletedCount: 3,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'p3',
    title: '无区域清单',
    notes: null,
    areaId: null,
    status: ProjectStatus.ACTIVE,
    start: Start.ANYTIME,
    scheduledDate: null,
    dueDate: null,
    completedAt: null,
    trashedAt: null,
    position: 'a2',
    tags: [],
    taskTotalCount: 5,
    taskCompletedCount: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

function renderWorkspace(reviewCount = 3) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/home']}>
        <MobileBrowseWorkspace
          projects={PROJECTS}
          areas={AREAS}
          reviewCount={reviewCount}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('MobileBrowseWorkspace', () => {
  afterEach(() => {
    cleanup();
  });

  it('reuses native SidebarProjectSection with standalone projects before Areas', () => {
    const { container } = renderWorkspace(3);

    const navRoutes = Array.from(container.querySelectorAll('[data-sidebar-nav]')).map((el) =>
      el.getAttribute('data-sidebar-nav'),
    );
    expect(navRoutes).toEqual(['/projects/p3', '/areas/a-work', '/projects/p1', '/areas/a-life']);
    expect(screen.getByText('无区域清单')).toBeInTheDocument();
    expect(screen.getByText('工作')).toBeInTheDocument();
  });

  it('renders 4-icon quick dock with Review badge and 3 quiet bottom archive links', () => {
    const { container } = renderWorkspace(4);
    expect(container.querySelector('a[href="/review"] .bg-deadline')?.textContent).toBe('4');

    for (const path of ['/calendar', '/anytime', '/someday', '/tags', '/logbook', '/trash']) {
      expect(container.querySelector(`a[href="${path}"]`), path).not.toBeNull();
    }
  });
});
