import type {
  AgentConfigResponseDto,
  ConversationDto,
  ConversationMessageDto,
} from '@taskora/shared';

/**
 * Assistant 对话的本机可丢弃 IndexedDB 缓存（按 userId 隔离）：不进 Local Replica、
 * 不走 LWW 同步协议，仅承接冷启动/切对话秒开与 `?afterSeq=` 增量拉取游标。
 */
// IndexedDB writes are async; guard every write with `cacheEpoch` so a request
// started before logout/401 cannot resurrect stale account data after clear().
// See ADR 2027-01-02-agent-conversation-idb-cache-and-incremental-sync.

const DB_NAME = 'taskora-agent-cache';
const DB_VERSION = 1;
const STORE_META = 'meta';
const STORE_MESSAGES = 'messages';
const INDEX_BY_USER = 'byUser';

export const AGENT_CACHE_MAX_CONVERSATIONS = 50;

export interface AgentMessagesCacheEntry {
  messages: ConversationMessageDto[];
  lastConfirmedSeq: number;
  lastAccessedAt: number;
}

interface MetaRecord {
  key: string;
  userId: string;
  kind: 'conversations' | 'config';
  value: ConversationDto[] | AgentConfigResponseDto;
  savedAt: number;
}

interface MessagesRecord {
  key: string;
  userId: string;
  conversationId: string;
  messages: ConversationMessageDto[];
  lastConfirmedSeq: number;
  lastAccessedAt: number;
  savedAt: number;
}

let cacheEpoch = 0;
let dbPromise: Promise<IDBDatabase | null> | null = null;
let idbFactoryOverride: IDBFactory | null | undefined;

/** 每次清空缓存时递增；用于阻止登出或 401 前发起的在途请求回写旧数据。 */
export function currentAgentCacheEpoch(): number {
  return cacheEpoch;
}

/** 仅测试用：注入自定义 IDBFactory（或 null 模拟不可用环境）并重置打开的连接。 */
export function setAgentCacheIndexedDbForTest(factory: IDBFactory | null | undefined): void {
  idbFactoryOverride = factory;
  if (dbPromise) {
    void dbPromise.then((db) => db?.close()).catch(() => undefined);
    dbPromise = null;
  }
}

/** 乐观气泡（local-*）与 SSE 实时行（live-*）未落库，绝不写进 IDB，也不推进 afterSeq。 */
export function isConfirmedServerMessage(message: ConversationMessageDto): boolean {
  return (
    typeof message.id === 'string' &&
    message.id.length > 0 &&
    !message.id.startsWith('local-') &&
    !message.id.startsWith('live-') &&
    typeof message.seq === 'number' &&
    Number.isInteger(message.seq) &&
    message.seq >= 0
  );
}

export function confirmedMessagesOf(
  messages: readonly ConversationMessageDto[],
): ConversationMessageDto[] {
  return messages.filter(isConfirmedServerMessage);
}

export function lastConfirmedSeqOf(messages: readonly ConversationMessageDto[]): number {
  let maxSeq = -1;
  for (const msg of messages) {
    if (isConfirmedServerMessage(msg) && msg.seq > maxSeq) {
      maxSeq = msg.seq;
    }
  }
  return maxSeq;
}

/**
 * 将 `?afterSeq=` 返回的服务端持久化行合并进现有列表：
 * - 已确认行按 `seq` 去重升序排列（新到行覆盖同 `seq`）；
 * - 未落库的乐观/实时占位行仅在 `seq > maxConfirmedSeq` 时保留，一旦被服务端行追上即自动替换。
 */
export function mergeAgentMessages(
  existing: readonly ConversationMessageDto[] | undefined,
  incoming: readonly ConversationMessageDto[],
): ConversationMessageDto[] {
  const bySeq = new Map<number, ConversationMessageDto>();
  const pending: ConversationMessageDto[] = [];

  for (const msg of existing ?? []) {
    if (isConfirmedServerMessage(msg)) {
      bySeq.set(msg.seq, msg);
    } else {
      pending.push(msg);
    }
  }

  for (const msg of incoming) {
    if (isConfirmedServerMessage(msg)) {
      bySeq.set(msg.seq, msg);
    }
  }

  const confirmed = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
  const maxConfirmedSeq = confirmed.length > 0 ? confirmed[confirmed.length - 1].seq : -1;
  const remainingPending = pending.filter((msg) => msg.seq > maxConfirmedSeq);
  return remainingPending.length > 0 ? [...confirmed, ...remainingPending] : confirmed;
}

function resolveIndexedDb(): IDBFactory | null {
  if (idbFactoryOverride !== undefined) return idbFactoryOverride;
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase | null> {
  const factory = resolveIndexedDb();
  if (!factory) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = factory.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
          const store = db.createObjectStore(STORE_MESSAGES, { keyPath: 'key' });
          store.createIndex(INDEX_BY_USER, 'userId', { unique: false });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function metaKey(userId: string, kind: 'conversations' | 'config'): string {
  return `${userId}:${kind}`;
}

function messagesKey(userId: string, conversationId: string): string {
  return `${userId}:${conversationId}`;
}

export async function readAgentConversations(
  userId: string,
): Promise<ConversationDto[] | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const record = (await requestToPromise(
      tx.objectStore(STORE_META).get(metaKey(userId, 'conversations')),
    )) as MetaRecord | undefined;
    if (!record || record.userId !== userId || !Array.isArray(record.value)) return undefined;
    return record.value as ConversationDto[];
  } catch {
    return undefined;
  }
}

