import { QueryClient } from '@tanstack/react-query';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversationDto, ConversationMessageDto, EventStreamFrame } from '@taskora/shared';

import {
  destroyEventStream,
  initEventStream,
  onRemoteChangeEvent,
  setEventStreamCacheSurgery,
} from '@/events/event-stream-client';
import { agentKeys } from '@/hooks/useAgent';
import { useAuthStore } from '@/stores/auth.store';
import { setAgentCacheIndexedDbForTest } from '@/utils/agentCacheDb';

function sseResponse(frames: EventStreamFrame[], keepOpen = true): Response {
  const encoder = new TextEncoder();
  const payload = frames
    .map((frame) => `event: ${frame.type}\ndata: ${JSON.stringify(frame)}\n\n`)
    .join('');

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      if (!keepOpen) controller.close();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Event Stream agent frames', () => {
  beforeEach(() => {
    setAgentCacheIndexedDbForTest(null);
    useAuthStore.setState({
      token: 'tok',
      user: { id: 'u1', email: 'a@b.com', displayName: null, avatarUrl: null } as never,
    });
  });

  afterEach(() => {
    destroyEventStream();
    setEventStreamCacheSurgery(true);
    setAgentCacheIndexedDbForTest(undefined);
    useAuthStore.setState({ token: null, user: null });
    vi.restoreAllMocks();
  });

  it('applies agent frames even with cacheSurgery disabled and without triggering remoteChangeListener', async () => {
    const conv: ConversationDto = {
      id: 'c2',
      title: 'From Phone',
      createdAt: '2027-01-02T00:00:00.000Z',
      updatedAt: '2027-01-02T00:00:00.000Z',
    };
    const msg: ConversationMessageDto = {
      id: 'm0',
      seq: 0,
      message: { role: 'user', content: 'hi' },
      createdAt: '2027-01-02T00:00:00.000Z',
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse([
        { type: 'hello', seq: 10 },
        { type: 'agent', event: { type: 'conversation_created', conversation: conv } },
        { type: 'agent', event: { type: 'conversation_messages', conversationId: 'c1', latestSeq: 2 } },
      ]),
    );

    const queryClient = new QueryClient();
    queryClient.setQueryData(agentKeys.conversations, []);
    queryClient.setQueryData(agentKeys.messages('c1'), [msg]);

    // Local-first Engine mode disables task cache surgery.
    setEventStreamCacheSurgery(false);
    const remoteChange = vi.fn();
    const unsub = onRemoteChangeEvent(remoteChange);

    initEventStream(queryClient);

    await waitFor(() => {
      expect(queryClient.getQueryData(agentKeys.conversations)).toEqual([conv]);
      expect(queryClient.getQueryState(agentKeys.messages('c1'))?.isInvalidated).toBe(true);
    });
    expect(remoteChange).not.toHaveBeenCalled();
    unsub();
  });

  it('does not invalidate agent caches on task ChangeEvent seq gaps', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse([
        { type: 'hello', seq: 10 },
        // seq 12 jumps past 11 → task gap
        {
          type: 'change',
          event: { seq: 12, entity: 'task', action: 'deleted', id: 't1' },
        },
      ]),
    );

    const queryClient = new QueryClient();
    queryClient.setQueryData(['tasks'], []);
    queryClient.setQueryData(agentKeys.conversations, []);
    queryClient.setQueryData(agentKeys.messages('c1'), []);

    initEventStream(queryClient);

    await waitFor(() => {
      expect(queryClient.getQueryState(['tasks'])?.isInvalidated).toBe(true);
    });
    expect(queryClient.getQueryState(agentKeys.conversations)?.isInvalidated).toBe(false);
    expect(queryClient.getQueryState(agentKeys.messages('c1'))?.isInvalidated).toBe(false);
  });

  it('reconciles agent caches on Event Stream resync', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      sseResponse([{ type: 'hello', seq: 100 }, { type: 'resync' }]),
    );

    const queryClient = new QueryClient();
    queryClient.setQueryData(agentKeys.conversations, []);
    queryClient.setQueryData(agentKeys.messages('c1'), []);

    initEventStream(queryClient);

    await waitFor(() => {
      expect(queryClient.getQueryState(agentKeys.conversations)?.isInvalidated).toBe(true);
      expect(queryClient.getQueryState(agentKeys.messages('c1'))?.isInvalidated).toBe(true);
    });
  });
});
