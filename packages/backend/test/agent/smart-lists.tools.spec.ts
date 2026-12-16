import { describe, expect, it, vi } from 'vitest';

import { AgentToolsService, isReadOnlyToolName } from '../../src/agent/tools/agent-tools';

describe('Smart List shared Agent / MCP tools', () => {
  const smartLists = {
    findAll: vi.fn().mockResolvedValue([
      {
        id: 'sl-1',
        title: 'Due Soon',
        icon: 'clock',
        color: 'amber',
        rules: { type: 'group', combinator: 'AND', children: [] },
        showCount: true,
      },
    ]),
    findOne: vi.fn().mockResolvedValue({ id: 'sl-1', title: 'Due Soon' }),
    findTasks: vi.fn().mockResolvedValue([
      {
        id: 't-1',
        title: 'Ship API',
        start: 'ANYTIME',
        scheduledDate: '2026-12-16T00:00:00.000Z',
        dueDate: '2026-12-18T00:00:00.000Z',
        tags: [{ id: 'tag-1', title: 'Work' }],
      },
    ]),
    create: vi.fn().mockResolvedValue({
      id: 'sl-2',
      title: 'Overdue',
      icon: 'flag',
      color: 'pink',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
      },
      showCount: true,
    }),
    update: vi.fn().mockResolvedValue({
      id: 'sl-1',
      title: 'Due This Week',
      icon: 'clock',
      color: 'amber',
      rules: { type: 'group', combinator: 'AND', children: [] },
      showCount: false,
    }),
    remove: vi.fn().mockResolvedValue({ id: 'sl-1', title: 'Due Soon' }),
  };

  const failFindOne = { findOne: vi.fn().mockRejectedValue(new Error('not found')) };

  const agentTools = new AgentToolsService(
    failFindOne as never,
    failFindOne as never,
    failFindOne as never,
    failFindOne as never,
    {} as never,
    failFindOne as never,
    {} as never,
    undefined,
    smartLists as never,
  );

  it('registers all 5 smart-list tools with expected scopes, hints, and read-only classification', async () => {
    const catalog = agentTools.buildCatalog('user-1');
    const byName = new Map(catalog.map((t) => [t.name, t]));

    expect(byName.get('list_smart_lists')?.scope).toBe('read');
    expect(byName.get('get_smart_list_tasks')?.scope).toBe('read');
    expect(byName.get('create_smart_list')?.scope).toBe('write');
    expect(byName.get('update_smart_list')?.scope).toBe('write');

    const del = byName.get('delete_smart_list')!;
    expect(del.scope).toBe('admin');
    expect(del.approvalRequired).toBe(true);
    expect(del.annotations.destructiveHint).toBe(true);

    expect(isReadOnlyToolName('list_smart_lists')).toBe(true);
    expect(isReadOnlyToolName('get_smart_list_tasks')).toBe(true);
    expect(isReadOnlyToolName('create_smart_list')).toBe(false);
    expect(isReadOnlyToolName('delete_smart_list')).toBe(false);

    const listed = await byName.get('list_smart_lists')!.execute({});
    expect(listed).toMatchObject({ smartLists: [{ id: 'sl-1', title: 'Due Soon' }] });

    const tasksRes = await byName.get('get_smart_list_tasks')!.execute({ smartListId: 'sl-1' });
    expect(tasksRes).toMatchObject({ count: 1, items: [{ id: 't-1', title: 'Ship API' }] });

    const created = await byName.get('create_smart_list')!.execute({
      title: 'Overdue',
      icon: 'flag',
      color: 'pink',
      rules: {
        type: 'group',
        combinator: 'AND',
        children: [{ type: 'condition', field: 'dueDate', op: 'overdue' }],
      },
    });
    expect(created).toMatchObject({ id: 'sl-2', title: 'Overdue' });

    await expect(
      byName.get('create_smart_list')!.execute({
        title: 'Bad',
        rules: { type: 'group', combinator: 'XOR', children: [] },
      }),
    ).rejects.toThrow(/Invalid smart list rules/);

    const removed = await del.execute({ smartListId: 'sl-1' });
    expect(removed).toEqual({ id: 'sl-1', deleted: true });
  });

  it('resolves smartListId labels for destructive approval cards', async () => {
    const labels = await agentTools.resolveCallLabels('user-1', { smartListId: 'sl-1' });
    expect(labels).toEqual({ 'sl-1': 'Due Soon' });
  });
});
