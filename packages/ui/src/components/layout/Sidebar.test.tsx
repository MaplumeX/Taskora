import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useReviewCount } from '@taskora/api';

import { useBucketCounts } from './useBucketCounts';
import { Sidebar } from './Sidebar';

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useAuthStore: (selector: (state: { user: null }) => unknown) => selector({ user: null }),
  useLogout: () => vi.fn(),
  useUiInteractionStore: (selector: (state: { openSettings: () => void }) => unknown) =>
    selector({ openSettings: vi.fn() }),
  useProjectsQuery: () => ({ data: [] }),
  useAreasQuery: () => ({ data: [] }),
  useReviewCount: vi.fn(),
}));

vi.mock('./useBucketCounts', () => ({
  useBucketCounts: vi.fn(),
}));

vi.mock('./SidebarProjectSection', () => ({
  SidebarProjectSection: () => null,
}));

vi.mock('./SidebarBottomBar', () => ({
  SidebarBottomBar: () => null,
}));

function renderSidebar() {
  return render(
    <MemoryRouter initialEntries={['/today']}>
      <Sidebar />
    </MemoryRouter>,
  );
}

describe('Sidebar nav counts', () => {
  beforeEach(() => {
    vi.mocked(useBucketCounts).mockReturnValue({
      inboxCount: 0,
      todayCount: 0,
      todayDueCount: 0,
    });
    vi.mocked(useReviewCount).mockReturnValue(0);
  });

  it('renders Review count with the same red badge style as Today due count', () => {
    vi.mocked(useBucketCounts).mockReturnValue({
      inboxCount: 4,
      todayCount: 2,
      todayDueCount: 3,
    });
    vi.mocked(useReviewCount).mockReturnValue(5);

    const { container } = renderSidebar();

    const todayLink = container.querySelector('[data-sidebar-nav="/today"]');
    const reviewLink = container.querySelector('[data-sidebar-nav="/review"]');
    const inboxLink = container.querySelector('[data-sidebar-nav="/inbox"]');

    const todayDueBadge = todayLink?.querySelector('.bg-deadline');
    const reviewBadge = reviewLink?.querySelector('.bg-deadline');

    expect(todayDueBadge).not.toBeNull();
    expect(reviewBadge).not.toBeNull();
    expect(todayDueBadge?.textContent).toBe('3');
    expect(reviewBadge?.textContent).toBe('5');
    expect(reviewBadge?.className).toBe(todayDueBadge?.className);

    // Review should only show the red badge, not an extra muted count
    expect(reviewLink?.querySelector('.text-muted-foreground')).toBeNull();
    // Inbox keeps the muted count style
    expect(inboxLink?.querySelector('.bg-deadline')).toBeNull();
    expect(inboxLink?.querySelector('.text-muted-foreground')?.textContent).toBe('4');
  });

  it('hides Review badge when count is 0 and caps at 99+', () => {
    const { container, rerender } = renderSidebar();
    const reviewLink = () => container.querySelector('[data-sidebar-nav="/review"]');

    expect(reviewLink()?.querySelector('.bg-deadline')).toBeNull();

    vi.mocked(useReviewCount).mockReturnValue(120);
    rerender(
      <MemoryRouter initialEntries={['/today']}>
        <Sidebar />
      </MemoryRouter>,
    );

    expect(reviewLink()?.querySelector('.bg-deadline')?.textContent).toBe('99+');
  });
});