export async function writeAgentConversations(
  userId: string,
  conversations: ConversationDto[],
  expectedEpoch?: number,
): Promise<void> {
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;
  const db = await openDb();
  if (!db) return;
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    const record: MetaRecord = {
      key: metaKey(userId, 'conversations'),
      userId,
      kind: 'conversations',
      value: conversations,
      savedAt: Date.now(),
    };
    tx.objectStore(STORE_META).put(record);
    await transactionDone(tx);
  } catch {
    // 隐私模式或配额异常时静默降级为内存缓存。
  }
}

export async function readAgentConfig(
  userId: string,
): Promise<AgentConfigResponseDto | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  try {
    const tx = db.transaction(STORE_META, 'readonly');
    const record = (await requestToPromise(
      tx.objectStore(STORE_META).get(metaKey(userId, 'config')),
    )) as MetaRecord | undefined;
    if (!record || record.userId !== userId || !record.value || Array.isArray(record.value)) {
      return undefined;
    }
    return record.value as AgentConfigResponseDto;
  } catch {
    return undefined;
  }
}

export async function writeAgentConfig(
  userId: string,
  config: AgentConfigResponseDto,
  expectedEpoch?: number,
): Promise<void> {
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;
  const db = await openDb();
  if (!db) return;
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;
  try {
    const tx = db.transaction(STORE_META, 'readwrite');
    const record: MetaRecord = {
      key: metaKey(userId, 'config'),
      userId,
      kind: 'config',
      value: config,
      savedAt: Date.now(),
    };
    tx.objectStore(STORE_META).put(record);
    await transactionDone(tx);
  } catch {
    // 静默降级为内存缓存。
  }
}

export async function readAgentMessages(
  userId: string,
  conversationId: string,
  now = Date.now(),
): Promise<AgentMessagesCacheEntry | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  try {
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    const store = tx.objectStore(STORE_MESSAGES);
    const record = (await requestToPromise(store.get(messagesKey(userId, conversationId)))) as
      | MessagesRecord
      | undefined;
    if (!record || record.userId !== userId || !Array.isArray(record.messages)) {
      return undefined;
    }
    const confirmed = confirmedMessagesOf(record.messages);
    const lastConfirmedSeq = lastConfirmedSeqOf(confirmed);
    const updated: MessagesRecord = {
      ...record,
      messages: confirmed,
      lastConfirmedSeq,
      lastAccessedAt: now,
    };
    store.put(updated);
    await transactionDone(tx);
    return {
      messages: confirmed,
      lastConfirmedSeq,
      lastAccessedAt: now,
    };
  } catch {
    return undefined;
  }
}

export async function writeAgentMessages(
  userId: string,
  conversationId: string,
  messages: readonly ConversationMessageDto[],
  expectedEpoch?: number,
  now = Date.now(),
): Promise<void> {
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;
  const db = await openDb();
  if (!db) return;
  if (expectedEpoch !== undefined && expectedEpoch !== cacheEpoch) return;

  const confirmed = confirmedMessagesOf(messages).sort((a, b) => a.seq - b.seq);
  const lastConfirmedSeq = lastConfirmedSeqOf(confirmed);
  try {
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    const store = tx.objectStore(STORE_MESSAGES);
    const record: MessagesRecord = {
      key: messagesKey(userId, conversationId),
      userId,
      conversationId,
      messages: confirmed,
      lastConfirmedSeq,
      lastAccessedAt: now,
      savedAt: now,
    };
    store.put(record);

    // Enforce per-user LRU cap (50 conversations) so long-term usage stays bounded.
    const index = store.index(INDEX_BY_USER);
    const allForUser = (await requestToPromise(index.getAll(userId))) as MessagesRecord[];
    if (allForUser.length > AGENT_CACHE_MAX_CONVERSATIONS) {
      allForUser.sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
      for (const victim of allForUser.slice(AGENT_CACHE_MAX_CONVERSATIONS)) {
        store.delete(victim.key);
      }
    }

    await transactionDone(tx);
  } catch {
    // 静默降级为内存缓存。
  }
}

export async function deleteAgentConversationCache(
  userId: string,
  conversationId: string,
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_MESSAGES, 'readwrite');
    tx.objectStore(STORE_MESSAGES).delete(messagesKey(userId, conversationId));
    await transactionDone(tx);
  } catch {
    // ignore storage errors
  }
}

/** 清空本机 Assistant IndexedDB 缓存（登出、401 时调用）。 */
export function clearAgentCache(): Promise<void> {
  cacheEpoch += 1;
  return (async () => {
    const db = await openDb();
    if (!db) return;
    try {
      const tx = db.transaction([STORE_META, STORE_MESSAGES], 'readwrite');
      tx.objectStore(STORE_META).clear();
      tx.objectStore(STORE_MESSAGES).clear();
      await transactionDone(tx);
    } catch {
      // ignore storage errors
    }
  })();
}
