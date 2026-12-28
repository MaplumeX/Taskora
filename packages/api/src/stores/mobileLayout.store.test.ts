import { beforeEach, describe, expect, it } from 'vitest';

import {
  isValidMobileLayoutMode,
  MOBILE_LAYOUT_STORAGE_KEY,
  useMobileLayoutStore,
} from './mobileLayout.store';

describe('useMobileLayoutStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useMobileLayoutStore.setState({ mode: 'hub' });
  });

  it('defaults to hub mode and persists switches to localStorage', () => {
    expect(useMobileLayoutStore.getState().mode).toBe('hub');

    useMobileLayoutStore.getState().setMode('tabs');
    expect(useMobileLayoutStore.getState().mode).toBe('tabs');

    const persisted = JSON.parse(localStorage.getItem(MOBILE_LAYOUT_STORAGE_KEY) ?? '{}');
    expect(persisted.state?.mode).toBe('tabs');
  });

  it('rehydrates valid persisted mode and falls back to hub on malformed values', async () => {
    localStorage.setItem(
      MOBILE_LAYOUT_STORAGE_KEY,
      JSON.stringify({ state: { mode: 'tabs' }, version: 0 }),
    );
    await useMobileLayoutStore.persist.rehydrate();
    expect(useMobileLayoutStore.getState().mode).toBe('tabs');

    localStorage.setItem(
      MOBILE_LAYOUT_STORAGE_KEY,
      JSON.stringify({ state: { mode: 'drawer-invalid' }, version: 0 }),
    );
    await useMobileLayoutStore.persist.rehydrate();
    expect(useMobileLayoutStore.getState().mode).toBe('hub');
  });

  it('guards invalid values passed to setMode', () => {
    expect(isValidMobileLayoutMode('hub')).toBe(true);
    expect(isValidMobileLayoutMode('tabs')).toBe(true);
    expect(isValidMobileLayoutMode('other')).toBe(false);

    useMobileLayoutStore.getState().setMode('tabs');
    useMobileLayoutStore.getState().setMode('invalid' as never);
    expect(useMobileLayoutStore.getState().mode).toBe('hub');
  });
});
