import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationMessageDto } from '@taskora/shared';

import * as api from '@taskora/api';
import { agentKeys, i18n } from '@taskora/api';

import { AgentChatView } from './AgentChatView';
import { resetAgentStreams } from './useAgentStream';

vi.mock('@taskora/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@taskora/api')>();
  return {
    ...actual,
    subscribeAgentEvents: vi.fn(() => () => undefined),
    getAgentConfig: vi.fn(() => new Promise(() => {})),
    listPendingApprovals: vi.fn(() => Promise.resolve([])),
    listConversationMessages: vi.fn(),
  };
});

function renderChat(conversationId: string, queryClient: QueryClient) {
  return render(
    <QueryClientProvider client={queryClient}>
      <AgentChatView conversationId={conversationId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  void i18n.changeLanguage('en');
  vi.mocked(api.listConversationMessages).mockReset();
});

afterEach(() => {
  resetAgentStreams();
});

describe('AgentChatView loading & cached rendering', () => {
  it('shows a lightweight loading placeholder on cold miss while fetching uncached messages', () => {
    vi.mocked(api.listConversationMessages).mockImplementation(() => new Promise(() => {}));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    renderChat('c-cold', queryClient);

    expect(screen.getByRole('status', { name: 'Loading…' })).toBeInTheDocument();
  });

  it('renders cached messages immediately without showing a loading placeholder', () => {
    vi.mocked(api.listConversationMessages).mockImplementation(() => new Promise(() => {}));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const cached: ConversationMessageDto[] = [
      {
        id: 'm0',
        seq: 0,
        message: { role: 'user', content: 'Cached hello' },
        createdAt: '2027-01-02T00:00:00.000Z',
      },
    ];
    queryClient.setQueryData(agentKeys.messages('c-warm'), cached);
    // Simulate warm IDB cache marked invalidated for silent background delta check.
    void queryClient.invalidateQueries({
      queryKey: agentKeys.messages('c-warm'),
      exact: true,
      refetchType: 'none',
    });

    renderChat('c-warm', queryClient);

    expect(screen.getByText('Cached hello')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument();
  });

  it('hides the loading placeholder once an empty conversation finishes loading', async () => {
    vi.mocked(api.listConversationMessages).mockResolvedValueOnce([]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    renderChat('c-empty', queryClient);

    await vi.waitFor(() => {
      expect(screen.queryByRole('status', { name: 'Loading…' })).not.toBeInTheDocument();
    });
  });
});
