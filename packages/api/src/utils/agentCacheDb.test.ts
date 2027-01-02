import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AgentConfigResponseDto,
  ConversationDto,
  ConversationMessageDto,
} from '@taskora/shared';

import { useAuthStore } from '@/stores/auth.store';
import {
  AGENT_CACHE_MAX_CONVERSATIONS,
  clearAgentCache,
  currentAgentCacheEpoch,
  deleteAgentConversationCache,
  lastConfirmedSeqOf,
  mergeAgentMessages,
  readAgentConfig,
  readAgentConversations,
  readAgentMessages,
  setAgentCacheIndexedDbForTest,
  writeAgentConfig,
  writeAgentConversations,
  writeAgentMessages,
} from './agentCacheDb';

/** Minimal in-memory IDBFactory shim covering open/upgrade/tx/get/put/delete/clear/index.getAll. */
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
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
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
      // Fire complete after microtasks triggered by store ops drain.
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

function makeConversation(id: string, title: string | null = id): ConversationDto {
  return {
    id,
    title,
    createdAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
  };
}

function makeMessage(id: string, seq: number, text = `msg-${seq}`): ConversationMessageDto {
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

describe('agentCacheDb', () => {
  beforeEach(() => {
    setAgentCacheIndexedDbForTest(createFakeIndexedDb());
  });

  afterEach(async () => {
    await clearAgentCache();
    setAgentCacheIndexedDbForTest(undefined);
  });

  it('stores and isolates conversations, config, and messages per userId', async () => {
    await writeAgentConversations('u1', [makeConversation('c1', 'First')]);
    await writeAgentConfig('u1', SAMPLE_CONFIG);
    await writeAgentMessages('u1', 'c1', [
      makeMessage('m0', 0),
      makeMessage('m1', 1),
      makeMessage('local-999', 2),
      makeMessage('live-3', 3),
    ]);

    expect(await readAgentConversations('u1')).toEqual([makeConversation('c1', 'First')]);
    expect(await readAgentConversations('u2')).toBeUndefined();
    expect(await readAgentConfig('u1')).toEqual(SAMPLE_CONFIG);
    expect(await readAgentConfig('u2')).toBeUndefined();

    // Optimistic local-* and SSE live-* placeholders are stripped before persisting.
    const cached = await readAgentMessages('u1', 'c1');
    expect(cached?.messages.map((m) => m.id)).toEqual(['m0', 'm1']);
    expect(cached?.lastConfirmedSeq).toBe(1);
    expect(await readAgentMessages('u2', 'c1')).toBeUndefined();
  });

  it('evicts least-recently-accessed conversations beyond the 50-conversation LRU cap', async () => {
    for (let i = 0; i < AGENT_CACHE_MAX_CONVERSATIONS + 5; i += 1) {
      await writeAgentMessages('u1', `c-${i}`, [makeMessage(`m-${i}`, 0)], undefined, 1000 + i);
    }

    // Oldest 5 (c-0..c-4) evicted; newest 50 (c-5..c-54) kept.
    expect(await readAgentMessages('u1', 'c-0')).toBeUndefined();
    expect(await readAgentMessages('u1', 'c-4')).toBeUndefined();
    expect((await readAgentMessages('u1', 'c-5'))?.messages).toHaveLength(1);
    expect((await readAgentMessages('u1', 'c-54'))?.messages).toHaveLength(1);

    // Reading c-5 bumps its lastAccessedAt, so writing one more evicts c-6 instead of c-5.
    await readAgentMessages('u1', 'c-5', 999_999);
    await writeAgentMessages('u1', 'c-new', [makeMessage('m-new', 0)], undefined, 2000);
    expect((await readAgentMessages('u1', 'c-5'))?.messages).toHaveLength(1);
    expect(await readAgentMessages('u1', 'c-6')).toBeUndefined();
  });

  it('deletes a single conversation entry and guards writes across clearAgentCache epochs', async () => {
    const epochBeforeClear = currentAgentCacheEpoch();
    await writeAgentMessages('u1', 'c1', [makeMessage('m0', 0)], epochBeforeClear);
    await deleteAgentConversationCache('u1', 'c1');
    expect(await readAgentMessages('u1', 'c1')).toBeUndefined();

    // Clearing via auth store invalidates stale in-flight writes.
    await writeAgentConversations('u1', [makeConversation('c2')], epochBeforeClear);
    await useAuthStore.getState().clear();
    expect(await readAgentConversations('u1')).toBeUndefined();

    await writeAgentConversations('u1', [makeConversation('stale')], epochBeforeClear);
    await writeAgentMessages('u1', 'c2', [makeMessage('stale-m', 0)], epochBeforeClear);
    expect(await readAgentConversations('u1')).toBeUndefined();
    expect(await readAgentMessages('u1', 'c2')).toBeUndefined();
  });

  it('degrades cleanly when IndexedDB is unavailable', async () => {
    setAgentCacheIndexedDbForTest(null);

    await expect(writeAgentConversations('u1', [makeConversation('c1')])).resolves.toBeUndefined();
    await expect(writeAgentConfig('u1', SAMPLE_CONFIG)).resolves.toBeUndefined();
    await expect(writeAgentMessages('u1', 'c1', [makeMessage('m0', 0)])).resolves.toBeUndefined();
    expect(await readAgentConversations('u1')).toBeUndefined();
    expect(await readAgentConfig('u1')).toBeUndefined();
    expect(await readAgentMessages('u1', 'c1')).toBeUndefined();
  });

  it('merges incremental server rows cleanly with optimistic and live placeholders', () => {
    const existing = [
      makeMessage('m0', 0),
      makeMessage('m1', 1),
      makeMessage('local-100', 2),
      makeMessage('live-3', 3),
    ];
    expect(lastConfirmedSeqOf(existing)).toBe(1);

    // Empty delta preserves in-flight pending items beyond confirmed seq.
    expect(mergeAgentMessages(existing, []).map((m) => m.id)).toEqual([
      'm0',
      'm1',
      'local-100',
      'live-3',
    ]);

    // Durable rows for seq 2 and 3 supersede local-100 and live-3.
    const merged = mergeAgentMessages(existing, [makeMessage('m2', 2), makeMessage('m3', 3)]);
    expect(merged.map((m) => m.id)).toEqual(['m0', 'm1', 'm2', 'm3']);
    expect(lastConfirmedSeqOf(merged)).toBe(3);
  });
});
