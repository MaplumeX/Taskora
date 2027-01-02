import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import {
  createConversation,
  deleteConversation,
  getAgentConfig,
  listAgentModels,
  listConversationMessages,
  listConversations,
  listPendingApprovals,
  renameConversation,
  resolveApproval,
  sendConversationMessage,
  testAgentConfig,
  updateAgentConfig,
} from '@/api/agent.api';
import type {
  AgentApprovalDto,
  AgentUserEvent,
  ApprovalDecision,
  ConversationDto,
  ConversationMessageDto,
  TestAgentConfigDto,
  UpdateAgentConfigDto,
} from '@taskora/shared';

import { useAssistantUiStore } from '@/stores/assistantUi.store';
import { useAuthStore } from '@/stores/auth.store';
import {
  currentAgentCacheEpoch,
  deleteAgentConversationCache,
  lastConfirmedSeqOf,
  mergeAgentMessages,
  readAgentConfig,
  readAgentConversations,
  readAgentMessages,
  writeAgentConfig,
  writeAgentConversations,
  writeAgentMessages,
} from '@/utils/agentCacheDb';

import { areaKeys } from './useAreas';
import { feedKeys } from './useFeed';
import { projectHeadingKeys } from './useProjectHeadings';
import { projectKeys } from './useProjects';
import { tagKeys } from './useTags';
import { taskKeys } from './useTasks';

export const agentKeys = {
  all: ['agent'] as const,
  config: ['agent', 'config'] as const,
  models: ['agent', 'config', 'models'] as const,
  conversations: ['agent', 'conversations'] as const,
  messages: (conversationId: string) =>
    ['agent', 'conversations', conversationId, 'messages'] as const,
  approvals: (conversationId: string) =>
    ['agent', 'conversations', conversationId, 'approvals'] as const,
};

/**
 * Domain query families a mutating Assistant tool can dirty. Lists use the
 * plural key objects, detail queries the singular prefixes (`['project', id]`,
 * …). The agent writes through backend services directly, bypassing every
 * REST mutation hook, so these caches only stay fresh via explicit
 * invalidation.
 */
const domainQueryKeys: readonly (readonly unknown[])[] = [
  areaKeys.all,
  ['area'],
  projectKeys.all,
  ['project'],
  taskKeys.all,
  ['task'],
  tagKeys.all,
  ['tag'],
  projectHeadingKeys.all,
  feedKeys.all,
];

/**
 * Invalidate all domain caches after the Assistant changed data (SSE
 * `data_changed`). Refetches what is mounted; the rest is marked stale for
 * the next mount.
 */
export function invalidateDomainData(queryClient: QueryClient): void {
  for (const queryKey of domainQueryKeys) {
    void queryClient.invalidateQueries({ queryKey: [...queryKey] });
  }
}

function currentUserId(): string | null {
  return useAuthStore.getState().user?.id ?? null;
}

