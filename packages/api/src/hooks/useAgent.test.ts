import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AgentConfigResponseDto,
  ConversationDto,
  ConversationMessageDto,
} from '@taskora/shared';

import * as agentApi from '@/api/agent.api';
import { useAssistantUiStore } from '@/stores/assistantUi.store';
import { useAuthStore } from '@/stores/auth.store';
import {
  clearAgentCache,
  readAgentMessages,
  setAgentCacheIndexedDbForTest,
  writeAgentConfig,
  writeAgentConversations,
  writeAgentMessages,
} from '@/utils/agentCacheDb';
import {
  agentKeys,
  applyAgentUserEvent,
  destroyAgentCacheWarmup,
  initAgentCacheWarmup,
  invalidateDomainData,
  useConversationMessages,
  warmupAgentCacheFromIdb,
} from './useAgent';

function createFakeIndexedDb(): IDBFactory {
  const stores = new Map<
    string,
    { keyPath: string; rows: Map<string, Record<string, unknown>>; indexes: Map<string, string> }
  >();

  function makeRequest<T>(runner: () => T): IDBRequest<T> {
    const req = {} as IDBRequest<T>;
    queueMicrotask(() => {
      try {
        (req as { result: T }).result = runner();
        req.onsuccess?.(new Event('success'));
      } catch (error) {
        (req as { error: DOMException }).error = error as DOMException;
        req.onerror?.(new Event('error'));
      }
    });
    return req;
  }

  function makeStoreApi(name: string) {
    const store = stores.get(name)!;
    return {
      get: (key: string) => makeRequest(() => store.rows.get(key)),
      put: (value: Record<string, unknown>) =>
        makeRequest(() => {
          const key = String(value[store.keyPath]);
          store.rows.set(key, structuredClone(value));
          return key;
        }),
      delete: (key: string) =>
        makeRequest(() => {
          store.rows.delete(key);
        }),
      clear: () =>
        makeRequest(() => {
          store.rows.clear();
        }),
      createIndex: (indexName: string, field: string) => {
        store.indexes.set(indexName, field);
      },
      index: (indexName: string) => {
        const field = store.indexes.get(indexName)!;
        return {
          getAll: (query: unknown) =>
            makeRequest(() =>
              [...store.rows.values()]
                .filter((row) => row[field] === query)
                .map((row) => structuredClone(row)),
            ),
        };
      },
    };
  }

  const db = {
    objectStoreNames: { contains: (name: string) => stores.has(name) },
    createObjectStore: (name: string, options: { keyPath: string }) => {
      stores.set(name, { keyPath: options.keyPath, rows: new Map(), indexes: new Map() });
      return makeStoreApi(name);
    },
    transaction: () => {
      const tx = {
        objectStore: (name: string) => makeStoreApi(name),
        oncomplete: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onabort: null as (() => void) | null,
      };
      setTimeout(() => tx.oncomplete?.(), 0);
      return tx;
    },
    close: () => undefined,
  };

  return {
    open: () => {
      const req = { result: db } as unknown as IDBOpenDBRequest;
      queueMicrotask(() => {
        req.onupgradeneeded?.(new Event('upgradeneeded') as IDBVersionChangeEvent);
        req.onsuccess?.(new Event('success'));
      });
      return req;
    },
  } as unknown as IDBFactory;
}

function makeConversation(
  id: string,
  title: string | null = id,
  updatedAt = '2027-01-02T00:00:00.000Z',
): ConversationDto {
  return { id, title, createdAt: '2027-01-02T00:00:00.000Z', updatedAt };
}

function makeMessage(id: string, seq: number, text = `m-${seq}`): ConversationMessageDto {
  return {
    id,
    seq,
    message: { role: seq % 2 === 0 ? 'user' : 'assistant', content: text },
    createdAt: '2027-01-02T00:00:00.000Z',
  };
}

const SAMPLE_CONFIG: AgentConfigResponseDto = {
  configured: true,
  provider: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  modelId: 'gpt-4o-mini',
  apiKeyMasked: '••••1234',
  thinkingLevel: 'off',
};

