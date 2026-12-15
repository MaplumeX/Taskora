import 'reflect-metadata';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PatScope } from '@taskora/shared';

import { McpController } from '../src/mcp/mcp.controller';
import { McpService } from '../src/mcp/mcp.service';
import { AgentToolsService } from '../src/agent/tools/agent-tools';
import { FeedService } from '../src/feed/feed.service';
import { ReviewService } from '../src/review/review.service';
import { AuthService } from '../src/auth/auth.service';
import { PatService } from '../src/auth/pat.service';
import { JwtAuthGuard } from '../src/auth/jwt-auth.guard';

const MCP_HEADERS = {
  accept: 'application/json, text/event-stream',
  'content-type': 'application/json',
};

describe('MCP Streamable HTTP endpoint (/api/v1/mcp)', () => {
  let app: INestApplication;
  let activeScope: PatScope = 'write';

  const tasks = {
    findAll: vi.fn().mockResolvedValue([]),
    findOne: vi.fn().mockResolvedValue({ id: 't1', title: 'Demo', tags: [], subtasks: [] }),
    create: vi.fn().mockResolvedValue({ id: 't-new', title: 'Buy milk', start: 'INBOX' }),
    update: vi.fn().mockResolvedValue({ id: 't1', title: 'Demo', start: 'ANYTIME' }),
    complete: vi.fn(),
    uncomplete: vi.fn(),
    cancel: vi.fn(),
    uncancel: vi.fn(),
    remove: vi.fn().mockResolvedValue({ id: 't1', trashedAt: '2026-12-15T00:00:00Z' }),
    restore: vi.fn(),
    reorder: vi.fn(),
    skip: vi.fn(),
    duplicate: vi.fn(),
    nextCopy: vi.fn(),
    convertToProject: vi.fn(),
  };
  const projects = {
    findAll: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    complete: vi.fn(),
    uncomplete: vi.fn(),
    remove: vi.fn(),
    restore: vi.fn(),
    reorder: vi.fn(),
    duplicate: vi.fn(),
    nextCopy: vi.fn(),
    skip: vi.fn(),
    markReviewed: vi.fn(),
  };
  const areas = {
    findAll: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    reorder: vi.fn(),
    markReviewed: vi.fn(),
  };
  const tags = { findAll: vi.fn().mockResolvedValue([]), findOne: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() };
  const subtasks = { create: vi.fn(), update: vi.fn(), cancel: vi.fn(), uncancel: vi.fn(), reorder: vi.fn(), remove: vi.fn() };
  const projectHeadings = {
    findAll: vi.fn().mockResolvedValue([]),
    findActive: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    reorder: vi.fn(),
    archive: vi.fn(),
    unarchive: vi.fn(),
    move: vi.fn(),
    convertToProject: vi.fn(),
  };
  const feed = {
    findAll: vi.fn().mockResolvedValue([{ type: 'task', id: 't1', title: 'Today item' }]),
    emptyTrash: vi.fn().mockResolvedValue({ deletedTasks: 3, deletedProjects: 1 }),
    logCompleted: vi.fn().mockResolvedValue({ loggedThrough: '2026-12-15T12:00:00Z' }),
  };
  const review = {
    getQueue: vi.fn().mockResolvedValue({ today: '2026-12-15', items: [], upcoming: null }),
  };
  const auth = {
    getMe: vi.fn().mockResolvedValue({ id: 'user-1', email: 'u@example.com', preferences: { timeZone: 'Asia/Shanghai' } }),
  };

  beforeAll(async () => {
    const agentTools = new AgentToolsService(
      tasks as never,
      projects as never,
      areas as never,
      tags as never,
      subtasks as never,
      projectHeadings as never,
      feed as never,
      review as never,
    );
    const patService = {
      verify: vi.fn(async (raw: string) => {
        if (raw === 'tsk_valid') {
          return { id: 'user-1', authType: 'pat' as const, patScope: activeScope, patId: 'pat-1' };
        }
        throw new Error('Unauthorized');
      }),
    };

    const mod = await Test.createTestingModule({
      controllers: [McpController],
      providers: [
        McpService,
        JwtAuthGuard,
        { provide: AgentToolsService, useValue: agentTools },
        { provide: FeedService, useValue: feed },
        { provide: ReviewService, useValue: review },
        { provide: AuthService, useValue: auth },
        { provide: PatService, useValue: patService },
      ],
    }).compile();

    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    activeScope = 'write';
    vi.clearAllMocks();
  });

  it('handles initialize handshake over stateless Streamable HTTP', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(MCP_HEADERS)
      .set('authorization', 'Bearer tsk_valid')
      .send({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
      })
      .expect(200);

    expect(res.body.result.serverInfo.name).toBe('taskora');
    expect(res.body.result.capabilities).toHaveProperty('tools');
    expect(res.body.result.capabilities).toHaveProperty('resources');
  });

  it('filters tools/list according to PAT scope (read / write / admin)', async () => {
    const listTools = async (scope: PatScope) => {
      activeScope = scope;
      const res = await request(app.getHttpServer())
        .post('/api/v1/mcp')
        .set(MCP_HEADERS)
        .set('authorization', 'Bearer tsk_valid')
        .send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
        .expect(200);
      return res.body.result.tools as Array<{ name: string; annotations?: { destructiveHint?: boolean } }>;
    };

    const readTools = await listTools('read');
    expect(readTools.map((t) => t.name)).toContain('list_tasks');
    expect(readTools.map((t) => t.name)).toContain('list_review_queue');
    expect(readTools.map((t) => t.name)).not.toContain('create_task');
    expect(readTools.map((t) => t.name)).not.toContain('empty_trash');

    const writeTools = await listTools('write');
    expect(writeTools.map((t) => t.name)).toContain('create_task');
    expect(writeTools.map((t) => t.name)).toContain('delete_task');
    expect(writeTools.map((t) => t.name)).not.toContain('empty_trash');
    expect(writeTools.map((t) => t.name)).not.toContain('delete_area');

    const adminTools = await listTools('admin');
    const emptyTrash = adminTools.find((t) => t.name === 'empty_trash');
    expect(emptyTrash).toBeDefined();
    expect(emptyTrash?.annotations?.destructiveHint).toBe(true);
  });

  it('executes allowed tools and blocks out-of-scope tool calls cleanly', async () => {
    activeScope = 'write';
    const okRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(MCP_HEADERS)
      .set('authorization', 'Bearer tsk_valid')
      .send({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'create_task', arguments: { title: 'Buy milk' } },
      })
      .expect(200);

    expect(okRes.body.result.isError).toBeUndefined();
    expect(tasks.create).toHaveBeenCalledWith('user-1', expect.objectContaining({ title: 'Buy milk' }));

    const blockedRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(MCP_HEADERS)
      .set('authorization', 'Bearer tsk_valid')
      .send({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'empty_trash', arguments: {} },
      })
      .expect(200);

    expect(blockedRes.body.result.isError).toBe(true);
    expect(blockedRes.body.result.content[0].text).toContain('requires "admin"');
    expect(feed.emptyTrash).not.toHaveBeenCalled();

    activeScope = 'admin';
    const adminRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(MCP_HEADERS)
      .set('authorization', 'Bearer tsk_valid')
      .send({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'empty_trash', arguments: {} },
      })
      .expect(200);

    expect(adminRes.body.result.isError).toBeUndefined();
    expect(feed.emptyTrash).toHaveBeenCalledWith('user-1');
  });

  it('lists and reads static resources', async () => {
    activeScope = 'read';
    const listRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(MCP_HEADERS)
      .set('authorization', 'Bearer tsk_valid')
      .send({ jsonrpc: '2.0', id: 6, method: 'resources/list', params: {} })
      .expect(200);

    const uris = listRes.body.result.resources.map((r: { uri: string }) => r.uri);
    expect(uris).toEqual([
      'taskora://overview/today',
      'taskora://overview/inbox',
      'taskora://overview/review',
      'taskora://meta/account',
    ]);

    const readRes = await request(app.getHttpServer())
      .post('/api/v1/mcp')
      .set(MCP_HEADERS)
      .set('authorization', 'Bearer tsk_valid')
      .send({
        jsonrpc: '2.0',
        id: 7,
        method: 'resources/read',
        params: { uri: 'taskora://meta/account' },
      })
      .expect(200);

    expect(JSON.parse(readRes.body.result.contents[0].text)).toMatchObject({
      email: 'u@example.com',
    });
  });

  it('returns 405 on GET and DELETE for stateless endpoint', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/mcp')
      .set('authorization', 'Bearer tsk_valid')
      .expect(405)
      .expect('allow', 'POST');

    await request(app.getHttpServer())
      .delete('/api/v1/mcp')
      .set('authorization', 'Bearer tsk_valid')
      .expect(405)
      .expect('allow', 'POST');
  });
});
