/**
 * TasksService 写路径（真实 Postgres + 真实 Sync Hub，local-first-v3 issue 05）。
 *
 * 领域规则本身在 engine 的 domain 测试与三方契约测试里覆盖；这里验证
 * REST 写经合并器落库：字段值、变更日志与数据同事务、虚拟设备 0 的
 * 时钟语义、多行操作的原子性。
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { afterAll, beforeEach, expect, it } from 'vitest';

import {
  deriveRepeatInstanceId,
  deriveSubtaskId,
  formatHlc,
  hlcWallMs,
  positionBetween,
  type RepeatRule,
} from '@taskora/engine';
import { Start, TaskStatus } from '@taskora/shared';

import { disconnectTestDb, testPrisma } from './db';
import {
  compactedIdsInLog,
  createHarness,
  dbDescribe,
  expectLoggedAsStored,
  lastLoggedState,
  loggedChanges,
  OTHER_USER,
  registeredCompacted,
  USER,
} from './rest-writes.harness';

type Harness = Awaited<ReturnType<typeof createHarness>>;

const dailyRule: RepeatRule = { unit: 'day', interval: 1, anchor: 'scheduled' };
const dailyRuleJson = JSON.stringify(dailyRule);

async function seedTask(id: string, data: Record<string, unknown> = {}, userId = USER) {
  return testPrisma.task.create({
    data: {
      id,
      userId,
      title: '任务',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      ...data,
    } as never,
  });
}

async function seedTag(id: string, userId = USER) {
  return testPrisma.tag.create({ data: { id, userId, title: id } });
}

dbDescribe('TasksService 写路径（真实 Postgres）', () => {
  let h: Harness;

  beforeEach(async () => {
    h = await createHarness();
  });

  afterAll(async () => {
    await disconnectTestDb();
  });

  // ---------- create ----------

  it('create：全部领域字段落库，与日志同事务；排在字节序最后的 Position 之后', async () => {
    await seedTag('tag-a');
    await seedTag('tag-b');
    // 大小写混排：Postgres 默认排序规则会把 'a0a' 排在 'a0B' 前，字节序相反
    await seedTask('t-lower', { position: 'a0a' });
    await seedTask('t-upper', { position: 'a0B' });
    const dto = await h.tasks.create(USER, {
      title: '写周报',
      areaId: undefined,
      tagIds: ['tag-b', 'tag-a'],
    });

    const row = await testPrisma.task.findUniqueOrThrow({
      where: { id: dto.id },
      include: { tags: true },
    });
    expect(row).toMatchObject({
      title: '写周报',
      userId: USER,
      start: Start.INBOX,
      status: TaskStatus.ACTIVE,
      position: positionBetween('a0a', null),
    });
    expect(row.tags.map((tt) => tt.tagId).sort()).toEqual(['tag-a', 'tag-b']);
    expect(dto.tags.map((tag) => tag.id).sort()).toEqual(['tag-a', 'tag-b']);
    await expectLoggedAsStored('task', dto.id);
    // 每个字段都有虚拟设备 0 的真实时钟（不再靠摘要推断）
    const logged = await lastLoggedState('task', dto.id);
    expect(Object.values(logged!.clocks).every((hlc) => hlc.endsWith(':0'))).toBe(true);
  });

  it('create：显式 start / areaId 推导为 ANYTIME；无归属无日期落 Inbox', async () => {
    const area = await testPrisma.area.create({ data: { userId: USER, title: '工作' } });
    const explicit = await h.tasks.create(USER, { title: 'a', start: Start.ANYTIME });
    const inArea = await h.tasks.create(USER, { title: 'b', areaId: area.id });
    const loose = await h.tasks.create(USER, { title: 'c' });
    expect(explicit.start).toBe(Start.ANYTIME);
    expect(inArea.start).toBe(Start.ANYTIME);
    expect(loose.start).toBe(Start.INBOX);
  });

  // ---------- update ----------

  it('create：预生成 id 落库；同用户重试返回现有任务，他人的 id 冲突', async () => {
    const id = '7d2f5f0e-6a43-4b8e-9a52-1c4d0f9e2b11';
    const dto = await h.tasks.create(USER, { id, title: '周报' });
    expect(dto.id).toBe(id);
    const again = await h.tasks.create(USER, { id, title: '另一个标题' });
    expect(again.title).toBe('周报');
    expect(await testPrisma.task.count({ where: { id } })).toBe(1);
    await expect(h.tasks.create(OTHER_USER, { id, title: 'x' })).rejects.toThrow(
      'Task id already exists',
    );
  });

  it('update：tagIds 整组替换 / 清空；未传不动', async () => {
    await seedTag('tag-a');
    await seedTag('tag-b');
    await seedTask('task-1', { tags: { create: [{ tagId: 'tag-a' }] } });

    await h.tasks.update(USER, 'task-1', { tagIds: ['tag-b'] });
    expect(await tagIdsOf('task-1')).toEqual(['tag-b']);

    await h.tasks.update(USER, 'task-1', { title: '改名' });
    expect(await tagIdsOf('task-1')).toEqual(['tag-b']);

    const cleared = await h.tasks.update(USER, 'task-1', { tagIds: [] });
    expect(cleared.tags).toEqual([]);
    expect(await tagIdsOf('task-1')).toEqual([]);
    await expectLoggedAsStored('task', 'task-1');
  });

  it('update：移到别的项目清除分组；无关更新保留分组', async () => {
    const p1 = await testPrisma.project.create({ data: { userId: USER, title: 'P1' } });
    const p2 = await testPrisma.project.create({ data: { userId: USER, title: 'P2' } });
    const heading = await testPrisma.projectHeading.create({
      data: { userId: USER, projectId: p1.id, title: 'H' },
    });
    await seedTask('task-1', { projectId: p1.id, headingId: heading.id, start: 'ANYTIME' });

    await h.tasks.update(USER, 'task-1', { title: '改名' });
    expect((await testPrisma.task.findUnique({ where: { id: 'task-1' } }))!.headingId).toBe(
      heading.id,
    );

    await h.tasks.update(USER, 'task-1', { projectId: p2.id });
    const row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.projectId).toBe(p2.id);
    expect(row.headingId).toBeNull();
  });

  it('update：提醒与重复规则跟随计划类型；规则以规范形 JSON 文本落库', async () => {
    await seedTask('task-1', {
      start: 'ANYTIME',
      scheduledDate: new Date('2026-02-05T00:00:00Z'),
    });

    const dto = await h.tasks.update(USER, 'task-1', {
      reminderTime: '09:00',
      // 冗余 weekdays（day 单位）被归一化剥离；键序不影响落库文本
      repeatRule: { anchor: 'scheduled', weekdays: [1, 2], interval: 1, unit: 'day' },
    });
    let row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.reminderTime).toBe('09:00');
    expect(row.repeatRule).toBe(dailyRuleJson);
    expect(dto.repeatRule).toEqual(dailyRule);

    // 换日期（DATE → DATE）保留提醒与规则
    await h.tasks.update(USER, 'task-1', { scheduledDate: '2026-03-05' });
    row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.scheduledDate).toEqual(new Date('2026-03-05T00:00:00Z'));
    expect(row.reminderTime).toBe('09:00');
    expect(row.repeatRule).toBe(dailyRuleJson);

    // 移入 Someday 清除提醒与规则
    await h.tasks.update(USER, 'task-1', { start: Start.SOMEDAY });
    row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.reminderTime).toBeNull();
    expect(row.repeatRule).toBeNull();
    await expectLoggedAsStored('task', 'task-1');
  });

  it('update：值未变的字段不写，不产生变更', async () => {
    await seedTask('task-1', { title: '同名' });
    await h.tasks.update(USER, 'task-1', { title: '同名' });
    expect(await loggedChanges()).toEqual([]);
  });

  it('update：他人的任务 / 不存在 → 404，不写', async () => {
    await seedTask('foreign', {}, OTHER_USER);
    await expect(h.tasks.update(USER, 'foreign', { title: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(h.tasks.update(USER, 'missing', { title: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect((await testPrisma.task.findUnique({ where: { id: 'foreign' } }))!.title).toBe('任务');
  });

  // ---------- 虚拟设备 0 的时钟语义 ----------

  it('REST 写胜过行上已有的设备时钟（包括超前的时钟）', async () => {
    const future = Date.now() + 24 * 60 * 60 * 1000;
    const deviceHlc = formatHlc({ wallMs: future, counter: 3, deviceId: 'dev-fast' });
    await h.hub.push(USER, [
      {
        entity: 'task',
        id: 'task-1',
        fields: {
          title: { value: '设备写', hlc: deviceHlc },
          createdAt: { value: new Date().toISOString(), hlc: deviceHlc },
          updatedAt: { value: new Date().toISOString(), hlc: deviceHlc },
        },
      },
    ]);

    await h.tasks.update(USER, 'task-1', { title: 'web 写' });

    const row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.title).toBe('web 写');
    const logged = await lastLoggedState('task', 'task-1');
    expect(logged!.clocks.title > deviceHlc).toBe(true);
    expect(logged!.clocks.title.endsWith(':0')).toBe(true);
    // updatedAt 取 hub 当前时间，不跟着超前的时钟进入未来
    expect(row.updatedAt.getTime()).toBeLessThan(future);
    expect(hlcWallMs(logged!.clocks.title)).toBeGreaterThan(future);
  });

  it('多行操作失败整批回滚：数据与日志都不留痕', async () => {
    await seedTask('task-1', { createdAt: new Date('2026-01-01T00:00:00Z') });
    await seedTask('task-2', { createdAt: new Date('2026-01-02T00:00:00Z') });
    await expect(
      h.hub.writeAsHub(USER, async (batch) => {
        await batch.write('task', 'task-1', { title: '第一行已写' });
        throw new Error('第二行失败');
      }),
    ).rejects.toThrow('第二行失败');
    expect((await testPrisma.task.findUnique({ where: { id: 'task-1' } }))!.title).toBe('任务');
    expect(await loggedChanges()).toEqual([]);
  });

  // ---------- 生命周期 ----------

  it('remove / restore：只动任务本身；进 Trash 不改状态、清除提醒；放回保留了结状态、不恢复提醒', async () => {
    await seedTask('task-1', {
      status: 'COMPLETED',
      settledAt: new Date('2026-02-01T00:00:00Z'),
      start: 'ANYTIME',
      scheduledDate: new Date('2026-02-05T00:00:00Z'),
      reminderTime: '09:00',
    });
    await seedTask('task-2');

    const removed = await h.tasks.remove(USER, 'task-1');
    let row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.trashedAt).toEqual(removed.trashedAt);
    expect(row.status).toBe(TaskStatus.COMPLETED);
    expect(row.reminderTime).toBeNull();
    expect((await testPrisma.task.findUnique({ where: { id: 'task-2' } }))!.trashedAt).toBeNull();

    await h.tasks.restore(USER, 'task-1');
    row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.trashedAt).toBeNull();
    expect(row.status).toBe(TaskStatus.COMPLETED);
    expect(row.settledAt).toEqual(new Date('2026-02-01T00:00:00Z'));
    expect(row.reminderTime).toBeNull();
    await expectLoggedAsStored('task', 'task-1');

    await expect(h.tasks.remove(USER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.tasks.restore(USER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('update 在 Trash 中：改日期 / 归属 / 标签放回，改标题 / 备注不放回', async () => {
    const trashedAt = new Date('2026-02-01T00:00:00Z');
    await seedTask('task-1', { trashedAt });
    await h.tasks.update(USER, 'task-1', { title: '改名', notes: 'n' });
    expect(
      (await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } })).trashedAt,
    ).toEqual(trashedAt);
    await h.tasks.update(USER, 'task-1', { dueDate: '2026-03-01' });
    expect(
      (await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } })).trashedAt,
    ).toBeNull();
    await expectLoggedAsStored('task', 'task-1');
  });

  it('cancel / complete 直接互改终态；uncancel / uncomplete 回 ACTIVE；了结清除提醒', async () => {
    await seedTask('task-1', {
      start: 'ANYTIME',
      scheduledDate: new Date('2026-02-05T00:00:00Z'),
      reminderTime: '09:00',
    });

    const cancelled = await h.tasks.cancel(USER, 'task-1');
    expect(cancelled.status).toBe(TaskStatus.CANCELLED);
    expect(cancelled.completedAt).not.toBeNull();
    expect(cancelled.reminderTime).toBeNull();

    const completed = await h.tasks.complete(USER, 'task-1');
    expect(completed.status).toBe(TaskStatus.COMPLETED);

    const recancelled = await h.tasks.cancel(USER, 'task-1');
    expect(recancelled.status).toBe(TaskStatus.CANCELLED);

    const reopened = await h.tasks.uncomplete(USER, 'task-1');
    expect(reopened.status).toBe(TaskStatus.ACTIVE);
    expect(reopened.completedAt).toBeNull();

    await h.tasks.cancel(USER, 'task-1');
    expect((await h.tasks.uncancel(USER, 'task-1')).status).toBe(TaskStatus.ACTIVE);
    await expectLoggedAsStored('task', 'task-1');

    await expect(h.tasks.cancel(USER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  // ---------- 有效 Tag（ADR 2026-10-01-effective-tags） ----------

  it('findAll tagId：命中自身、所属 Project、所属 Area、Project 所属 Area 的 Tag', async () => {
    await seedTag('work');
    await seedTag('other');
    await testPrisma.area.create({
      data: { id: 'area-1', userId: USER, title: 'A', tags: { create: [{ tagId: 'work' }] } },
    });
    await testPrisma.area.create({ data: { id: 'area-2', userId: USER, title: 'B' } });
    await testPrisma.project.create({
      data: { id: 'p-tagged', userId: USER, title: 'P', tags: { create: [{ tagId: 'work' }] } },
    });
    await testPrisma.project.create({
      data: { id: 'p-in-area', userId: USER, title: 'Q', areaId: 'area-1' },
    });
    await testPrisma.project.create({ data: { id: 'p-plain', userId: USER, title: 'R' } });
    await seedTask('t-own', { tags: { create: [{ tagId: 'work' }] } });
    await seedTask('t-project', { projectId: 'p-tagged', start: 'ANYTIME' });
    await seedTask('t-area', { areaId: 'area-1', start: 'ANYTIME' });
    await seedTask('t-project-area', { projectId: 'p-in-area', start: 'ANYTIME' });
    await seedTask('t-miss', {
      projectId: 'p-plain',
      areaId: 'area-2',
      start: 'ANYTIME',
      tags: { create: [{ tagId: 'other' }] },
    });

    const hits = await h.tasks.findAll(USER, { tagId: 'work' });
    expect(hits.map((task) => task.id).sort()).toEqual([
      't-area',
      't-own',
      't-project',
      't-project-area',
    ]);
    // 行上只带自身 Tag
    expect(hits.find((task) => task.id === 't-project')!.tags).toEqual([]);
  });

  it('findAll tagId：命中整棵子树（含继承来的子 Tag），不展开祖先', async () => {
    await seedTag('life');
    await testPrisma.tag.create({
      data: { id: 'home', userId: USER, title: 'home', parentId: 'life' },
    });
    await testPrisma.tag.create({
      data: { id: 'errand', userId: USER, title: 'errand', parentId: 'home' },
    });
    await testPrisma.project.create({
      data: { id: 'p-errand', userId: USER, title: 'P', tags: { create: [{ tagId: 'errand' }] } },
    });
    await seedTask('t-life', { tags: { create: [{ tagId: 'life' }] } });
    await seedTask('t-home', { tags: { create: [{ tagId: 'home' }] } });
    await seedTask('t-in-errand-project', { projectId: 'p-errand', start: 'ANYTIME' });

    const ids = async (tagId: string) =>
      (await h.tasks.findAll(USER, { tagId })).map((task) => task.id).sort();
    expect(await ids('life')).toEqual(['t-home', 't-in-errand-project', 't-life']);
    expect(await ids('home')).toEqual(['t-home', 't-in-errand-project']);
    expect(await ids('errand')).toEqual(['t-in-errand-project']);
  });

  it('search 带 Tag 条件：子树与继承命中，多个 Tag 取 AND，搜索词可以为空', async () => {
    await seedTag('life');
    await testPrisma.tag.create({
      data: { id: 'home', userId: USER, title: 'home', parentId: 'life' },
    });
    await seedTag('urgent');
    await testPrisma.area.create({
      data: { id: 'area-home', userId: USER, title: 'H', tags: { create: [{ tagId: 'home' }] } },
    });
    await seedTask('t-milk-home', {
      title: 'Buy milk',
      tags: { create: [{ tagId: 'home' }, { tagId: 'urgent' }] },
    });
    await seedTask('t-milk-area', { title: 'Milk run', areaId: 'area-home', start: 'ANYTIME' });
    await seedTask('t-milk-plain', { title: 'Milk' });

    const ids = async (q: string, tagIds: string[]) =>
      (await h.tasks.search(USER, q, { tagIds })).map((hit) => hit.task.id).sort();
    expect(await ids('milk', ['life'])).toEqual(['t-milk-area', 't-milk-home']);
    expect(await ids('', ['life', 'urgent'])).toEqual(['t-milk-home']);
    expect(await ids('  ', ['home'])).toEqual(['t-milk-area', 't-milk-home']);
  });

  // ---------- 重复派生（ADR 2026-09-23-deterministic-repeat-instance-ids） ----------

  async function seedRepeating(data: Record<string, unknown> = {}) {
    await seedTag('tag-1');
    await seedTask('task-1', {
      title: '浇花',
      notes: '客厅绿植',
      start: 'ANYTIME',
      scheduledDate: new Date('2026-02-05T00:00:00Z'),
      reminderTime: '09:00',
      repeatRule: dailyRuleJson,
      position: 'a3',
      tags: { create: [{ tagId: 'tag-1' }] },
      ...data,
    });
  }
  const expectedInstanceId = deriveRepeatInstanceId('task-1', dailyRule, '2026-02-06');

  it('complete 派生下一实例：确定性 id、复制集完整、子任务重置 ACTIVE，同一事务入日志', async () => {
    await seedRepeating();
    await testPrisma.subtask.createMany({
      data: [
        { id: 'st-1', taskId: 'task-1', title: '客厅', position: 'a0', status: 'COMPLETED' },
        { id: 'st-2', taskId: 'task-1', title: '阳台', position: 'a1' },
      ],
    });

    const dto = await h.tasks.complete(USER, 'task-1');
    expect(dto.status).toBe(TaskStatus.COMPLETED);
    expect(dto.repeatRule).toEqual(dailyRule); // 父任务保留规则作 Logbook 溯源

    const instance = await testPrisma.task.findUniqueOrThrow({
      where: { id: expectedInstanceId },
      include: { tags: true, subtasks: { orderBy: { id: 'asc' } } },
    });
    expect(instance).toMatchObject({
      userId: USER,
      title: '浇花',
      notes: '客厅绿植',
      scheduledDate: new Date('2026-02-06T00:00:00Z'),
      start: Start.ANYTIME,
      reminderTime: '09:00',
      repeatRule: dailyRuleJson,
      status: TaskStatus.ACTIVE,
      // 派生实例追加到列表末尾
      position: positionBetween('a3', null),
    });
    expect(instance.tags.map((tt) => tt.tagId)).toEqual(['tag-1']);
    const subtasks = [...instance.subtasks].sort((a, b) => (a.position! < b.position! ? -1 : 1));
    // 子任务沿用原 Position
    expect(subtasks.map((s) => [s.id, s.title, s.status, s.position])).toEqual([
      [deriveSubtaskId(expectedInstanceId, 0), '客厅', TaskStatus.ACTIVE, 'a0'],
      [deriveSubtaskId(expectedInstanceId, 1), '阳台', TaskStatus.ACTIVE, 'a1'],
    ]);
    await expectLoggedAsStored('task', expectedInstanceId);
    await expectLoggedAsStored('subtask', deriveSubtaskId(expectedInstanceId, 0));
  });

  it('旧北京时间零点计划完成后派生明天，而非今天', async () => {
    h = await createHarness('Asia/Shanghai');
    await seedRepeating({ scheduledDate: new Date('2026-09-23T16:00:00Z') });
    await h.tasks.complete(USER, 'task-1');
    const instances = await testPrisma.task.findMany({ where: { id: { not: 'task-1' } } });
    expect(instances.map((task) => task.scheduledDate)).toEqual([new Date('2026-09-25T00:00:00Z')]);
  });

  it('monthDays 规则：规范形落库，完成后派生到集合中的下一个日子', async () => {
    await seedTask('payday', {
      start: 'ANYTIME',
      scheduledDate: new Date('2026-01-31T00:00:00Z'),
    });
    await h.tasks.update(USER, 'payday', {
      repeatRule: { unit: 'month', interval: 1, monthDays: [31, 15, 15], anchor: 'scheduled' },
    });
    const row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'payday' } });
    expect(row.repeatRule).toBe(
      '{"unit":"month","interval":1,"monthDays":[15,31],"anchor":"scheduled"}',
    );

    await h.tasks.complete(USER, 'payday');
    const instances = await testPrisma.task.findMany({ where: { repeatSourceId: 'payday' } });
    expect(instances.map((task) => task.scheduledDate)).toEqual([new Date('2026-02-15T00:00:00Z')]);
  });

  it('改期即例外（recurring-tasks-v4）：落库出现日，完成后按出现日派生；同次写规则即清空', async () => {
    await seedTask('weekly', {
      start: 'ANYTIME',
      scheduledDate: new Date('2026-01-05T00:00:00Z'),
      dueDate: new Date('2026-01-07T00:00:00Z'),
      repeatRule: JSON.stringify({ unit: 'week', interval: 1, anchor: 'scheduled' }),
    });
    await h.tasks.update(USER, 'weekly', { scheduledDate: '2026-01-06' });
    const moved = await testPrisma.task.findUniqueOrThrow({ where: { id: 'weekly' } });
    expect(moved.occurrenceDate).toEqual(new Date('2026-01-05T00:00:00Z'));
    await expectLoggedAsStored('task', 'weekly');

    await h.tasks.complete(USER, 'weekly');
    const [instance] = await testPrisma.task.findMany({ where: { repeatSourceId: 'weekly' } });
    expect(instance.scheduledDate).toEqual(new Date('2026-01-12T00:00:00Z'));
    expect(instance.dueDate).toEqual(new Date('2026-01-14T00:00:00Z'));
    expect(instance.occurrenceDate).toBeNull();

    await h.tasks.update(USER, instance.id, { scheduledDate: '2026-01-13' });
    await h.tasks.update(USER, instance.id, {
      scheduledDate: '2026-01-13',
      repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
    });
    const retimed = await testPrisma.task.findUniqueOrThrow({ where: { id: instance.id } });
    expect(retimed.occurrenceDate).toBeNull();
  });

  it('next-copy（recurring-tasks-v4）：提前写入下一个实例、来源不变；完成来源不再派生；重复生成 409', async () => {
    await seedTask('weekly', {
      start: 'ANYTIME',
      scheduledDate: new Date('2030-01-07T00:00:00Z'),
      repeatRule: JSON.stringify({ unit: 'week', interval: 1, anchor: 'scheduled' }),
    });
    const copy = await h.tasks.nextCopy(USER, 'weekly');
    expect(copy.repeatSourceId).toBe('weekly');
    expect(copy.scheduledDate).toEqual(new Date('2030-01-14T00:00:00Z'));
    expect(copy.status).toBe(TaskStatus.ACTIVE);
    await expectLoggedAsStored('task', copy.id);
    const source = await testPrisma.task.findUniqueOrThrow({ where: { id: 'weekly' } });
    expect(source.status).toBe(TaskStatus.ACTIVE);

    await expect(h.tasks.nextCopy(USER, 'weekly')).rejects.toBeInstanceOf(ConflictException);
    await h.tasks.complete(USER, 'weekly');
    expect(await testPrisma.task.count({ where: { repeatSourceId: 'weekly' } })).toBe(1);
    await expect(h.tasks.nextCopy(USER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('完成后重复、计划日期在未来：skip 与 next-copy 都从计划日期推算，不提前', async () => {
    const rule = JSON.stringify({ unit: 'day', interval: 3, anchor: 'completion' });
    await seedTask('to-skip', {
      start: 'ANYTIME',
      scheduledDate: new Date('2030-01-07T00:00:00Z'),
      dueDate: new Date('2030-01-09T00:00:00Z'),
      repeatRule: rule,
    });
    await h.tasks.skip(USER, 'to-skip');
    const skipped = await testPrisma.task.findUniqueOrThrow({ where: { id: 'to-skip' } });
    expect(skipped.scheduledDate).toEqual(new Date('2030-01-10T00:00:00Z'));
    expect(skipped.dueDate).toEqual(new Date('2030-01-12T00:00:00Z'));

    await seedTask('to-copy', {
      start: 'ANYTIME',
      scheduledDate: new Date('2030-01-07T00:00:00Z'),
      dueDate: new Date('2030-01-09T00:00:00Z'),
      repeatRule: rule,
    });
    const copy = await h.tasks.nextCopy(USER, 'to-copy');
    expect(copy.scheduledDate).toEqual(new Date('2030-01-10T00:00:00Z'));
    expect(copy.dueDate).toEqual(new Date('2030-01-12T00:00:00Z'));
  });

  it('不派生：实例已存在 / 到达 until / 无规则 / 已完成再完成 / 取消', async () => {
    await seedRepeating();
    await seedTask(expectedInstanceId, { title: '已存在的实例' });
    await h.tasks.complete(USER, 'task-1');
    expect(await testPrisma.task.count()).toBe(2);

    // 已 COMPLETED 再完成：不改写了结时间、不二次派生
    const settledAt = (await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } }))
      .settledAt;
    await h.tasks.complete(USER, 'task-1');
    expect(
      (await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } })).settledAt,
    ).toEqual(settledAt);

    await seedTask('expired', {
      start: 'ANYTIME',
      scheduledDate: new Date('2026-02-05T00:00:00Z'),
      repeatRule: JSON.stringify({ ...dailyRule, until: '2026-02-05' }),
    });
    await h.tasks.complete(USER, 'expired');
    await seedTask('plain');
    await h.tasks.complete(USER, 'plain');
    await seedTask('to-cancel', {
      start: 'ANYTIME',
      scheduledDate: new Date('2026-02-05T00:00:00Z'),
      repeatRule: dailyRuleJson,
    });
    const cancelled = await h.tasks.cancel(USER, 'to-cancel');
    expect(cancelled.repeatRule).toEqual(dailyRule);
    expect(await testPrisma.task.count()).toBe(5);
  });

  it('complete 写入派生来源 repeatSourceId', async () => {
    await seedRepeating();
    await h.tasks.complete(USER, 'task-1');
    const instance = await testPrisma.task.findUniqueOrThrow({ where: { id: expectedInstanceId } });
    expect(instance.repeatSourceId).toBe('task-1');
  });

  it('uncomplete / uncancel 不删除派生实例：不登记 Compact，再完成不重复派生', async () => {
    await seedRepeating();
    await testPrisma.subtask.create({ data: { id: 'st-1', taskId: 'task-1', title: '客厅' } });
    await h.tasks.complete(USER, 'task-1');

    const dto = await h.tasks.uncomplete(USER, 'task-1');
    expect(dto.status).toBe(TaskStatus.ACTIVE);
    expect(await testPrisma.task.findUnique({ where: { id: expectedInstanceId } })).not.toBeNull();
    expect(await registeredCompacted('task')).toEqual([]);
    expect(await compactedIdsInLog('task')).toEqual([]);

    await h.tasks.complete(USER, 'task-1');
    await h.tasks.cancel(USER, 'task-1');
    await h.tasks.uncancel(USER, 'task-1');
    const instances = await testPrisma.task.findMany({ where: { id: { not: 'task-1' } } });
    expect(instances.map((task) => task.id)).toEqual([expectedInstanceId]);
  });

  it('anchor=completion：来源已有派生实例时，换日再完成不重复派生', async () => {
    await seedRepeating({ repeatRule: JSON.stringify({ ...dailyRule, anchor: 'completion' }) });
    await seedTask('earlier-instance', { repeatSourceId: 'task-1' });
    await h.tasks.complete(USER, 'task-1');
    expect(await testPrisma.task.count()).toBe(2);
  });

  it('派生实例在 Trash：再完成换新 uuid 派生', async () => {
    await seedRepeating();
    await seedTask(expectedInstanceId, {
      repeatSourceId: 'task-1',
      trashedAt: new Date('2026-02-05T12:00:00Z'),
    });
    await h.tasks.complete(USER, 'task-1');
    const live = await testPrisma.task.findMany({
      where: { id: { not: 'task-1' }, trashedAt: null },
    });
    expect(live).toHaveLength(1);
    expect(live[0].id).not.toBe(expectedInstanceId);
    expect(live[0].repeatSourceId).toBe('task-1');
  });

  it('skip：计划日推进到今天、截止日平移、Subtask 重置，同一事务入日志', async () => {
    await seedRepeating({ dueDate: new Date('2026-02-07T00:00:00Z') });
    await testPrisma.subtask.create({
      data: { id: 'st-1', taskId: 'task-1', title: '客厅', status: 'COMPLETED' },
    });
    const today = new Date().toISOString().slice(0, 10);

    const dto = await h.tasks.skip(USER, 'task-1');
    expect(dto.scheduledDate).toEqual(new Date(`${today}T00:00:00Z`));
    const row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    const shift =
      (Date.parse(`${today}T00:00:00Z`) - Date.parse('2026-02-05T00:00:00Z')) / 86_400_000;
    expect(row.dueDate).toEqual(new Date(Date.parse('2026-02-07T00:00:00Z') + shift * 86_400_000));
    expect(row.status).toBe(TaskStatus.ACTIVE);
    const subtask = await testPrisma.subtask.findUniqueOrThrow({ where: { id: 'st-1' } });
    expect(subtask.status).toBe(TaskStatus.ACTIVE);
    expect(await testPrisma.task.count()).toBe(1);
    await expectLoggedAsStored('task', 'task-1');
    await expectLoggedAsStored('subtask', 'st-1');
  });

  it('skip 最后一次：任务取消、不派生、Subtask 不动，同一事务入日志', async () => {
    await seedRepeating({
      repeatRule: JSON.stringify({ ...dailyRule, until: '2026-02-05' }),
    });
    await testPrisma.subtask.create({
      data: { id: 'st-1', taskId: 'task-1', title: '客厅', status: 'COMPLETED' },
    });

    const dto = await h.tasks.skip(USER, 'task-1');
    expect(dto.status).toBe(TaskStatus.CANCELLED);
    const row = await testPrisma.task.findUniqueOrThrow({ where: { id: 'task-1' } });
    expect(row.status).toBe(TaskStatus.CANCELLED);
    expect(row.settledAt).not.toBeNull();
    expect(row.reminderTime).toBeNull();
    expect(row.scheduledDate).toEqual(new Date('2026-02-05T00:00:00Z'));
    const subtask = await testPrisma.subtask.findUniqueOrThrow({ where: { id: 'st-1' } });
    expect(subtask.status).toBe(TaskStatus.COMPLETED);
    expect(await testPrisma.task.count()).toBe(1);
    await expectLoggedAsStored('task', 'task-1');
  });

  it('skip 不可用 → 409（message 为原因）；不存在 → 404', async () => {
    await seedRepeating();
    await seedTask('instance', { repeatSourceId: 'task-1' });
    await expect(h.tasks.skip(USER, 'task-1')).rejects.toMatchObject({
      constructor: ConflictException,
      message: 'next-exists',
    });
    await seedTask('plain');
    await expect(h.tasks.skip(USER, 'plain')).rejects.toMatchObject({
      message: 'not-repeating',
    });
    await expect(h.tasks.skip(USER, 'missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('duplicate：副本紧跟来源、内容照抄、未完成，Subtask 一并复制，同一事务入日志', async () => {
    await seedTag('tag-1');
    await seedTask('task-1', {
      title: '订机票',
      notes: '靠窗',
      position: 'a0',
      status: TaskStatus.COMPLETED,
      settledAt: new Date('2026-01-02T00:00:00Z'),
      tags: { create: [{ tagId: 'tag-1' }] },
    });
    await seedTask('task-2', { position: 'a1' });
    await testPrisma.subtask.create({
      data: { id: 'st-1', taskId: 'task-1', title: '比价', status: 'COMPLETED' },
    });

    const dto = await h.tasks.duplicate(USER, 'task-1');
    expect(dto.id).not.toBe('task-1');
    expect(dto).toMatchObject({
      title: '订机票',
      notes: '靠窗',
      status: TaskStatus.ACTIVE,
      completedAt: null,
      repeatSourceId: null,
    });
    expect(dto.tags.map((tag) => tag.id)).toEqual(['tag-1']);
    expect(dto.position! > 'a0' && dto.position! < 'a1').toBe(true);
    const subtasks = await testPrisma.subtask.findMany({ where: { taskId: dto.id } });
    expect(subtasks.map((s) => [s.id, s.title, s.status])).toEqual([
      [deriveSubtaskId(dto.id, 0), '比价', TaskStatus.ACTIVE],
    ]);
    await expectLoggedAsStored('task', dto.id);
    await expectLoggedAsStored('subtask', subtasks[0].id);
    await expect(h.tasks.duplicate(OTHER_USER, 'task-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  // ---------- 转项目 / 重排 ----------

  it('convertToProject：新项目 + 按原顺序提升的任务 + 原任务物理删除，一个事务', async () => {
    const area = await testPrisma.area.create({ data: { userId: USER, title: 'A' } });
    await seedTag('tag-1');
    await testPrisma.project.create({ data: { userId: USER, title: '旧项目', position: 'a7' } });
    await seedTask('task-1', {
      title: '大任务',
      areaId: area.id,
      tags: { create: [{ tagId: 'tag-1' }] },
    });
    await testPrisma.subtask.createMany({
      data: [
        { id: 'st-2', taskId: 'task-1', title: '第二步', position: 'a1', status: 'COMPLETED' },
        { id: 'st-1', taskId: 'task-1', title: '第一步', position: 'a0' },
      ],
    });

    const project = await h.tasks.convertToProject(USER, 'task-1');
    expect(project).toMatchObject({
      title: '大任务',
      areaId: area.id,
      position: positionBetween('a7', null),
    });
    expect(project.tags.map((tag) => tag.id)).toEqual(['tag-1']);

    const promoted = await testPrisma.task.findMany({ where: { projectId: project.id } });
    const ordered = [...promoted].sort((a, b) => (a.position! < b.position! ? -1 : 1));
    expect(ordered.map((task) => [task.title, task.status, task.start])).toEqual([
      ['第一步', TaskStatus.ACTIVE, Start.ANYTIME],
      ['第二步', TaskStatus.COMPLETED, Start.ANYTIME],
    ]);
    expect(await testPrisma.task.findUnique({ where: { id: 'task-1' } })).toBeNull();
    expect(await registeredCompacted('task')).toEqual(['task-1']);
    expect(await registeredCompacted('subtask')).toEqual(['st-1', 'st-2']);
    await expectLoggedAsStored('project', project.id);
    for (const task of promoted) await expectLoggedAsStored('task', task.id);
  });

  it('convertToProject：没有子任务不提升；不存在 → 404', async () => {
    await seedTask('task-1');
    const project = await h.tasks.convertToProject(USER, 'task-1');
    expect(await testPrisma.task.count({ where: { projectId: project.id } })).toBe(0);
    await expect(h.tasks.convertToProject(USER, 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('reorder：只给被移动的行写 Position；越权 / 不存在 / 重复 id → 404', async () => {
    await seedTask('task-1', { position: 'a0' });
    await seedTask('task-2', { position: 'a1' });
    await seedTask('task-3', { position: 'a2' });
    await seedTask('foreign', {}, OTHER_USER);

    await h.tasks.reorder(USER, ['task-1', 'task-3', 'task-2']);
    const rows = await testPrisma.task.findMany({ where: { userId: USER } });
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    expect(byId['task-1'].position).toBe('a0');
    // 最长有序子序列之外只有一行要动：task-3 插到 task-1、task-2 之间
    expect(byId['task-2'].position).toBe('a1');
    expect(byId['task-3'].position).toBe(positionBetween('a0', 'a1'));
    await expectLoggedAsStored('task', 'task-3');

    for (const ids of [
      ['task-1', 'foreign'],
      ['task-1', 'missing'],
      ['task-1', 'task-1'],
    ]) {
      await expect(h.tasks.reorder(USER, ids)).rejects.toBeInstanceOf(NotFoundException);
    }
  });
});

async function tagIdsOf(taskId: string): Promise<string[]> {
  const rows = await testPrisma.taskTag.findMany({ where: { taskId } });
  return rows.map((row) => row.tagId).sort();
}
