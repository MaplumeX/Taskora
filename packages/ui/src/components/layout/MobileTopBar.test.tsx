import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { useMobileLayoutStore, useUiInteractionStore } from '@taskora/api';
import { MobileTopBar } from './MobileTopBar';

vi.mock('@/components/search/QuickFind', () => ({
  QuickFind: () => null,
}));

function LocationEcho() {
  const { pathname } = useLocation();
  return <div data-testid="pathname">{pathname}</div>;
}

function renderTopBar(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MobileTopBar />
      <Routes>
        <Route path="*" element={<LocationEcho />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MobileTopBar', () => {
  beforeEach(() => {
    useMobileLayoutStore.setState({ mode: 'hub' });
    useUiInteractionStore.setState({ settingsOpen: false });
  });

  afterEach(() => {
    cleanup();
    useMobileLayoutStore.setState({ mode: 'hub' });
    useUiInteractionStore.setState({ settingsOpen: false });
  });

  it('shows back and search on /today and nothing on /home in hub mode', () => {
    renderTopBar('/today');
    expect(screen.getByRole('button', { name: /back|返回/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /quick find|快速查找/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /assistant|助手/i })).toBeNull();

    cleanup();
    const { container } = renderTopBar('/home');
    expect(container.querySelector('button')).toBeNull();
  });

  it.each(['/today', '/inbox', '/upcoming', '/home'])(
    'shows unified avatar-settings, search, and assistant bar on tab root %s in tabs mode',
    async (path) => {
      const user = userEvent.setup();
      useMobileLayoutStore.setState({ mode: 'tabs' });
      renderTopBar(path);

      expect(screen.queryByRole('button', { name: /back|返回/i })).toBeNull();
      const settingsBtn = screen.getByRole('button', { name: /settings|设置/i });
      expect(screen.getByRole('button', { name: /quick find|快速查找/i })).toBeInTheDocument();

      await user.click(settingsBtn);
      expect(useUiInteractionStore.getState().settingsOpen).toBe(true);

      await user.click(screen.getByRole('button', { name: /assistant|助手/i }));
      expect(screen.getByTestId('pathname').textContent).toBe('/agent');
    },
  );

  it('keeps back and search buttons on sub-pages in tabs mode', () => {
    useMobileLayoutStore.setState({ mode: 'tabs' });
    renderTopBar('/projects/p1');

    expect(screen.getByRole('button', { name: /back|返回/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /quick find|快速查找/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /assistant|助手/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /settings|设置/i })).toBeNull();
  });

  it('renders nothing on /agent', () => {
    useMobileLayoutStore.setState({ mode: 'tabs' });
    const { container } = renderTopBar('/agent');
    expect(container.querySelector('button')).toBeNull();
  });
});