function sortConversationsByUpdatedDesc(list: readonly ConversationDto[]): ConversationDto[] {
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function upsertConversation(
  list: readonly ConversationDto[] | undefined,
  conversation: ConversationDto,
): ConversationDto[] {
  const without = (list ?? []).filter((c) => c.id !== conversation.id);
  return sortConversationsByUpdatedDesc([conversation, ...without]);
}

// ------------------------------------------------ IndexedDB warmup & signals

let unsubscribeWarmupAuth: (() => void) | null = null;
let warmedUserId: string | null = null;

/**
 * 登录态就绪后从本机 IndexedDB 异步水合对话列表、配置与上次活跃对话消息，
 * 零 HTTP 请求即可打破冷启动两段串行瀑布。
 */
// Hydrated entries are immediately marked stale (`invalidateQueries` with
// `refetchType: 'active'`) so `staleTime: Infinity` still triggers one silent
// incremental delta check when Assistant opens.
// See ADR 2027-01-02-agent-conversation-idb-cache-and-incremental-sync.
export async function warmupAgentCacheFromIdb(
  queryClient: QueryClient,
  userId: string,
): Promise<void> {
  const epoch = currentAgentCacheEpoch();
  const [conversations, config] = await Promise.all([
    readAgentConversations(userId),
    readAgentConfig(userId),
  ]);
  if (epoch !== currentAgentCacheEpoch() || currentUserId() !== userId) return;

  if (config !== undefined && queryClient.getQueryData(agentKeys.config) === undefined) {
    queryClient.setQueryData(agentKeys.config, config);
    void queryClient.invalidateQueries({
      queryKey: agentKeys.config,
      exact: true,
      refetchType: 'active',
    });
  }

  if (conversations !== undefined) {
    if (queryClient.getQueryData(agentKeys.conversations) === undefined) {
      queryClient.setQueryData(agentKeys.conversations, conversations);
      void queryClient.invalidateQueries({
        queryKey: agentKeys.conversations,
        exact: true,
        refetchType: 'active',
      });
    }

    const storedId = useAssistantUiStore.getState().activeConversationId;
    const active = conversations.find((c) => c.id === storedId) ?? conversations[0] ?? null;
    if (active) {
      const msgKey = agentKeys.messages(active.id);
      if (queryClient.getQueryData(msgKey) === undefined) {
        const cached = await readAgentMessages(userId, active.id);
        if (epoch !== currentAgentCacheEpoch() || currentUserId() !== userId) return;
        if (cached && queryClient.getQueryData(msgKey) === undefined) {
          queryClient.setQueryData(msgKey, cached.messages);
          void queryClient.invalidateQueries({
            queryKey: msgKey,
            exact: true,
            refetchType: 'active',
          });
        }
      }
    }
  }
}

/** App 入口安装一次：监听登录态变化并自动执行本地 IDB 预热（幂等）。 */
export function initAgentCacheWarmup(queryClient: QueryClient): void {
  if (unsubscribeWarmupAuth) return;

  const triggerIfNeeded = (userId: string | null) => {
    if (!userId) {
      warmedUserId = null;
      return;
    }
    if (warmedUserId === userId) return;
    warmedUserId = userId;
    void warmupAgentCacheFromIdb(queryClient, userId);
  };

  unsubscribeWarmupAuth = useAuthStore.subscribe((state) => {
    triggerIfNeeded(state.token && state.user ? state.user.id : null);
  });

  const auth = useAuthStore.getState();
  triggerIfNeeded(auth.token && auth.user ? auth.user.id : null);
}

/** 测试用：卸载预热监听并重置状态。 */
export function destroyAgentCacheWarmup(): void {
  unsubscribeWarmupAuth?.();
  unsubscribeWarmupAuth = null;
  warmedUserId = null;
}

/** 将主 Event Stream 推来的轻量 Assistant 信号精准落到内存缓存与 IndexedDB。 */
export function applyAgentUserEvent(queryClient: QueryClient, event: AgentUserEvent): void {
  const userId = currentUserId();
  const epoch = currentAgentCacheEpoch();

  switch (event.type) {
    case 'conversation_created':
    case 'conversation_updated': {
      const next = queryClient.setQueryData<ConversationDto[]>(
        agentKeys.conversations,
        (current) => upsertConversation(current, event.conversation),
      );
      if (userId && next) {
        void writeAgentConversations(userId, next, epoch);
      }
      break;
    }
    case 'conversation_deleted': {
      const { conversationId } = event;
      const next = queryClient.setQueryData<ConversationDto[]>(
        agentKeys.conversations,
        (current) => (current ? current.filter((c) => c.id !== conversationId) : current),
      );
      queryClient.removeQueries({ queryKey: agentKeys.messages(conversationId), exact: true });
      queryClient.removeQueries({ queryKey: agentKeys.approvals(conversationId), exact: true });
      if (userId) {
        if (next) void writeAgentConversations(userId, next, epoch);
        void deleteAgentConversationCache(userId, conversationId);
      }
      break;
    }
    case 'conversation_messages': {
      const { conversationId, latestSeq } = event;
      const msgKey = agentKeys.messages(conversationId);
      const cached = queryClient.getQueryData<ConversationMessageDto[]>(msgKey);
      if (!cached || lastConfirmedSeqOf(cached) < latestSeq) {
        void queryClient.invalidateQueries({ queryKey: msgKey, exact: true });
      }
      // If the conversation list doesn't know this id yet or order changed, refresh list quietly.
      const list = queryClient.getQueryData<ConversationDto[]>(agentKeys.conversations);
      if (list && !list.some((c) => c.id === conversationId)) {
        void queryClient.invalidateQueries({ queryKey: agentKeys.conversations, exact: true });
      }
      break;
    }
    case 'config_updated': {
      void queryClient.invalidateQueries({ queryKey: agentKeys.config, exact: true });
      break;
    }
  }
}

/**
 * Event Stream 断线重连或收到 `resync` 时触发精准增量校准：
 * 活跃查询立刻发轻量请求（消息走 `?afterSeq=`），非活跃查询仅标脏待下次打开时补增量，
 * 绝不清空已有缓存。
 */
export function reconcileAgentOnReconnect(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: agentKeys.all });
}

