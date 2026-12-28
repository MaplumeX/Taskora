import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { useMobileLayoutStore } from '@taskora/api';
import { mockDesktop } from '@/test/media';
import { RootRedirect } from './RootRedirect';

function LocationEcho() {
  const { pathname } = useLocation();
  return <div data-testid="pathname">{pathname}</div>;
}

function renderRoot() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<RootRedirect />} />
        <Route path="*" element={<LocationEcho />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RootRedirect', () => {
  let restoreMedia: () => void;

  beforeEach(() => {
    restoreMedia = mockDesktop(false);
    useMobileLayoutStore.setState({ mode: 'hub' });
  });

  afterEach(() => {
    cleanup();
    restoreMedia();
    useMobileLayoutStore.setState({ mode: 'hub' });
  });

  it('redirects narrow screens to /home in hub mode', () => {
    renderRoot();
    expect(screen.getByTestId('pathname').textContent).toBe('/home');
  });

  it('redirects narrow screens to /today in tabs mode', () => {
    useMobileLayoutStore.setState({ mode: 'tabs' });
    renderRoot();
    expect(screen.getByTestId('pathname').textContent).toBe('/today');
  });

  it('redirects desktop screens to /today regardless of mobile layout mode', () => {
    restoreMedia();
    restoreMedia = mockDesktop(true);
    useMobileLayoutStore.setState({ mode: 'hub' });
    renderRoot();
    expect(screen.getByTestId('pathname').textContent).toBe('/today');
  });
});