describe('invalidateDomainData', () => {
  it('invalidates every domain cache (lists and details)', () => {
    const queryClient = new QueryClient();
    const domainKeys: (readonly unknown[])[] = [
      ['areas'],
      ['area', 'a1'],
      ['projects'],
      ['project', 'p1'],
      ['tasks'],
      ['task', 't1'],
      ['tags'],
      ['tag', 'g1'],
      ['project-headings'],
      ['feed', 'today'],
    ];
    for (const key of domainKeys) {
      queryClient.setQueryData(key, {});
    }

    invalidateDomainData(queryClient);

    for (const key of domainKeys) {
      expect(queryClient.getQueryState(key)?.isInvalidated, `key ${JSON.stringify(key)}`).toBe(
        true,
      );
    }
  });

  it('leaves non-domain caches (assistant, users) untouched', () => {
    const queryClient = new QueryClient();
    const otherKeys: (readonly unknown[])[] = [
      agentKeys.config,
      agentKeys.conversations,
      agentKeys.messages('c1'),
      ['users'],
    ];
    for (const key of otherKeys) {
      queryClient.setQueryData(key, {});
    }

    invalidateDomainData(queryClient);

    for (const key of otherKeys) {
      expect(queryClient.getQueryState(key)?.isInvalidated, `key ${JSON.stringify(key)}`).toBe(
        false,
      );
    }
  });
});

