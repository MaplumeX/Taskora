import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileLayoutStore, useReviewCount } from '@taskora/api';

import { useBucketCounts } from '@/components/layout/useBucketCounts';
import { mockDesktop } from '@/test/media';

import Home from './Home';

const openSettingsMock = vi.hoisted(() => vi.fn());

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useUiInteractionStore: (selector: (state: { openSettings: () => void }) => unknown) =>
    selector({ openSettings: openSettingsMock }),
  useProjectsQuery: () => ({ data: [] }),
  useAreasQuery: () => ({ data: [] }),
  useReviewCount: vi.fn(),
}));

vi.mock('@/components/layout/useBucketCounts', () => ({
  useBucketCounts: vi.fn(),
}));

vi.mock('@/components/search/QuickFind', () => ({
  QuickFind: () => null,
}));

vi.mock('@/components/layout/SidebarProjectSection', () => ({
  SidebarProjectSection: () => null,
}));

vi.mock('@/components/layout/MobileFab', () => ({
  MobileFab: () => null,
}));

describe('Home nav counts', () => {
  let restoreMedia: () => void;

  beforeEach(() => {
    openSettingsMock.mockReset();
    useMobileLayoutStore.setState({ mode: 'hub' });
    restoreMedia = mockDesktop(false);
    vi.mocked(useBucketCounts).mockReturnValue({
      inboxCount: 4,
      todayCount: 2,
      todayDueCount: 3,
    });
    vi.mocked(useReviewCount).mockReturnValue(5);
  });

  afterEach(() => {
    cleanup();
    restoreMedia();
    useMobileLayoutStore.setState({ mode: 'hub' });
  });

  it('renders Review count with the same red badge style as Today due count', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <Home />
      </MemoryRouter>,
    );

    const todayLink = container.querySelector('a[href="/today"]');
    const reviewLink = container.querySelector('a[href="/review"]');

    const todayDueBadge = todayLink?.querySelector('.bg-deadline');
    const reviewBadge = reviewLink?.querySelector('.bg-deadline');

    expect(todayDueBadge?.textContent).toBe('3');
    expect(reviewBadge?.textContent).toBe('5');
    expect(reviewBadge?.className).toBe(todayDueBadge?.className);
    expect(reviewLink?.querySelector('.text-muted-foreground')).toBeNull();
  });

  it('in tabs mode omits primary bottom-tab buckets and keeps secondary views with Review badge', () => {
    useMobileLayoutStore.setState({ mode: 'tabs' });

    const { container } = render(
      <MemoryRouter initialEntries={['/home']}>
        <Home />
      </MemoryRouter>,
    );

    expect(container.querySelector('a[href="/today"]')).toBeNull();
    expect(container.querySelector('a[href="/inbox"]')).toBeNull();
    expect(container.querySelector('a[href="/upcoming"]')).toBeNull();

    for (const path of ['/calendar', '/anytime', '/someday', '/review', '/logbook', '/trash', '/tags']) {
      expect(container.querySelector(`a[href="${path}"]`), path).not.toBeNull();
    }
    expect(container.querySelector('a[href="/review"] .bg-deadline')?.textContent).toBe('5');
  });
});
