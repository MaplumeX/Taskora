import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AgentUserEvent, ConversationDto } from '@taskora/shared';

import { AgentConversationsController } from '../../src/agent/agent.controller';
import { AgentConfigController } from '../../src/agent/byok/agent-config.controller';
import { ConversationsService } from '../../src/agent/conversations.service';
import { ChangeEventHub } from '../../src/events/change-event-hub.service';

const USER = 'user-1';

function makeConversation(id: string, title: string | null = 'Chat'): ConversationDto {
  return {
    id,
    title,
    createdAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
  };
}

describe('ConversationsService.listMessages (afterSeq)', () => {
  it('queries all messages when afterSeq is omitted', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'c1' });
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'm0',
        seq: 0,
        message: { role: 'user', content: 'hi' },
        createdAt: new Date('2027-01-02T00:00:00.000Z'),
      },
    ]);
    const service = new ConversationsService({
      conversation: { findFirst },
      conversationMessage: { findMany },
    } as never);

    const rows = await service.listMessages(USER, 'c1');
    expect(rows).toHaveLength(1);
    expect(findMany).toHaveBeenCalledWith({
      where: { conversationId: 'c1' },
      orderBy: { seq: 'asc' },
    });
  });

  it('filters seq > afterSeq when afterSeq is provided (including 0)', async () => {
    const findFirst = vi.fn().mockResolvedValue({ id: 'c1' });
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'm1',
        seq: 1,
        message: { role: 'assistant', content: 'hello' },
        createdAt: new Date('2027-01-02T00:00:01.000Z'),
      },
    ]);
    const service = new ConversationsService({
      conversation: { findFirst },
      conversationMessage: { findMany },
    } as never);

    const rows = await service.listMessages(USER, 'c1', 0);
    expect(rows.map((r) => r.seq)).toEqual([1]);
    expect(findMany).toHaveBeenCalledWith({
      where: { conversationId: 'c1', seq: { gt: 0 } },
      orderBy: { seq: 'asc' },
    });
  });
});

describe('AgentConversationsController & AgentConfigController signals', () => {
  function setup() {
    const changeEvents = new ChangeEventHub();
    const emitted: AgentUserEvent[] = [];
    changeEvents.subscribe(
      USER,
      undefined,
      () => {},
      (event) => emitted.push(event),
    );

    const conversations = {
      list: vi.fn(),
      create: vi.fn(async (_u: string, title?: string) => makeConversation('c1', title ?? null)),
      rename: vi.fn(async (_u: string, id: string, title: string) => makeConversation(id, title)),
      delete: vi.fn(async () => {}),
      listMessages: vi.fn(async () => []),
    };
    const runtime = {
      destroyConversation: vi.fn(async () => {}),
      resetForUser: vi.fn(),
    };
    const controller = new AgentConversationsController(
      conversations as never,
      runtime as never,
      {} as never,
      {} as never,
      changeEvents,
    );
    const configService = {
      updateConfig: vi.fn(async () => ({
        configured: true,
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        modelId: 'gpt-4o-mini',
        apiKeyMasked: '••••1234',
        thinkingLevel: 'off',
      })),
    };
    const configController = new AgentConfigController(
      configService as never,
      runtime as never,
      changeEvents,
    );

    return { controller, configController, conversations, emitted };
  }

  it('validates afterSeq query parameter and forwards parsed values', async () => {
    const { controller, conversations } = setup();
    const req = { user: { id: USER } };

    await controller.listMessages(req, 'c1', undefined);
    expect(conversations.listMessages).toHaveBeenLastCalledWith(USER, 'c1', undefined);

    await controller.listMessages(req, 'c1', '');
    expect(conversations.listMessages).toHaveBeenLastCalledWith(USER, 'c1', undefined);

    await controller.listMessages(req, 'c1', '0');
    expect(conversations.listMessages).toHaveBeenLastCalledWith(USER, 'c1', 0);

    await controller.listMessages(req, 'c1', '42');
    expect(conversations.listMessages).toHaveBeenLastCalledWith(USER, 'c1', 42);

    for (const invalid of ['-1', '1.5', 'abc', '99999999999999999999']) {
      expect(() => controller.listMessages(req, 'c1', invalid)).toThrow(BadRequestException);
    }
  });

  it('emits lightweight Event Stream signals on create, rename, delete, and config update', async () => {
    const { controller, configController, emitted } = setup();
    const req = { user: { id: USER } };

    const created = await controller.create(req, { title: 'Plan' });
    const renamed = await controller.rename(req, 'c1', { title: 'Plan v2' });
    await controller.remove(req, 'c1');
    await configController.updateConfig(req, { modelId: 'gpt-4o-mini' });

    expect(emitted).toEqual([
      { type: 'conversation_created', conversation: created },
      { type: 'conversation_updated', conversation: renamed },
      { type: 'conversation_deleted', conversationId: 'c1' },
      { type: 'config_updated' },
    ]);
  });
});