describe('useConversationMessages incremental sync & IndexedDB cache', () => {
  beforeEach(() => {
    setAgentCacheIndexedDbForTest(createFakeIndexedDb());
    useAuthStore.setState({
      token: 'tok',
      user: { id: 'u1', email: 'a@b.com', displayName: null, avatarUrl: null } as never,
    });
    useAssistantUiStore.setState({ activeConversationId: null });
  });

  afterEach(async () => {
    destroyAgentCacheWarmup();
    vi.restoreAllMocks();
    await clearAgentCache();
    setAgentCacheIndexedDbForTest(undefined);
    useAuthStore.setState({ token: null, user: null });
  });

  it('hydrates from IndexedDB on cold miss, fetches only afterSeq delta, and retains memory across unmount', async () => {
    await writeAgentMessages('u1', 'c1', [makeMessage('m0', 0), makeMessage('m1', 1)]);

    const listSpy = vi
      .spyOn(agentApi, 'listConversationMessages')
      .mockResolvedValueOnce([makeMessage('m2', 2)]);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const view = renderHook(() => useConversationMessages('c1'), { wrapper });

    await waitFor(() => {
      expect(view.result.current.data?.map((m) => m.id)).toEqual(['m0', 'm1', 'm2']);
    });
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenCalledWith('c1', 1);

    // Persisted merged messages to IDB.
    await waitFor(async () => {
      const persisted = await readAgentMessages('u1', 'c1');
      expect(persisted?.lastConfirmedSeq).toBe(2);
    });

    // Unmount and remount: memory cache stays fresh (staleTime: Infinity, gcTime: Infinity).
    view.unmount();
    const reopened = renderHook(() => useConversationMessages('c1'), { wrapper });
    expect(reopened.result.current.data?.map((m) => m.id)).toEqual(['m0', 'm1', 'm2']);
    expect(listSpy).toHaveBeenCalledTimes(1);
  });

  it('merges incremental delta after invalidation and supersedes optimistic local-*/live-* items', async () => {
    const listSpy = vi
      .spyOn(agentApi, 'listConversationMessages')
      .mockResolvedValueOnce([makeMessage('m0', 0), makeMessage('m1', 1)])
      .mockResolvedValueOnce([makeMessage('m2', 2), makeMessage('m3', 3)]);

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children);

    const view = renderHook(() => useConversationMessages('c1'), { wrapper });
    await waitFor(() => {
      expect(view.result.current.data?.map((m) => m.id)).toEqual(['m0', 'm1']);
    });
    expect(listSpy).toHaveBeenNthCalledWith(1, 'c1', undefined);

    // Simulate optimistic send + SSE message_end before agent_end reconciliation.
    queryClient.setQueryData<ConversationMessageDto[]>(agentKeys.messages('c1'), (cur) => [
      ...(cur ?? []),
      makeMessage('local-100', 2),
      makeMessage('live-3', 3),
    ]);

    await queryClient.invalidateQueries({ queryKey: agentKeys.messages('c1') });

    await waitFor(() => {
      expect(view.result.current.data?.map((m) => m.id)).toEqual(['m0', 'm1', 'm2', 'm3']);
    });
    expect(listSpy).toHaveBeenNthCalledWith(2, 'c1', 1);
  });

  it('warms up conversations, config, and active conversation messages from IDB with zero HTTP calls', async () => {
    const convs = [makeConversation('c2', 'Latest'), makeConversation('c1', 'Pinned')];
    await writeAgentConversations('u1', convs);
    await writeAgentConfig('u1', SAMPLE_CONFIG);
    await writeAgentMessages('u1', 'c1', [makeMessage('m0', 0)]);
    useAssistantUiStore.setState({ activeConversationId: 'c1' });

    const listConvsSpy = vi.spyOn(agentApi, 'listConversations');
    const listMsgsSpy = vi.spyOn(agentApi, 'listConversationMessages');

    const queryClient = new QueryClient();
    await warmupAgentCacheFromIdb(queryClient, 'u1');

    expect(queryClient.getQueryData(agentKeys.conversations)).toEqual(convs);
    expect(queryClient.getQueryData(agentKeys.config)).toEqual(SAMPLE_CONFIG);
    expect(queryClient.getQueryData(agentKeys.messages('c1'))).toEqual([makeMessage('m0', 0)]);
    // Marked invalidated so opening Assistant still runs one silent incremental delta check.
    expect(queryClient.getQueryState(agentKeys.conversations)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(agentKeys.messages('c1'))?.isInvalidated).toBe(true);
    expect(listConvsSpy).not.toHaveBeenCalled();
    expect(listMsgsSpy).not.toHaveBeenCalled();
  });

  it('initAgentCacheWarmup triggers automatically when auth store has a logged-in user', async () => {
    await writeAgentConversations('u1', [makeConversation('c1', 'Booted')]);
    const queryClient = new QueryClient();
    initAgentCacheWarmup(queryClient);

    await waitFor(() => {
      expect(queryClient.getQueryData(agentKeys.conversations)).toEqual([
        makeConversation('c1', 'Booted'),
      ]);
    });
  });

  it('applies lightweight Event Stream AgentUserEvents directly to cache and IDB', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(agentKeys.conversations, [
      makeConversation('c1', 'Old', '2027-01-01T00:00:00.000Z'),
    ]);
    queryClient.setQueryData(agentKeys.messages('c1'), [makeMessage('m0', 0), makeMessage('m1', 1)]);
    queryClient.setQueryData(agentKeys.config, SAMPLE_CONFIG);

    // Created conversation prepends sorted by updatedAt desc.
    applyAgentUserEvent(queryClient, {
      type: 'conversation_created',
      conversation: makeConversation('c2', 'New', '2027-01-02T00:00:00.000Z'),
    });
    expect(
      queryClient.getQueryData<ConversationDto[]>(agentKeys.conversations)?.map((c) => c.id),
    ).toEqual(['c2', 'c1']);

    // Already caught up (latestSeq <= 1): does not invalidate c1 messages.
    applyAgentUserEvent(queryClient, {
      type: 'conversation_messages',
      conversationId: 'c1',
      latestSeq: 1,
    });
    expect(queryClient.getQueryState(agentKeys.messages('c1'))?.isInvalidated).toBe(false);

    // Newer seq arrived on another device: marks c1 messages stale for `?afterSeq=1`.
    applyAgentUserEvent(queryClient, {
      type: 'conversation_messages',
      conversationId: 'c1',
      latestSeq: 3,
    });
    expect(queryClient.getQueryState(agentKeys.messages('c1'))?.isInvalidated).toBe(true);

    // Config update invalidates config only.
    applyAgentUserEvent(queryClient, { type: 'config_updated' });
    expect(queryClient.getQueryState(agentKeys.config)?.isInvalidated).toBe(true);

    // Delete removes conversation from list, drops message query, and deletes IDB entry.
    await writeAgentMessages('u1', 'c1', [makeMessage('m0', 0)]);
    applyAgentUserEvent(queryClient, { type: 'conversation_deleted', conversationId: 'c1' });
    expect(
      queryClient.getQueryData<ConversationDto[]>(agentKeys.conversations)?.map((c) => c.id),
    ).toEqual(['c2']);
    expect(queryClient.getQueryData(agentKeys.messages('c1'))).toBeUndefined();
    await waitFor(async () => {
      expect(await readAgentMessages('u1', 'c1')).toBeUndefined();
    });
  });
});