// ------------------------------------------------------------------- config

export function useAgentConfig() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: agentKeys.config,
    queryFn: async () => {
      const userId = currentUserId();
      const epoch = currentAgentCacheEpoch();
      if (userId && queryClient.getQueryData(agentKeys.config) === undefined) {
        const cached = await readAgentConfig(userId);
        if (
          cached !== undefined &&
          epoch === currentAgentCacheEpoch() &&
          currentUserId() === userId &&
          queryClient.getQueryData(agentKeys.config) === undefined
        ) {
          queryClient.setQueryData(agentKeys.config, cached);
        }
      }
      const fresh = await getAgentConfig();
      if (userId && currentUserId() === userId) {
        void writeAgentConfig(userId, fresh, epoch);
      }
      return fresh;
    },
    gcTime: Infinity,
    staleTime: Infinity,
  });
}

export function useUpdateAgentConfig() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateAgentConfigDto) => updateAgentConfig(data),
    onSuccess: (config) => {
      queryClient.setQueryData(agentKeys.config, config);
      const userId = currentUserId();
      if (userId) {
        void writeAgentConfig(userId, config, currentAgentCacheEpoch());
      }
    },
  });
}

export function useTestAgentConfig() {
  return useMutation({
    mutationFn: (data: TestAgentConfigDto) => testAgentConfig(data),
  });
}

/** Model ids available on the configured endpoint (composer picker). */
export function useAgentModels(enabled: boolean) {
  return useQuery({
    queryKey: agentKeys.models,
    queryFn: listAgentModels,
    enabled,
    staleTime: 5 * 60_000,
  });
}

// ------------------------------------------------------------ conversations

export function useConversations() {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: agentKeys.conversations,
    queryFn: async () => {
      const userId = currentUserId();
      const epoch = currentAgentCacheEpoch();
      if (userId && queryClient.getQueryData(agentKeys.conversations) === undefined) {
        const cached = await readAgentConversations(userId);
        if (
          cached !== undefined &&
          epoch === currentAgentCacheEpoch() &&
          currentUserId() === userId &&
          queryClient.getQueryData(agentKeys.conversations) === undefined
        ) {
          queryClient.setQueryData(agentKeys.conversations, cached);
        }
      }
      const fresh = await listConversations();
      if (userId && currentUserId() === userId) {
        void writeAgentConversations(userId, fresh, epoch);
      }
      return fresh;
    },
    // Session retention + IDB cache + Event Stream push; reverting to default
    // 5-min gcTime / 30s staleTime reintroduces panel-reopen reloads.
    // See ADR 2027-01-02-agent-conversation-idb-cache-and-incremental-sync.
    gcTime: Infinity,
    staleTime: Infinity,
  });
}

/**
 * The Conversation shown by both Assistant views (panel and `/agent`): the
 * stored choice while it is still in the list, else the most recent one
 * (list is updatedAt-desc). Derived, so a deleted choice falls back without
 * an effect and both views always agree.
 */
export function useActiveConversation() {
  const query = useConversations();
  const conversations = query.data ?? [];
  const storedId = useAssistantUiStore((s) => s.activeConversationId);
  const setActiveId = useAssistantUiStore((s) => s.setActiveConversationId);
  const active = conversations.find((c) => c.id === storedId) ?? conversations[0] ?? null;
  return {
    conversations,
    isLoading: query.isLoading,
    active,
    activeId: active?.id ?? null,
    setActiveId,
  };
}

export function useCreateConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title?: string) => createConversation(title),
    onSuccess: (conversation) => {
      // Optimistically prepend so callers switching to the new conversation
      // immediately resolve it in useActiveConversation without waiting.
      const next = queryClient.setQueryData<ConversationDto[]>(
        agentKeys.conversations,
        (current) => upsertConversation(current, conversation),
      );
      const userId = currentUserId();
      if (userId && next) {
        void writeAgentConversations(userId, next, currentAgentCacheEpoch());
      }
      return conversation;
    },
  });
}

