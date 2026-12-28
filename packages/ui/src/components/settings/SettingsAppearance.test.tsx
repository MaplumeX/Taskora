import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import SettingsAppearance from './SettingsAppearance';
import { MobileSettingsHarness } from '@/test/settingsNav';
import { useMobileLayoutStore, usePreferencesStore } from '@taskora/api';

const mutationMocks = vi.hoisted(() => ({
  updatePreferences: vi.fn(),
}));

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  useUpdatePreferences: () => ({
    mutate: mutationMocks.updatePreferences,
  }),
}));

/** Extract the onError callback captured by the mocked mutate call. */
function capturedOnError(): (() => void) | undefined {
  const call = mutationMocks.updatePreferences.mock.calls.at(-1);
  const options = call?.[1] as { onError?: () => void } | undefined;
  return options?.onError;
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <SettingsAppearance />
    </QueryClientProvider>,
  );
}

describe('SettingsAppearance rollback on save failure', () => {
  beforeEach(() => {
    mutationMocks.updatePreferences.mockReset();
    usePreferencesStore.setState({
      theme: 'system',
      language: 'en',
      weekStartsOn: 1,
      resolved: 'light',
    });
  });

  it('optimistically sets weekStartsOn and reverts on mutate error', async () => {
    renderPage();
    const before = usePreferencesStore.getState().weekStartsOn;
    const sunday = screen.getByRole('button', { name: /sunday/i });
    await userEvent.click(sunday);

    expect(usePreferencesStore.getState().weekStartsOn).toBe(0); // optimistic
    expect(mutationMocks.updatePreferences).toHaveBeenCalledWith(
      { weekStartsOn: 0 },
      expect.anything(),
    );

    capturedOnError()?.();
    expect(usePreferencesStore.getState().weekStartsOn).toBe(before); // rolled back
  });

  it('optimistically sets theme and reverts on mutate error', async () => {
    renderPage();
    const dark = screen.getByRole('button', { name: /^dark$/i });
    await userEvent.click(dark);

    expect(usePreferencesStore.getState().theme).toBe('dark');
    expect(mutationMocks.updatePreferences).toHaveBeenCalledWith(
      { theme: 'dark' },
      expect.anything(),
    );

    capturedOnError()?.();
    expect(usePreferencesStore.getState().theme).toBe('system');
  });

  it('optimistically sets language and reverts on mutate error', async () => {
    renderPage();
    const zh = screen.getByRole('button', { name: '中文' });
    await userEvent.click(zh);

    expect(usePreferencesStore.getState().language).toBe('zh');
    expect(mutationMocks.updatePreferences).toHaveBeenCalledWith(
      { language: 'zh' },
      expect.anything(),
    );

    capturedOnError()?.();
    expect(usePreferencesStore.getState().language).toBe('en');
  });

  it('keeps the selection when mutate succeeds (no rollback)', async () => {
    renderPage();
    const sunday = screen.getByRole('button', { name: /sunday/i });
    await userEvent.click(sunday);

    expect(usePreferencesStore.getState().weekStartsOn).toBe(0);
    expect(screen.queryByText(/mobile layout|移动端布局/i)).toBeNull();
  });
});

describe('SettingsAppearance — 窄屏 ✓ 选项组', () => {
  beforeEach(() => {
    mutationMocks.updatePreferences.mockReset();
    usePreferencesStore.setState({ theme: 'system', language: 'en', weekStartsOn: 1, resolved: 'light' });
    useMobileLayoutStore.setState({ mode: 'hub' });
  });

  it('选中主题后 ✓ 移到新选项并同步偏好', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MobileSettingsHarness>
          <SettingsAppearance />
        </MobileSettingsHarness>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('radio', { name: 'Dark' }));

    expect(screen.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'false');
    expect(mutationMocks.updatePreferences).toHaveBeenCalledWith({ theme: 'dark' }, expect.anything());
  });

  it('切换移动端布局仅更新本机 store，不发起偏好同步请求', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MobileSettingsHarness>
          <SettingsAppearance />
        </MobileSettingsHarness>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('radio', { name: /home hub|首页目录/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await user.click(screen.getByRole('radio', { name: /bottom tabs|底部标签栏/i }));

    expect(useMobileLayoutStore.getState().mode).toBe('tabs');
    expect(screen.getByRole('radio', { name: /bottom tabs|底部标签栏/i })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(mutationMocks.updatePreferences).not.toHaveBeenCalled();
  });
});
