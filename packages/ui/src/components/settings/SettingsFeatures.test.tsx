import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';

import SettingsFeatures from './SettingsFeatures';
import { MobileSettingsHarness } from '@/test/settingsNav';
import { apiClient, usePreferencesStore } from '@taskora/api';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

describe('SettingsFeatures', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    usePreferencesStore.setState({ features: {} });
  });

  it('renders projectBoard switch defaulting to unchecked and persists toggles', async () => {
    const putSpy = vi.spyOn(apiClient, 'put').mockResolvedValue({
      data: {
        id: 'u1',
        email: 'u@example.com',
        displayName: null,
        avatarUrl: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        preferences: {
          theme: 'system',
          language: 'en',
          weekStartsOn: 1,
          bucketGrouping: true,
          features: { projectBoard: true },
        },
      },
    });

    render(<SettingsFeatures />);
    const toggle = screen.getByRole('switch', { name: /Project Board View|项目看板视图/i });
    expect(toggle).toHaveAttribute('data-state', 'unchecked');

    await userEvent.click(toggle);

    expect(usePreferencesStore.getState().features.projectBoard).toBe(true);
    await waitFor(() => {
      expect(putSpy).toHaveBeenCalledWith(
        '/users/me/preferences',
        { features: { projectBoard: true } },
        expect.anything(),
      );
    });
  });

  it('rolls back and shows error toast when saving fails (mobile layout)', async () => {
    vi.spyOn(apiClient, 'put').mockRejectedValue(new Error('offline'));

    render(
      <MobileSettingsHarness>
        <SettingsFeatures />
      </MobileSettingsHarness>,
    );
    const toggle = screen.getByRole('switch', { name: /Project Board View|项目看板视图/i });
    await userEvent.click(toggle);

    await waitFor(() => {
      expect(usePreferencesStore.getState().features.projectBoard).toBeUndefined();
      expect(toast.error).toHaveBeenCalled();
    });
  });
});
