import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type MobileLayoutMode = 'hub' | 'tabs';

export const MOBILE_LAYOUT_STORAGE_KEY = 'taskora-mobile-layout';

export function isValidMobileLayoutMode(value: unknown): value is MobileLayoutMode {
  return value === 'hub' || value === 'tabs';
}

interface MobileLayoutState {
  mode: MobileLayoutMode;
  setMode: (mode: MobileLayoutMode) => void;
}

// Stored per-device in localStorage rather than UserPreferences so phones and
// tablets/mobile web can choose layouts independently without sync schema churn.
// See ADR 2026-12-28-mobile-bottom-tabs-layout.
export const useMobileLayoutStore = create<MobileLayoutState>()(
  persist(
    (set) => ({
      mode: 'hub',
      setMode: (mode) => set({ mode: isValidMobileLayoutMode(mode) ? mode : 'hub' }),
    }),
    {
      name: MOBILE_LAYOUT_STORAGE_KEY,
      merge: (persisted, current) => {
        const raw = (persisted as Partial<MobileLayoutState> | undefined)?.mode;
        return {
          ...current,
          mode: isValidMobileLayoutMode(raw) ? raw : 'hub',
        };
      },
    },
  ),
);