export function useRenameConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => renameConversation(id, title),
    onSuccess: (conversation) => {
      const next = queryClient.setQueryData<ConversationDto[]>(
        agentKeys.conversations,
        (current) => upsertConversation(current, conversation),
      );
      const userId = currentUserId();
      if (userId && next) {
        void writeAgentConversations(userId, next, currentAgentCacheEpoch());
      }
    },
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteConversation(id),
    onSuccess: (_result, id) => {
      const next = queryClient.setQueryData<ConversationDto[]>(
        agentKeys.conversations,
        (current) => (current ? current.filter((c) => c.id !== id) : current),
      );
      queryClient.removeQueries({ queryKey: agentKeys.messages(id), exact: true });
      queryClient.removeQueries({ queryKey: agentKeys.approvals(id), exact: true });
      const userId = currentUserId();
      if (userId) {
        if (next) void writeAgentConversations(userId, next, currentAgentCacheEpoch());
        void deleteAgentConversationCache(userId, id);
      }
    },
  });
}

export function useConversationMessages(conversationId: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: agentKeys.messages(conversationId ?? 'none'),
    queryFn: async () => {
      const id = conversationId!;
      const key = agentKeys.messages(id);
      const userId = currentUserId();
      const epoch = currentAgentCacheEpoch();

      // 1. Resolve current confirmed cursor from memory, falling back to IDB on cold miss.
      let base = queryClient.getQueryData<ConversationMessageDto[]>(key);
      if (base === undefined && userId) {
        const cached = await readAgentMessages(userId, id);
        if (
          cached &&
          epoch === currentAgentCacheEpoch() &&
          currentUserId() === userId &&
          queryClient.getQueryData(key) === undefined
        ) {
          queryClient.setQueryData(key, cached.messages);
          base = cached.messages;
        }
      }

      const lastSeq = base ? lastConfirmedSeqOf(base) : -1;
      const afterSeq = lastSeq >= 0 ? lastSeq : undefined;

      // 2. Fetch only durable rows newer than lastConfirmedSeq (full list when none cached).
      const delta = await listConversationMessages(id, afterSeq);

      // 3. Re-read live memory right before merging so in-flight local-*/live-* items survive.
      const latestInMemory = queryClient.getQueryData<ConversationMessageDto[]>(key) ?? base;
      const merged = mergeAgentMessages(latestInMemory, delta);

      if (userId && currentUserId() === userId && (delta.length > 0 || base === undefined)) {
        void writeAgentMessages(userId, id, merged, epoch);
      }
      return merged;
    },
    enabled: Boolean(conversationId),
    // Incremental `?afterSeq=` + IDB + Event Stream signals keep messages current;
    // disabling GC prevents 5-minute eviction when switching conversations or closing the panel.
    // See ADR 2027-01-02-agent-conversation-idb-cache-and-incremental-sync.
    gcTime: Infinity,
    staleTime: Infinity,
  });
}

export function useSendConversationMessage(conversationId: string | null) {
  return useMutation({
    mutationFn: (content: string) => sendConversationMessage(conversationId!, content),
    // No cache write: the reply arrives over SSE and message_end events are
    // reconciled into the query cache by the SSE provider.
  });
}

// ---------------------------------------------------------------- approvals

export function usePendingApprovals(conversationId: string | null) {
  return useQuery({
    queryKey: agentKeys.approvals(conversationId ?? 'none'),
    queryFn: () => listPendingApprovals(conversationId!),
    enabled: Boolean(conversationId),
    gcTime: Infinity,
    staleTime: Infinity,
  });
}

export function useResolveApproval(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      approvalId,
      decision,
    }: {
      approvalId: string;
      decision: ApprovalDecision;
    }) => resolveApproval(conversationId, approvalId, decision),
    onSuccess: (approval) => {
      void queryClient.setQueryData<AgentApprovalDto[]>(
        agentKeys.approvals(conversationId),
        (current) => (current ?? []).map((a) => (a.id === approval.id ? approval : a)),
      );
    },
  });
}
