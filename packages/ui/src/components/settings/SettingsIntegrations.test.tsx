import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatePatResponseDto, PatSummaryDto } from '@taskora/shared';

import SettingsIntegrations from './SettingsIntegrations';
import { MobileSettingsHarness } from '@/test/settingsNav';

const mocks = vi.hoisted(() => ({
  tokens: [] as PatSummaryDto[],
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  create: vi.fn(),
  revoke: vi.fn(),
}));

vi.mock('@taskora/api', async (importOriginal) => ({
  ...(await importOriginal()),
  usePersonalAccessTokens: () => ({
    data: mocks.tokens,
    isLoading: mocks.isLoading,
    isError: mocks.isError,
    refetch: mocks.refetch,
  }),
  useCreatePersonalAccessToken: () => ({ mutate: mocks.create, isPending: false }),
  useRevokePersonalAccessToken: () => ({ mutate: mocks.revoke, isPending: false }),
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function makeToken(overrides: Partial<PatSummaryDto> = {}): PatSummaryDto {
  return {
    id: 'pat-1',
    name: 'Claude Code',
    prefix: 'tsk_abcd1234',
    scope: 'write',
    expiresAt: null,
    lastUsedAt: '2026-12-15T08:00:00.000Z',
    revokedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('SettingsIntegrations', () => {
  beforeEach(() => {
    mocks.tokens = [];
    mocks.isLoading = false;
    mocks.isError = false;
    mocks.refetch.mockReset();
    mocks.create.mockReset();
    mocks.revoke.mockReset();
  });

  it('renders empty state and creates a token showing one-time plaintext banner', async () => {
    const created: CreatePatResponseDto = {
      ...makeToken({ id: 'pat-new', name: 'Cursor Agent', scope: 'read' }),
      token: 'tsk_secret_once_12345',
    };
    mocks.create.mockImplementation((_payload, opts: { onSuccess: (r: CreatePatResponseDto) => void }) =>
      opts.onSuccess(created),
    );

    const user = userEvent.setup();
    render(<SettingsIntegrations />);

    expect(document.querySelector('select')).toBeNull();
    expect(document.querySelector('input[type="radio"]')).toBeNull();
    expect(screen.getByText('No access tokens yet')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Create token' });
    expect(submit).toBeDisabled();

    await user.type(screen.getByLabelText('Token name'), 'Cursor Agent');
    await user.click(screen.getByRole('radio', { name: /Read only/i }));
    await user.click(submit);

    expect(mocks.create).toHaveBeenCalledWith(
      { name: 'Cursor Agent', scope: 'read', expiresAt: null },
      expect.anything(),
    );
    expect(screen.getByText('Copy your new token now')).toBeInTheDocument();
    expect(screen.getByText('tsk_secret_once_12345')).toBeInTheDocument();
    expect(screen.getAllByText(/\/api\/v1\/mcp/).length).toBeGreaterThanOrEqual(2);
  });

  it('renders loading and error states with retry', async () => {
    mocks.isLoading = true;
    const { rerender } = render(<SettingsIntegrations />);
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();

    mocks.isLoading = false;
    mocks.isError = true;
    rerender(<SettingsIntegrations />);
    expect(screen.getByText("Couldn't load access tokens")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it('lists active tokens and requires confirmation dialog before revoking', async () => {
    mocks.tokens = [
      makeToken({ id: 'pat-1', name: 'Claude Code', scope: 'write' }),
      makeToken({
        id: 'pat-2',
        name: 'Expired Script',
        scope: 'admin',
        expiresAt: '2020-01-01T00:00:00.000Z',
        lastUsedAt: null,
      }),
    ];
    mocks.revoke.mockImplementation((_id, opts: { onSuccess: () => void }) => opts.onSuccess());

    const user = userEvent.setup();
    render(<SettingsIntegrations />);

    expect(screen.getByText('Claude Code')).toBeInTheDocument();
    expect(screen.getByText('Expired Script')).toBeInTheDocument();
    expect(screen.getByText(/· Expired/)).toBeInTheDocument();

    const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' });
    await user.click(revokeButtons[0]);
    expect(mocks.revoke).not.toHaveBeenCalled();

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Revoke token' }));
    expect(mocks.revoke).toHaveBeenCalledWith('pat-1', expect.anything());
  });

  it('creates a token with custom expiration selected via Select primitive', async () => {
    const user = userEvent.setup();
    const before = Date.now();
    render(<SettingsIntegrations />);

    await user.type(screen.getByLabelText('Token name'), 'CI Runner');
    await user.click(screen.getByLabelText('Expiration'));
    await user.click(screen.getByRole('menuitemradio', { name: '30 days' }));
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    expect(mocks.create).toHaveBeenCalledTimes(1);
    const payload = mocks.create.mock.calls[0][0] as {
      name: string;
      scope: string;
      expiresAt: string | null;
    };
    expect(payload.name).toBe('CI Runner');
    expect(payload.scope).toBe('write');
    expect(payload.expiresAt).not.toBeNull();
    const diffDays = (new Date(payload.expiresAt!).getTime() - before) / (24 * 60 * 60 * 1000);
    expect(diffDays).toBeGreaterThan(29.9);
    expect(diffDays).toBeLessThan(30.1);
  });

  it('supports mobile navigation pages for scope and expiration without native controls', async () => {
    const user = userEvent.setup();
    const before = Date.now();
    render(
      <MobileSettingsHarness>
        <SettingsIntegrations />
      </MobileSettingsHarness>,
    );

    expect(document.querySelector('select')).toBeNull();
    expect(document.querySelector('input[type="radio"]')).toBeNull();

    await user.type(screen.getByLabelText('Token name'), 'Phone Agent');
    await user.click(screen.getByRole('button', { name: /Permission scope/i }));
    await user.click(screen.getByRole('radio', { name: /Read only/i }));

    await user.click(screen.getByRole('button', { name: /Expiration/i }));
    await user.click(screen.getByRole('radio', { name: '90 days' }));

    await user.click(screen.getByRole('button', { name: 'Create token' }));

    expect(mocks.create).toHaveBeenCalledTimes(1);
    const payload = mocks.create.mock.calls[0][0] as {
      name: string;
      scope: string;
      expiresAt: string | null;
    };
    expect(payload.name).toBe('Phone Agent');
    expect(payload.scope).toBe('read');
    expect(payload.expiresAt).not.toBeNull();
    const diffDays = (new Date(payload.expiresAt!).getTime() - before) / (24 * 60 * 60 * 1000);
    expect(diffDays).toBeGreaterThan(89.9);
    expect(diffDays).toBeLessThan(90.1);
  });
});
