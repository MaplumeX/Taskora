import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import {
  useMobileLayoutStore,
  useMultiSelectStore,
  useReviewCount,
  useUiInteractionStore,
} from '@taskora/api';
import { useBucketCounts } from './useBucketCounts';
import { MobileBottomBar } from './MobileBottomBar';

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useReviewCount: vi.fn(),
}));

vi.mock('./useBucketCounts', () => ({
  useBucketCounts: vi.fn(),
}));

function LocationEcho() {
  const { pathname } = useLocation();
  return <div data-testid="pathname">{pathname}</div>;
}

function renderBar(initialPath = '/today') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <main />
      <Routes>
        <Route path="*" element={<LocationEcho />} />
      </Routes>
      <MobileBottomBar />
    </MemoryRouter>,
  );
}

describe('MobileBottomBar', () => {
  beforeEach(() => {
    useMobileLayoutStore.setState({ mode: 'tabs' });
    useMultiSelectStore.setState({ active: false, ids: [] });
    useUiInteractionStore.setState({ expandedId: null, graphCanvasActive: false });
    vi.mocked(useBucketCounts).mockReturnValue({
      inboxCount: 4,
      todayCount: 6,
      todayDueCount: 2,
    });
    vi.mocked(useReviewCount).mockReturnValue(3);
  });

  afterEach(() => {
    cleanup();
    useMobileLayoutStore.setState({ mode: 'hub' });
    useMultiSelectStore.setState({ active: false, ids: [] });
    useUiInteractionStore.setState({ expandedId: null, graphCanvasActive: false });
  });

  it('does not render in hub mode', () => {
    useMobileLayoutStore.setState({ mode: 'hub' });
    const { container } = renderBar('/today');
    expect(container.querySelector('[data-mobile-bottom-bar]')).toBeNull();
  });

  it('renders 4 tabs with active state and urgent/neutral badges in tabs mode', () => {
    renderBar('/today');
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(4);

    const todayBtn = buttons.find((b) => b.dataset.tabRoute === '/today')!;
    const inboxBtn = buttons.find((b) => b.dataset.tabRoute === '/inbox')!;
    const browseBtn = buttons.find((b) => b.dataset.tabRoute === '/home')!;

    expect(todayBtn).toHaveAttribute('aria-current', 'page');
    expect(todayBtn).toHaveAttribute('data-active', 'true');
    expect(todayBtn.querySelector('[data-badge-urgent="true"]')?.textContent).toBe('2');
    expect(inboxBtn.textContent).toContain('4');
    expect(browseBtn.querySelector('[data-badge-urgent="true"]')?.textContent).toBe('3');
  });

  it('shows neutral Today count when there are no overdue/due-today items', () => {
    vi.mocked(useBucketCounts).mockReturnValue({
      inboxCount: 0,
      todayCount: 5,
      todayDueCount: 0,
    });
    renderBar('/inbox');
    const todayBtn = document.querySelector('[data-tab-route="/today"]')!;
    expect(todayBtn.querySelector('[data-badge-urgent="true"]')).toBeNull();
    expect(todayBtn.textContent).toContain('5');
  });

  it('highlights Browse tab on sub-pages and navigates to /home when tapped', async () => {
    const user = userEvent.setup();
    renderBar('/projects/p1');

    const browseBtn = document.querySelector('[data-tab-route="/home"]') as HTMLButtonElement;
    expect(browseBtn).toHaveAttribute('data-active', 'true');
    expect(browseBtn).not.toHaveAttribute('aria-current');

    await user.click(browseBtn);
    expect(screen.getByTestId('pathname').textContent).toBe('/home');
  });

  it('switches between top-level tabs and scrolls main to top on re-tap', async () => {
    const user = userEvent.setup();
    renderBar('/today');
    const main = document.querySelector('main')!;
    const scrollTo = vi.fn();
    main.scrollTo = scrollTo;

    await user.click(document.querySelector('[data-tab-route="/today"]')!);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

    await user.click(document.querySelector('[data-tab-route="/upcoming"]')!);
    expect(screen.getByTestId('pathname').textContent).toBe('/upcoming');
  });

  it.each(['/agent', '/review/project/p1'])('hides on competing route %s', (path) => {
    const { container } = renderBar(path);
    expect(container.querySelector('[data-mobile-bottom-bar]')).toBeNull();
  });

  it('hides when task is expanded, multi-select is active, or graph canvas is active', () => {
    useUiInteractionStore.setState({ expandedId: 't1' });
    const { container, rerender } = renderBar('/today');
    expect(container.querySelector('[data-mobile-bottom-bar]')).toBeNull();

    act(() => {
      useUiInteractionStore.setState({ expandedId: null, graphCanvasActive: true });
    });
    rerender(
      <MemoryRouter initialEntries={['/projects/p1']}>
        <MobileBottomBar />
      </MemoryRouter>,
    );
    expect(container.querySelector('[data-mobile-bottom-bar]')).toBeNull();

    act(() => {
      useUiInteractionStore.setState({ graphCanvasActive: false });
      useMultiSelectStore.setState({ active: true, ids: ['t1'] });
    });
    rerender(
      <MemoryRouter initialEntries={['/today']}>
        <MobileBottomBar />
      </MemoryRouter>,
    );
    expect(container.querySelector('[data-mobile-bottom-bar]')).toBeNull();
  });
});
