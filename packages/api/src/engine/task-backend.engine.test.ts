import { beforeEach, describe, expect, it } from 'vitest';

import { InMemorySyncHub, deriveRepeatInstanceId, openEngine, type Engine } from '@taskora/engine';
import { createNodeSqliteStorage } from '@taskora/engine/node';
import { ProjectStatus, Start, TaskStatus } from '@taskora/shared';

import { createEngineTaskBackend } from './task-backend.engine';
import { createEngineProjectBackend } from './project-backend.engine';
import { setTaskBackend } from '../api/task-backend';

const USER = 'user-1';

describe('EngineTaskBackend（切片一：Inbox/Today Task CRUD 走 Engine）', () => {
  let engine: Engine;
  let backend: ReturnType<typeof createEngineTaskBackend>;

  beforeEach(async () => {
    const storage = await createNodeSqliteStorage(':memory:');
    const hub = new InMemorySyncHub();
    engine = await openEngine({
      storage,
      deviceId: 'dev-test',
      transport: hub.transportFor(USER),
    });
    backend = createEngineTaskBackend({ engine });
    setTaskBackend(backend);
  });

  it('createTask：默认进 Inbox（无归属），带日期则为 Anytime + 日期，新任务追加到末尾', async () => {
    const first = await backend.createTask({ title: '第一条' });
    await backend.createTask({ title: '第二条' });
    expect(first.start).toBe(Start.INBOX);
    expect(first.status).toBe(TaskStatus.ACTIVE);
    expect(first.completedAt).toBeNull();

    const scheduled = await backend.createTask({
      title: '日程',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-02',
    });
    expect(scheduled.start).toBe(Start.ANYTIME);

    await backend.createTask({ title: '第三条' });

    // 新任务按创建顺序追加，计划任务不会出现在 Inbox。
    const inbox = await backend.getFeed('inbox');
    expect(inbox.map((item) => item.title)).toEqual(['第一条', '第二条', '第三条']);
  });

  it('createTask：用预生成 id 建任务；同一 id 再建返回现有任务、不重复写入', async () => {
    const id = '7d2f5f0e-6a43-4b8e-9a52-1c4d0f9e2b11';
    const created = await backend.createTask({ id, title: '周报' });
    expect(created.id).toBe(id);
    const pending = await engine.pendingCount();

    const again = await backend.createTask({ id, title: '另一个标题' });
    expect(again.id).toBe(id);
    expect(again.title).toBe('周报');
    expect(await engine.list('task')).toHaveLength(1);
    expect(await engine.pendingCount()).toBe(pending);
  });

  it('createTask：手动排序后，新任务仍追加在当前末尾，不改动原有任务位次', async () => {
    const a = await backend.createTask({ title: 'A' });
    const b = await backend.createTask({ title: 'B' });
    await backend.reorderTasks([b.id, a.id]);
    const before = await engine.list('task');

    await backend.createTask({ title: 'C' });

    expect((await backend.getFeed('inbox')).map((item) => item.title)).toEqual(['B', 'A', 'C']);
    for (const row of before) {
      expect((await engine.get('task', row.id))?.fields.position).toBe(row.fields.position);
    }
  });

  it('Today feed 带出计划日期的写入时刻（New in Today），其他视图不带', async () => {
    const before = Date.now();
    const task = await backend.createTask({
      title: '过去排的',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-01',
    });
    const [item] = await backend.getFeed('today');
    expect(item.id).toBe(task.id);
    const setAt = Date.parse(item.scheduledSetAt ?? '');
    expect(setAt).toBeGreaterThanOrEqual(before - 1);
    expect(setAt).toBeLessThanOrEqual(Date.now() + 1);

    await backend.updateTask(task.id, { start: Start.ANYTIME, scheduledDate: null });
    const [anytime] = await backend.getFeed('anytime');
    expect(anytime.id).toBe(task.id);
    expect(anytime).not.toHaveProperty('scheduledSetAt');
  });

  it('Today feed 带出截止日期的写入时刻；只有截止日期到了的任务也在 Today', async () => {
    const before = Date.now();
    const task = await backend.createTask({ title: '交房租', dueDate: '2026-01-01' });
    const [item] = await backend.getFeed('today');
    expect(item.id).toBe(task.id);
    const dueSetAt = Date.parse(item.dueSetAt ?? '');
    expect(dueSetAt).toBeGreaterThanOrEqual(before - 1);
    expect(dueSetAt).toBeLessThanOrEqual(Date.now() + 1);
  });

  it('完成 → Today 视图消失；取消与恢复语义（Settled At，ADR 2026-09-19-task-terminal-state-settled-at）', async () => {
    const task = await backend.createTask({
      title: '今天的任务',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-01',
    });
    expect((await backend.getFeed('today')).map((i) => i.title)).toEqual(['今天的任务']);

    const completed = await backend.completeTask(task.id);
    expect(completed.status).toBe(TaskStatus.COMPLETED);
    expect(completed.completedAt).not.toBeNull();
    expect(await backend.getFeed('today')).toHaveLength(0);

    // 恢复到未了结（uncancel/uncomplete 同语义）
    const restored = await backend.uncompleteTask(task.id);
    expect(restored.status).toBe(TaskStatus.ACTIVE);
    expect(restored.completedAt).toBeNull();

    const cancelled = await backend.cancelTask(task.id);
    expect(cancelled.status).toBe(TaskStatus.CANCELLED);
    expect(cancelled.completedAt).not.toBeNull();
  });

  it('updateTask：计划 / 归属变化触发 start 解析（对齐 REST 语义）', async () => {
    const task = await backend.createTask({ title: '整理' });
    // 加日期 → 离开 Inbox
    await backend.updateTask(task.id, { scheduledDate: '2026-03-01' });
    expect((await backend.getTask(task.id)).start).toBe(Start.ANYTIME);
    // Clear：去掉日期、无归属 → 留在 Anytime，不回 Inbox（对齐 Things 3）
    await backend.updateTask(task.id, { start: Start.ANYTIME, scheduledDate: null });
    const after = await backend.getTask(task.id);
    expect(after.start).toBe(Start.ANYTIME);
    expect(after.scheduledDate).toBeNull();
    // 移入 Inbox
    await backend.updateTask(task.id, { start: Start.INBOX });
    expect((await backend.getTask(task.id)).start).toBe(Start.INBOX);
  });

  it('Anytime 含计划日期已到的任务（Today 是 Anytime 的子集），不含未来日期', async () => {
    await backend.createTask({ title: '今天的', scheduledDate: '2026-01-01' });
    await backend.createTask({ title: '将来的', scheduledDate: '2999-01-01' });
    await backend.createTask({ title: '随时', start: Start.ANYTIME });
    await backend.createTask({ title: '收件箱' });
    expect((await backend.getFeed('anytime')).map((item) => item.title).sort()).toEqual(
      ['今天的', '随时'].sort(),
    );
  });

  it('Trash / 放回：放回保留了结状态；改日期放回，完成 / 改标题不放回', async () => {
    const task = await backend.createTask({ title: '已完成' });
    await backend.completeTask(task.id);
    await backend.deleteTask(task.id);
    const restored = await backend.restoreTask(task.id);
    expect(restored.status).toBe(TaskStatus.COMPLETED);
    expect(restored.completedAt).not.toBeNull();
    expect((await backend.getFeed('logbook')).map((i) => i.title)).toEqual(['已完成']);

    const other = await backend.createTask({ title: '编辑' });
    await backend.deleteTask(other.id);
    await backend.uncompleteTask(other.id);
    await backend.updateTask(other.id, { title: '改名' });
    expect((await backend.getTask(other.id)).trashedAt).not.toBeNull();
    await backend.updateTask(other.id, { dueDate: '2026-10-01' });
    expect((await backend.getTask(other.id)).trashedAt).toBeNull();
  });

  it('Trash / 恢复：软删除是普通字段变更，未了结任务放回 Inbox', async () => {
    const task = await backend.createTask({ title: '要删的' });
    await backend.deleteTask(task.id);
    expect(await backend.getFeed('inbox')).toHaveLength(0);

    const trash = await backend.getFeed('trash');
    expect(trash.map((i) => i.title)).toEqual(['要删的']);

    const restored = await backend.restoreTask(task.id);
    expect(restored.status).toBe(TaskStatus.ACTIVE);
    expect(restored.trashedAt).toBeNull();
    expect((await backend.getFeed('inbox')).map((i) => i.title)).toEqual(['要删的']);
  });

  it('拖拽排序：reorder 只写被拖动的一行，且只触发一次变更通知', async () => {
    const a = await backend.createTask({ title: 'A' });
    const b = await backend.createTask({ title: 'B' });
    const c = await backend.createTask({ title: 'C' });
    await engine.sync();
    // 新任务追加到末尾：当前顺序 A、B、C
    expect((await backend.getFeed('inbox')).map((i) => i.title)).toEqual(['A', 'B', 'C']);
    const positionOf = async (id: string) => (await engine.get('task', id))?.fields.position;
    const [beforeA, beforeB] = [await positionOf(a.id), await positionOf(b.id)];

    let notifications = 0;
    const off = engine.onChange(() => {
      notifications += 1;
    });
    // 把 C 拖到最前
    await backend.reorderTasks([c.id, a.id, b.id]);
    off();
    expect((await backend.getFeed('inbox')).map((i) => i.title)).toEqual(['C', 'A', 'B']);

    // 只有 C 换了 Position；A、B 原样，Outbox 只多一条
    expect(await positionOf(a.id)).toBe(beforeA);
    expect(await positionOf(b.id)).toBe(beforeB);
    expect(await engine.pendingCount()).toBe(1);
    expect(notifications).toBe(1);
  });

  it('feed 拖拽重排：项目行写 Feed Position、不动侧边栏 Position，并同步到 hub', async () => {
    const someday = { status: 'ACTIVE', start: 'SOMEDAY', trashedAt: null };
    const t1 = await engine.create('task', { ...someday, title: 'T1', position: 'a1' });
    const t2 = await engine.create('task', { ...someday, title: 'T2', position: 'a2' });
    const p = await engine.create('project', { ...someday, title: 'P', position: 'a5' });
    await engine.sync();
    const titles = async () => (await backend.getFeed('someday')).map((item) => item.title);
    expect(await titles()).toEqual(['T1', 'T2', 'P']);

    // 把项目行拖到 T1、T2 之间：只有项目行移动
    await backend.reorderFeed([
      { type: 'task', id: t1 },
      { type: 'project', id: p },
      { type: 'task', id: t2 },
    ]);
    expect(await titles()).toEqual(['T1', 'P', 'T2']);
    const row = await engine.get('project', p);
    expect(row?.fields.position).toBe('a5');
    expect(row?.fields.feedPosition).toEqual(expect.any(String));
    expect((await engine.get('task', t1))?.fields.position).toBe('a1');
    expect((await engine.get('task', t2))?.fields.position).toBe('a2');

    // hub 认识 feedPosition：推送不被拒，Outbox 清空
    await engine.sync();
    expect(await engine.pendingCount()).toBe(0);
  });

  it('re-balance 合并任务 Position 与项目 Feed Position：修复膨胀键后混排顺序不变', async () => {
    const long = (base: string) => base + 'V'.repeat(30);
    await engine.create('task', {
      title: 'A',
      status: 'ACTIVE',
      start: 'SOMEDAY',
      trashedAt: null,
      position: long('a0'),
    });
    await engine.create('project', {
      title: 'P',
      status: 'ACTIVE',
      start: 'SOMEDAY',
      trashedAt: null,
      position: 'a5',
      feedPosition: long('a0') + 'V',
    });
    await engine.create('task', {
      title: 'B',
      status: 'ACTIVE',
      start: 'SOMEDAY',
      trashedAt: null,
      position: long('a0') + 'W',
    });
    const titles = async () => (await backend.getFeed('someday')).map((item) => item.title);
    expect(await titles()).toEqual(['A', 'P', 'B']);

    await engine.sync();

    const keys = [
      ...(await engine.list('task')).map((row) => row.fields.position as string),
      ...(await engine.list('project')).map((row) => row.fields.feedPosition as string),
    ];
    expect(keys.every((key) => key.length <= 24)).toBe(true);
    expect(await titles()).toEqual(['A', 'P', 'B']);
  });

  it('本地写与 hub 收敛：flush/pull 后两端一致，REST 回声幂等', async () => {
    await backend.createTask({ title: '同步验证' });
    expect(await engine.pendingCount()).toBe(1);
    await engine.sync();
    expect(await engine.pendingCount()).toBe(0);
    await engine.sync(); // 回声幂等
    const inbox = await backend.getFeed('inbox');
    expect(inbox.map((i) => i.title)).toEqual(['同步验证']);
  });

  it('getTasks：视图/搜索/标签过滤与 REST 语义对齐', async () => {
    const tagId = await engine.create('tag', { title: '购物', color: '#3B82F6', parentId: null });
    const tagged = await backend.createTask({ title: '买咖啡豆', tagIds: [tagId] });
    await backend.createTask({ title: '写文档' });
    await backend.createTask({
      title: '看牙医',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-05',
    });

    // 新任务追加到末尾，看牙医为 SCHEDULED 不在 Inbox。
    expect((await backend.getTasks({ view: 'inbox' })).map((t) => t.title)).toEqual([
      '买咖啡豆',
      '写文档',
    ]);
    expect((await backend.getTasks({ tagId })).map((t) => t.title)).toEqual(['买咖啡豆']);
    expect((await backend.getTasks({ q: '咖啡' })).map((t) => t.title)).toEqual(['买咖啡豆']);
    expect((await backend.getTasks()).map((t) => t.title)).toHaveLength(3);
    expect((await backend.getTask(tagged.id)).tags?.map((t) => t.id)).toEqual([tagId]);
  });

  it('feed：today 含任务与项目，项目计数本地计算', async () => {
    await backend.createTask({
      title: '今日任务',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-01',
    });
    const hubTask = await engine.create('project', {
      title: '装修',
      status: 'ACTIVE',
      start: 'ANYTIME',
      scheduledDate: '2026-01-01',
      trashedAt: null,
      completedAt: null,
      areaId: null,
      tagIds: [],
    });
    await engine.create('task', {
      title: '量尺寸',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId: hubTask,
      trashedAt: null,
      settledAt: null,
      tagIds: [],
    });

    const today = await backend.getFeed('today');
    const titles = today.map((item) => item.title);
    expect(titles).toContain('今日任务');
    expect(titles).toContain('装修');
    const project = today.find((item) => item.type === 'project');
    expect(project).toMatchObject({ taskTotalCount: 1, taskCompletedCount: 0 });
  });
});

describe('EngineTaskBackend（V2：Subtask / convert / emptyTrash 全离线）', () => {
  let engine: Engine;
  let backend: ReturnType<typeof createEngineTaskBackend>;

  beforeEach(async () => {
    const storage = await createNodeSqliteStorage(':memory:');
    const hub = new InMemorySyncHub();
    engine = await openEngine({
      storage,
      deviceId: 'dev-test',
      transport: hub.transportFor(USER),
    });
    backend = createEngineTaskBackend({ engine });
    setTaskBackend(backend);
  });

  it('Subtask CRUD 与重排全部本地：create/update/complete/取消/删除', async () => {
    const task = await backend.createTask({ title: '父任务' });
    const s1 = await backend.createSubtask(task.id, { title: '步骤一' });
    const s2 = await backend.createSubtask(task.id, { title: '步骤二' });
    expect(s1.position! < s2.position!).toBe(true);

    const detail = await backend.getTask(task.id);
    expect(detail.subtasks?.map((s) => s.title)).toEqual(['步骤一', '步骤二']);

    await backend.updateSubtask(s1.id, { title: '步骤一（改名）' });
    const completed = await backend.completeSubtask(s1.id);
    expect(completed.status).toBe(TaskStatus.COMPLETED);
    expect(completed.completedAt).not.toBeNull();

    await backend.reorderSubtasks(task.id, [s2.id, s1.id]);
    const reordered = await backend.getTask(task.id);
    expect(reordered.subtasks?.map((s) => s.id)).toEqual([s2.id, s1.id]);

    await backend.cancelSubtask(s2.id);
    expect((await backend.getTask(task.id)).subtasks?.find((s) => s.id === s2.id)?.status).toBe(
      TaskStatus.CANCELLED,
    );

    await backend.deleteSubtask(s1.id);
    expect((await backend.getTask(task.id)).subtasks?.map((s) => s.id)).toEqual([s2.id]);
  });

  it('Attachment 元数据全部本地：create（追加末尾、客户端 id 幂等）/ 改名 / 重排 / 删除', async () => {
    const task = await backend.createTask({ title: '报销' });
    const file = (name: string) => ({
      name,
      mimeType: 'application/pdf',
      size: 12,
      blobHash: 'a'.repeat(64),
    });
    const a1 = await backend.createAttachment(task.id, {
      ...file('a.pdf'),
      id: crypto.randomUUID(),
    });
    const a2 = await backend.createAttachment(task.id, file('b.pdf'));
    expect(a1.position! < a2.position!).toBe(true);
    expect((await backend.createAttachment(task.id, { ...file('a.pdf'), id: a1.id })).id).toBe(
      a1.id,
    );
    expect((await backend.getTask(task.id)).attachments?.map((a) => a.name)).toEqual([
      'a.pdf',
      'b.pdf',
    ]);

    expect((await backend.updateAttachment(a1.id, { name: '发票.pdf' })).name).toBe('发票.pdf');
    await backend.reorderAttachments(task.id, [a2.id, a1.id]);
    expect((await backend.getTask(task.id)).attachments?.map((a) => a.id)).toEqual([a2.id, a1.id]);
    await backend.deleteAttachment(a2.id);
    expect((await backend.getTask(task.id)).attachments?.map((a) => a.name)).toEqual(['发票.pdf']);
  });

  it('createSubtask：afterId 插入到其后、后续顺延；客户端 id 被采用且重复创建幂等', async () => {
    const task = await backend.createTask({ title: '父任务' });
    const s1 = await backend.createSubtask(task.id, { title: '一' });
    const s3 = await backend.createSubtask(task.id, { title: '三' });
    const id = crypto.randomUUID();
    const s2 = await backend.createSubtask(task.id, { title: '二', id, afterId: s1.id });
    expect(s2.id).toBe(id);
    // 以刚建的 id 为锚点连续插入
    await backend.createSubtask(task.id, { title: '二点五', afterId: id });

    const titles = async () => (await backend.getTask(task.id)).subtasks?.map((s) => s.title);
    expect(await titles()).toEqual(['一', '二', '二点五', '三']);
    const s3Row = (await backend.getTask(task.id)).subtasks?.find((s) => s.id === s3.id);
    // Position 只给新行分配，「三」不动
    expect(s3Row?.position).toBe(s3.position);

    await backend.createSubtask(task.id, { title: '二', id, afterId: s1.id });
    expect(await titles()).toEqual(['一', '二', '二点五', '三']);

    // 找不到的 afterId 退化为追加
    await backend.createSubtask(task.id, { title: '尾', afterId: 'missing' });
    expect((await titles())?.at(-1)).toBe('尾');
  });

  it('convert：断网也能转 Project，新 Project 继承字段、Subtask 提升为 Task、原 Task 干净消失', async () => {
    const tagId = await engine.create('tag', { title: '装修', color: '#3B82F6', parentId: null });
    const areaId = await engine.create('area', { title: '家', notes: null, tagIds: [] });
    const task = await backend.createTask({
      title: '重新装修',
      notes: '含木工',
      start: Start.ANYTIME,
      scheduledDate: '2026-06-01',
      dueDate: '2026-07-01',
      areaId,
      tagIds: [tagId],
    });
    await backend.createSubtask(task.id, { title: '找师傅' });
    const done = await backend.createSubtask(task.id, { title: '定方案' });
    await backend.completeSubtask(done.id);

    const project = await backend.convertTaskToProject(task.id);

    // 继承：标题/备注/日期/归属/标签/终态映射
    expect(project.title).toBe('重新装修');
    expect(project.notes).toBe('含木工');
    expect(project.scheduledDate).toBe('2026-06-01');
    expect(project.dueDate).toBe('2026-07-01');
    expect(project.areaId).toBe(areaId);
    expect(project.status).toBe(ProjectStatus.ACTIVE);
    expect(project.tags?.map((t) => t.id)).toEqual([tagId]);

    // 原 Task 干净消失（不在 Trash 留尸体）
    expect((await backend.getFeed('trash')).map((i) => i.title)).not.toContain('重新装修');
    await expect(backend.getTask(task.id)).rejects.toThrow();

    // Subtask 提升为完整 Task：继承标题/状态/了结时间，有归属落位 ANYTIME
    const promotedRows = (await engine.list('task')).filter(
      (row) => row.fields.projectId === project.id,
    );
    expect(promotedRows.map((r) => r.fields.title).sort()).toEqual(['定方案', '找师傅']);
    const settledRow = promotedRows.find((r) => r.fields.title === '定方案');
    expect(settledRow?.fields.status).toBe(TaskStatus.COMPLETED);
    expect(settledRow?.fields.settledAt).not.toBeNull();
    expect(promotedRows.every((r) => r.fields.start === Start.ANYTIME)).toBe(true);
    // 原 Subtask 行不残留
    expect(await engine.get('subtask', done.id)).toBeNull();

    // 终态映射：已完成 Task 转出 COMPLETED Project（仅 COMPLETED 映射）
    const doneTask = await backend.createTask({ title: '已完结任务' });
    await backend.completeTask(doneTask.id);
    const doneProject = await backend.convertTaskToProject(doneTask.id);
    expect(doneProject.status).toBe(ProjectStatus.COMPLETED);
    expect(doneProject.completedAt).not.toBeNull();
  });

  it('convert 收敛：A 转换后 B 同步看到同一结果（字段写 + 删除组合）', async () => {
    const hub = new InMemorySyncHub();
    const a = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-a',
      transport: hub.transportFor(USER),
    });
    const b = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-b',
      transport: hub.transportFor(USER),
    });
    const backendA = createEngineTaskBackend({ engine: a });

    const task = await backendA.createTask({ title: '升级房子' });
    await backendA.createSubtask(task.id, { title: '铺地板' });
    await backendA.createSubtask(task.id, { title: '刷墙' });
    await a.sync();
    await b.sync();

    await backendA.convertTaskToProject(task.id);
    await a.sync();
    await b.sync();

    // B 看到：原 Task 消失，新 Project 存在，提升的 Task 属于新 Project
    const projectRows = await b.list('project');
    expect(projectRows.map((r) => r.fields.title)).toEqual(['升级房子']);
    const tasks = await b.list('task');
    expect(tasks.map((r) => r.fields.projectId)).toEqual([projectRows[0].id, projectRows[0].id]);
    expect(await b.get('task', task.id)).toBeNull();
    expect(await b.list('subtask')).toHaveLength(0);
    await a.close();
    await b.close();
  });

  it('emptyTrash：物理删除跨设备生效（含 trashed Project 下属 Task 与级联 Subtask）', async () => {
    const hub = new InMemorySyncHub();
    const a = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-a',
      transport: hub.transportFor(USER),
    });
    const b = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-b',
      transport: hub.transportFor(USER),
    });
    const backendA = createEngineTaskBackend({ engine: a });

    const keep = await backendA.createTask({ title: '留下的' });
    const trashed = await backendA.createTask({ title: '要删的' });
    await backendA.deleteTask(trashed.id);
    const projectId = await a.create('project', {
      title: '废弃项目',
      status: 'ACTIVE',
      start: Start.ANYTIME,
    });
    const taskInProject = await a.create('task', {
      title: '项目内任务',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId,
      trashedAt: null,
      settledAt: null,
    });
    await a.create('subtask', { title: '级联子步骤', taskId: taskInProject, status: 'ACTIVE' });
    await a.update('project', projectId, { trashedAt: new Date().toISOString() });
    await a.sync();
    await b.sync();

    const result = await backendA.emptyTrash();
    expect(result.deletedTasks).toBe(2); // 要删的 + 项目内任务
    expect(result.deletedProjects).toBe(1);
    expect(await a.get('task', trashed.id)).toBeNull();
    expect(await a.get('project', projectId)).toBeNull();
    expect(await a.list('subtask')).toHaveLength(0);

    await a.sync();
    await b.sync();
    // 跨设备生效
    expect(await b.get('task', trashed.id)).toBeNull();
    expect(await b.get('project', projectId)).toBeNull();
    expect(await b.list('subtask')).toHaveLength(0);
    expect((await b.get('task', keep.id))?.fields.title).toBe('留下的');
    await a.close();
    await b.close();
  });
});

describe('EngineTaskBackend — Reminder 清理规则（reminders spec）', () => {
  let engine: Engine;
  let backend: ReturnType<typeof createEngineTaskBackend>;

  beforeEach(async () => {
    const storage = await createNodeSqliteStorage(':memory:');
    const hub = new InMemorySyncHub();
    engine = await openEngine({
      storage,
      deviceId: 'dev-reminder',
      transport: hub.transportFor(USER),
    });
    backend = createEngineTaskBackend({ engine });
    setTaskBackend(backend);
  });

  it('DATE 任务可设置/修改/关闭提醒；换日期保留提醒时刻', async () => {
    const task = await backend.createTask({
      title: '看牙医',
      start: Start.ANYTIME,
      scheduledDate: '2026-02-01',
    });
    expect(task.reminderTime).toBeNull();

    const withReminder = await backend.updateTask(task.id, { reminderTime: '09:00' });
    expect(withReminder.reminderTime).toBe('09:00');

    const changed = await backend.updateTask(task.id, { reminderTime: '18:30' });
    expect(changed.reminderTime).toBe('18:30');

    // DATE → DATE：只换日期，提醒时刻保留
    const moved = await backend.updateTask(task.id, {
      scheduledDate: '2026-03-05',
    });
    expect(moved.reminderTime).toBe('18:30');

    const off = await backend.updateTask(task.id, { reminderTime: null });
    expect(off.reminderTime).toBeNull();
  });

  it('清除计划日期（Someday / Clear）自动清除提醒', async () => {
    const task = await backend.createTask({
      title: '整理书架',
      start: Start.ANYTIME,
      scheduledDate: '2026-02-01',
    });
    await backend.updateTask(task.id, { reminderTime: '09:00' });

    const someday = await backend.updateTask(task.id, {
      start: Start.SOMEDAY,
    });
    expect(someday.reminderTime).toBeNull();

    // 重新设回 DATE + 提醒，再走 NONE
    await backend.updateTask(task.id, {
      start: Start.ANYTIME,
      scheduledDate: '2026-02-02',
    });
    await backend.updateTask(task.id, { reminderTime: '08:00' });
    const cleared = await backend.updateTask(task.id, {
      scheduledDate: null,
    });
    expect(cleared.reminderTime).toBeNull();
  });

  it('了结（完成/取消）与移入 Trash 清除提醒', async () => {
    const task = await backend.createTask({
      title: '缴水电费',
      start: Start.ANYTIME,
      scheduledDate: '2026-02-01',
    });
    await backend.updateTask(task.id, { reminderTime: '09:00' });

    expect((await backend.completeTask(task.id)).reminderTime).toBeNull();

    // 恢复为 ACTIVE 后提醒不会复活（数据已清除）
    await backend.uncompleteTask(task.id);
    const revived = await backend.getTask(task.id);
    expect(revived.reminderTime).toBeNull();

    await backend.updateTask(task.id, { reminderTime: '10:00' });
    expect((await backend.cancelTask(task.id)).reminderTime).toBeNull();

    await backend.uncancelTask(task.id);
    await backend.updateTask(task.id, { reminderTime: '10:00' });
    await backend.deleteTask(task.id);
    expect((await backend.getTask(task.id)).reminderTime).toBeNull();
  });

  it('reminderTime 走字段级 LWW：跨设备经 hub 收敛', async () => {
    const hub = new InMemorySyncHub();
    const a = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-a',
      transport: hub.transportFor(USER),
    });
    const b = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-b',
      transport: hub.transportFor(USER),
    });
    const backendA = createEngineTaskBackend({ engine: a });
    const task = await backendA.createTask({
      title: '跨设备提醒',
      start: Start.ANYTIME,
      scheduledDate: '2026-02-01',
    });
    await a.update('task', task.id, { reminderTime: '09:00' });
    await a.sync();
    await b.sync();
    expect((await b.get('task', task.id))?.fields.reminderTime).toBe('09:00');

    // B 端晚写胜出
    await new Promise((resolve) => setTimeout(resolve, 5));
    await b.update('task', task.id, { reminderTime: '20:00' });
    await b.sync();
    await a.sync();
    expect((await a.get('task', task.id))?.fields.reminderTime).toBe('20:00');
    await a.close();
    await b.close();
  });
});

describe('EngineTaskBackend — Repeating Tasks（recurring-tasks spec）', () => {
  let engine: Engine;
  let backend: ReturnType<typeof createEngineTaskBackend>;

  /** 相对当前 UTC 日的日期键（±N 天）。 */
  const utcDay = (offset: number): string =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  beforeEach(async () => {
    const storage = await createNodeSqliteStorage(':memory:');
    const hub = new InMemorySyncHub();
    engine = await openEngine({
      storage,
      deviceId: 'dev-repeat',
      transport: hub.transportFor(USER),
    });
    backend = createEngineTaskBackend({ engine });
    setTaskBackend(backend);
  });

  it('DATE 任务可设置/修改/清除规则；写入归一化为规范形；换日期保留规则', async () => {
    const task = await backend.createTask({
      title: '浇花',
      start: Start.ANYTIME,
      scheduledDate: '2026-02-01',
    });
    expect(task.repeatRule).toBeNull();

    // 冗余 weekdays（day 单位）被归一化剥离
    const withRule = await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled', weekdays: [1, 2] },
    });
    expect(withRule.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });

    // DATE → DATE：只换日期，规则保留
    const moved = await backend.updateTask(task.id, { scheduledDate: '2026-03-05' });
    expect(moved.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });

    // 非法规则对象被忽略（不写垃圾、不清除既有规则）
    const bogus = await backend.updateTask(task.id, {
      repeatRule: { unit: 'hour', interval: 1, anchor: 'scheduled' } as never,
    });
    expect(bogus.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });

    const off = await backend.updateTask(task.id, { repeatRule: null });
    expect(off.repeatRule).toBeNull();
  });

  it('清除计划日期（Someday / Clear）自动清除规则（规则无锚即无意义）', async () => {
    const task = await backend.createTask({
      title: '月度备份',
      start: Start.ANYTIME,
      scheduledDate: '2026-02-01',
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'month', interval: 1, anchor: 'completion' },
    });

    const someday = await backend.updateTask(task.id, { start: Start.SOMEDAY });
    expect(someday.repeatRule).toBeNull();

    await backend.updateTask(task.id, {
      start: Start.ANYTIME,
      scheduledDate: '2026-02-02',
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    const cleared = await backend.updateTask(task.id, {
      scheduledDate: null,
    });
    expect(cleared.repeatRule).toBeNull();
  });

  it('完成 → 立刻派生下一实例：复制集完整、子任务重置、逾期落 Today；父任务保留规则', async () => {
    const tagId = await engine.create('tag', { title: '家务', color: '#3B82F6', parentId: null });
    const task = await backend.createTask({
      title: '浇花',
      notes: '客厅绿植',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-2),
      tagIds: [tagId],
    });
    await backend.updateTask(task.id, {
      reminderTime: '09:00',
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    const sub1 = await backend.createSubtask(task.id, { title: '客厅' });
    await backend.createSubtask(task.id, { title: '阳台' });
    await backend.completeSubtask(sub1.id);

    const expectedId = deriveRepeatInstanceId(
      task.id,
      { unit: 'day', interval: 1, anchor: 'scheduled' },
      utcDay(-1),
    );

    await backend.completeTask(task.id);

    // 派生实例存在且 id 确定
    const instanceRow = await engine.get('task', expectedId);
    expect(instanceRow).not.toBeNull();
    const instance = await backend.getTask(expectedId);
    expect(instance.title).toBe('浇花');
    expect(instance.notes).toBe('客厅绿植');
    expect(instance.scheduledDate).toBe(utcDay(-1));
    expect(instance.start).toBe(Start.ANYTIME);
    expect(instance.scheduledDate).not.toBeNull();
    expect(instance.status).toBe(TaskStatus.ACTIVE);
    expect(instance.reminderTime).toBe('09:00'); // 提醒随实例延续
    expect(instance.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });
    expect(instance.repeatSourceId).toBe(task.id); // 派生来源（recurring-tasks-v2）
    expect(instance.tags?.map((t) => t.id)).toEqual([tagId]);
    // 子任务复制为派生实体并重置 ACTIVE
    expect(instance.subtasks).toHaveLength(2);
    expect(instance.subtasks?.every((s) => s.status === TaskStatus.ACTIVE)).toBe(true);
    expect(instance.subtasks?.map((s) => s.title).sort()).toEqual(['客厅', '阳台']);

    // 逾期实例（昨天）落 Today；父任务留在 Logbook 且保留规则作溯源
    expect((await backend.getFeed('today')).map((i) => i.id)).toContain(expectedId);
    const parent = await backend.getTask(task.id);
    expect(parent.status).toBe(TaskStatus.COMPLETED);
    expect(parent.reminderTime).toBeNull(); // 了结清除提醒（父任务）
    expect(parent.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });
  });

  it('未来实例落 Upcoming；anchor=completion 从完成日期推算', async () => {
    // anchor=scheduled：明天的任务完成后天出现 → Upcoming
    const fixed = await backend.createTask({
      title: '例会',
      start: Start.ANYTIME,
      scheduledDate: utcDay(1),
    });
    await backend.updateTask(fixed.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    await backend.completeTask(fixed.id);
    const fixedInstance = (await backend.getTasks({ view: 'upcoming' })).find(
      (t) => t.title === '例会',
    );
    expect(fixedInstance?.scheduledDate).toBe(utcDay(2));

    // anchor=completion：30 天前的任务，今天完成 → 明天出现
    const gap = await backend.createTask({
      title: '换床单',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-30),
    });
    await backend.updateTask(gap.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'completion' },
    });
    await backend.completeTask(gap.id);
    const gapInstance = (await backend.getTasks({ view: 'upcoming' })).find(
      (t) => t.title === '换床单',
    );
    expect(gapInstance?.scheduledDate).toBe(utcDay(1));
  });

  it('到达 until 日期链自动终结：完成后不派生实例', async () => {
    const task = await backend.createTask({
      title: '短期项目同步',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-5),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled', until: utcDay(-4) },
    });
    await backend.completeTask(task.id);
    // until 含当天：下一次出现 == until（utcDay(-4)）→ 仍派生（最后一次）
    expect((await engine.list('task')).filter((t) => t.id !== task.id)).toHaveLength(1);

    // until 早于下一次出现 → 链终结，不派生
    const last = await backend.createTask({
      title: '已到期的承诺',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-5),
    });
    await backend.updateTask(last.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled', until: utcDay(-5) },
    });
    await backend.completeTask(last.id);
    expect(
      (await engine.list('task')).filter((t) => t.id !== task.id && t.id !== last.id),
    ).toHaveLength(1);
  });

  it('取消不派生实例；取消后重开（uncancel）无副作用', async () => {
    const task = await backend.createTask({
      title: '戒掉的习惯',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-1),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    const cancelled = await backend.cancelTask(task.id);
    expect(cancelled.status).toBe(TaskStatus.CANCELLED);
    expect((await engine.list('task')).filter((t) => t.id !== task.id)).toHaveLength(0);

    // 重开：规则完整保留（Cancel 不清规则，与 Completed 同为 Logbook 溯源）
    const revived = await backend.uncancelTask(task.id);
    expect(revived.repeatRule).toEqual({ unit: 'day', interval: 1, anchor: 'scheduled' });
    expect((await engine.list('task')).filter((t) => t.id !== task.id)).toHaveLength(0);
  });

  it('重开不删除派生实例：实例上的编辑保留，再完成不重复派生（recurring-tasks-v2）', async () => {
    const task = await backend.createTask({
      title: '浇花',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-2),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    await backend.createSubtask(task.id, { title: '客厅' });
    await backend.completeTask(task.id);
    const instanceId = deriveRepeatInstanceId(
      task.id,
      { unit: 'day', interval: 1, anchor: 'scheduled' },
      utcDay(-1),
    );
    await backend.updateTask(instanceId, { notes: '记得换大盆' });

    const reopened = await backend.uncompleteTask(task.id);
    expect(reopened.status).toBe(TaskStatus.ACTIVE);
    const kept = await backend.getTask(instanceId);
    expect(kept.notes).toBe('记得换大盆');
    expect(kept.subtasks).toHaveLength(1);

    await backend.completeTask(task.id);
    expect((await engine.list('task')).filter((row) => row.id !== task.id)).toHaveLength(1);
  });

  it('anchor=completion：重开后隔天再完成不产生第二个实例', async () => {
    const task = await backend.createTask({
      title: '换床单',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-3),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'week', interval: 1, anchor: 'completion' },
    });
    await backend.completeTask(task.id);
    await backend.uncompleteTask(task.id);
    // 隔天完成：完成日不同 → 确定性 id 不同，靠 repeatSourceId 判定已派生
    await backend.completeTask(task.id, {
      settledAt: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect((await engine.list('task')).filter((row) => row.id !== task.id)).toHaveLength(1);
  });

  it('完成 → 取消 → 重开：派生实例保留', async () => {
    const task = await backend.createTask({
      title: '晨跑',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-1),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'completion' },
    });
    await backend.completeTask(task.id);
    await backend.cancelTask(task.id);
    await backend.uncancelTask(task.id);
    const instances = (await engine.list('task')).filter((row) => row.id !== task.id);
    expect(instances).toHaveLength(1);
    expect(instances[0].fields.repeatSourceId).toBe(task.id);
  });

  it('幂等派生：Logbook 恢复（Trash restore）后重新完成不产生重复实例', async () => {
    const task = await backend.createTask({
      title: '每周汇报',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-1),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
    });
    await backend.completeTask(task.id);
    const instanceId = deriveRepeatInstanceId(
      task.id,
      { unit: 'week', interval: 1, anchor: 'scheduled' },
      utcDay(6),
    );
    expect(await engine.get('task', instanceId)).not.toBeNull();

    // 从 Trash 捡回（不删派生实例）→ 重新完成：目标 id 已存在 → 幂等跳过
    await backend.deleteTask(task.id);
    await backend.restoreTask(task.id);
    await backend.completeTask(task.id);

    const tasks = await engine.list('task');
    expect(tasks).toHaveLength(2); // 父任务 + 唯一实例，无重复
    expect(await engine.get('task', instanceId)).not.toBeNull();
  });

  it('两台离线设备并发完成同一重复任务 → 同步后恰好一个实例（ADR 2026-09-23-deterministic-repeat-instance-ids）', async () => {
    const hub = new InMemorySyncHub();
    const a = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-a',
      transport: hub.transportFor(USER),
    });
    const b = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-b',
      transport: hub.transportFor(USER),
    });
    const backendA = createEngineTaskBackend({ engine: a });
    const backendB = createEngineTaskBackend({ engine: b });

    const task = await backendA.createTask({
      title: '跨设备重复',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-1),
    });
    await backendA.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    await backendA.createSubtask(task.id, { title: '子任务一' });
    await backendA.createSubtask(task.id, { title: '子任务二' });
    await backendA.createAttachment(task.id, {
      name: '模板.docx',
      mimeType: 'application/msword',
      size: 5,
      blobHash: 'b'.repeat(64),
    });
    await a.sync();
    await b.sync(); // B 拉到任务与规则后离线

    // 两台设备各自离线完成 → 各自本地派生（确定性 id 相同）
    await backendA.completeTask(task.id);
    await backendB.completeTask(task.id);

    await a.sync();
    await b.sync();
    await a.sync(); // 双向收敛

    const rowsA = await a.list('task');
    const rowsB = await b.list('task');
    expect(rowsA).toHaveLength(2); // 父任务 + 恰好一个实例
    expect(rowsB).toHaveLength(2);
    const instanceA = rowsA.find((row) => row.id !== task.id)!;
    const instanceB = rowsB.find((row) => row.id !== task.id)!;
    expect(instanceA.id).toBe(instanceB.id); // 同一逻辑实例
    expect(instanceA.fields.title).toBe('跨设备重复');
    // 实例作为普通 Task 走 LWW：字段一致
    expect(instanceB.fields.title).toBe('跨设备重复');
    expect(instanceA.fields.scheduledDate).toBe(instanceB.fields.scheduledDate);
    // 子任务集合同样收敛（ADR 2026-09-23-deterministic-repeat-instance-ids：子任务 id 也确定性派生）
    const subtasksA = (await a.list('subtask')).filter((s) => s.fields.taskId === instanceA.id);
    const subtasksB = (await b.list('subtask')).filter((s) => s.fields.taskId === instanceB.id);
    expect(subtasksA.map((s) => s.id).sort()).toEqual(subtasksB.map((s) => s.id).sort());
    expect(subtasksA).toHaveLength(2);
    // 附件同样确定性派生、指向同一 Blob（ADR 2026-10-07-task-attachments-and-blob-store）
    const attachmentsA = await a.list('attachment', { where: { taskId: instanceA.id } });
    const attachmentsB = await b.list('attachment', { where: { taskId: instanceB.id } });
    expect(attachmentsA.map((row) => row.id)).toEqual(attachmentsB.map((row) => row.id));
    expect(attachmentsA.map((row) => row.fields.blobHash)).toEqual(['b'.repeat(64)]);
    await a.close();
    await b.close();
  });

  it('跳过本次：逾期多轮落到今天、截止日平移、Subtask 重置；不新建实体', async () => {
    const task = await backend.createTask({
      title: '背单词',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-3),
      dueDate: utcDay(-1),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    const sub = await backend.createSubtask(task.id, { title: '复习' });
    await backend.completeSubtask(sub.id);

    const skipped = await backend.skipTask(task.id);
    expect(skipped.scheduledDate).toBe(utcDay(0));
    expect(skipped.dueDate).toBe(utcDay(2));
    expect(skipped.status).toBe(TaskStatus.ACTIVE);
    expect((await backend.getTask(task.id)).subtasks?.map((s) => s.status)).toEqual([
      TaskStatus.ACTIVE,
    ]);
    expect(await engine.list('task')).toHaveLength(1);

    // 计划日为今天 → 严格下一次
    expect((await backend.skipTask(task.id)).scheduledDate).toBe(utcDay(1));
  });

  it('改期即例外（recurring-tasks-v4）：保留出现日，完成后的下一次按原节奏；写规则即清空', async () => {
    const task = await backend.createTask({
      title: '周报',
      start: Start.ANYTIME,
      scheduledDate: '2027-01-04',
      dueDate: '2027-01-06',
    });
    const rule = { unit: 'day', interval: 7, anchor: 'scheduled' } as const;
    await backend.updateTask(task.id, { repeatRule: rule });

    const moved = await backend.updateTask(task.id, { scheduledDate: '2027-01-05' });
    expect(moved.occurrenceDate).toBe('2027-01-04');

    await backend.completeTask(task.id);
    const instance = (await backend.getFeed('upcoming')).find(
      (item) => item.type === 'task' && item.repeatSourceId === task.id,
    );
    expect(instance).toMatchObject({
      scheduledDate: '2027-01-11',
      dueDate: '2027-01-13',
      occurrenceDate: null,
    });

    // 更新规则：同次写规则，出现日清空，新日期成为锚点
    const retimed = await backend.updateTask(instance!.id, {
      scheduledDate: '2027-01-12',
      repeatRule: rule,
    });
    expect(retimed.occurrenceDate).toBeNull();
    const again = await backend.updateTask(instance!.id, { scheduledDate: '2027-01-13' });
    expect(again.occurrenceDate).toBe('2027-01-12');
  });

  it('提前生成下一份（recurring-tasks-v4）：写入下一个实例、来源不变；完成来源不再派生；不可重复生成', async () => {
    const task = await backend.createTask({
      title: '周报',
      start: Start.ANYTIME,
      scheduledDate: utcDay(1),
      dueDate: utcDay(2),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 7, anchor: 'scheduled' },
    });
    const sub = await backend.createSubtask(task.id, { title: '收集数据' });
    await backend.completeSubtask(sub.id);

    const copy = await backend.createNextCopy(task.id);
    expect(copy).toMatchObject({
      title: '周报',
      scheduledDate: utcDay(8),
      dueDate: utcDay(9),
      repeatSourceId: task.id,
      status: TaskStatus.ACTIVE,
    });
    expect((await backend.getTask(copy.id)).subtasks?.map((s) => s.status)).toEqual([
      TaskStatus.ACTIVE,
    ]);
    expect((await backend.getTask(task.id)).scheduledDate).toBe(utcDay(1));

    await expect(backend.createNextCopy(task.id)).rejects.toMatchObject({ reason: 'next-exists' });

    await backend.completeTask(task.id);
    expect(await engine.list('task', { where: { repeatSourceId: task.id } })).toHaveLength(1);
    // 下一份自己可以再往后生成
    expect((await backend.createNextCopy(copy.id)).scheduledDate).toBe(utcDay(15));
  });

  describe('完成后重复：提前生成下一份与真正完成', () => {
    const AFTER_3_DAYS = { unit: 'day', interval: 3, anchor: 'completion' } as const;

    const seed = async (scheduledOffset: number) => {
      const task = await backend.createTask({
        title: '换床单',
        start: Start.ANYTIME,
        scheduledDate: utcDay(scheduledOffset),
      });
      await backend.updateTask(task.id, { repeatRule: AFTER_3_DAYS });
      return task;
    };

    it('计划日期在未来：下一份从计划日期推算，晚于来源', async () => {
      const task = await seed(20);
      expect((await backend.createNextCopy(task.id)).scheduledDate).toBe(utcDay(23));
    });

    it('计划日期在今天：下一份从今天推算', async () => {
      const task = await seed(0);
      expect((await backend.createNextCopy(task.id)).scheduledDate).toBe(utcDay(3));
    });

    it('真正提前完成：仍从完成日推算', async () => {
      const task = await seed(20);
      await backend.completeTask(task.id);
      const [instance] = await engine.list('task', { where: { repeatSourceId: task.id } });
      expect(instance.fields.scheduledDate).toBe(utcDay(3));
    });
  });

  it('提前生成下一份不可用：无规则 / 已了结 / 链已终结', async () => {
    const plain = await backend.createTask({
      title: '普通',
      start: Start.ANYTIME,
      scheduledDate: utcDay(1),
    });
    await expect(backend.createNextCopy(plain.id)).rejects.toMatchObject({
      reason: 'not-repeating',
    });
    await backend.updateTask(plain.id, {
      repeatRule: { unit: 'day', interval: 7, anchor: 'scheduled', until: utcDay(2) },
    });
    await expect(backend.createNextCopy(plain.id)).rejects.toMatchObject({ reason: 'no-next' });
    await backend.updateTask(plain.id, {
      repeatRule: { unit: 'day', interval: 7, anchor: 'scheduled' },
    });
    await backend.completeTask(plain.id);
    await expect(backend.createNextCopy(plain.id)).rejects.toMatchObject({ reason: 'not-active' });
  });

  it('跳过最后一次：任务取消、不派生、Subtask 不动', async () => {
    const last = await backend.createTask({
      title: '最后一次',
      start: Start.ANYTIME,
      scheduledDate: utcDay(0),
    });
    await backend.updateTask(last.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled', until: utcDay(0) },
      reminderTime: '09:00',
    });
    const sub = await backend.createSubtask(last.id, { title: '复习' });
    await backend.completeSubtask(sub.id);

    const skipped = await backend.skipTask(last.id);
    expect(skipped.status).toBe(TaskStatus.CANCELLED);
    expect(skipped.scheduledDate).toBe(utcDay(0));
    expect(skipped.reminderTime).toBeNull();
    expect((await backend.getTask(last.id)).subtasks?.map((s) => s.status)).toEqual([
      TaskStatus.COMPLETED,
    ]);
    expect(await engine.list('task')).toHaveLength(1);
  });

  it('跳过本次不可用：下一次已存在 / 已了结', async () => {
    const task = await backend.createTask({
      title: '手滑',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-1),
    });
    await backend.updateTask(task.id, {
      repeatRule: { unit: 'day', interval: 1, anchor: 'scheduled' },
    });
    await backend.completeTask(task.id);
    await expect(backend.skipTask(task.id)).rejects.toMatchObject({ reason: 'not-active' });
    await backend.uncompleteTask(task.id); // 派生实例保留
    await expect(backend.skipTask(task.id)).rejects.toMatchObject({ reason: 'next-exists' });
    expect((await backend.getTask(task.id)).scheduledDate).toBe(utcDay(-1));
  });

  it('跳过与另一设备的完成并发：合并后只有一个存活的下一次', async () => {
    const hub = new InMemorySyncHub();
    const a = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-a',
      transport: hub.transportFor(USER),
    });
    const b = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-b',
      transport: hub.transportFor(USER),
    });
    const backendA = createEngineTaskBackend({ engine: a });
    const backendB = createEngineTaskBackend({ engine: b });
    const task = await backendA.createTask({
      title: '周报',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-1),
    });
    await backendA.updateTask(task.id, {
      repeatRule: { unit: 'week', interval: 1, anchor: 'scheduled' },
    });
    await a.sync();
    await b.sync();

    await backendA.skipTask(task.id);
    await backendB.completeTask(task.id);
    await a.sync();
    await b.sync();
    await a.sync();

    for (const engineX of [a, b]) {
      const active = (await engineX.list('task')).filter(
        (row) => row.fields.status === TaskStatus.ACTIVE && !row.fields.trashedAt,
      );
      expect(active).toHaveLength(1);
      expect(active[0].fields.scheduledDate).toBe(utcDay(6));
    }
    await a.close();
    await b.close();
  });

  it('派生实例在 Trash 中：重开再完成换新 id 重新派生，同步后存活', async () => {
    const rule = { unit: 'day', interval: 1, anchor: 'scheduled' } as const;
    const task = await backend.createTask({
      title: '手滑党',
      start: Start.ANYTIME,
      scheduledDate: utcDay(-2),
    });
    await backend.updateTask(task.id, { repeatRule: rule });
    await backend.completeTask(task.id);
    const plannedId = deriveRepeatInstanceId(task.id, rule, utcDay(-1));
    await backend.deleteTask(plannedId); // 用户丢弃了派生实例
    await backend.uncompleteTask(task.id);
    await backend.completeTask(task.id);

    const live = (await engine.list('task')).filter(
      (row) => row.id !== task.id && !row.fields.trashedAt,
    );
    expect(live).toHaveLength(1);
    expect(live[0].id).not.toBe(plannedId);
    expect(live[0].fields.repeatSourceId).toBe(task.id);

    await engine.sync();
    expect(await engine.get('task', live[0].id)).not.toBeNull();
  });
});

describe('EngineTaskBackend — Logbook 已完成项目折叠与父级联动重开（Things 3）', () => {
  let engine: Engine;
  let backend: ReturnType<typeof createEngineTaskBackend>;
  let projects: ReturnType<typeof createEngineProjectBackend>;

  beforeEach(async () => {
    const storage = await createNodeSqliteStorage(':memory:');
    engine = await openEngine({ storage, deviceId: 'dev-logbook-things3' });
    backend = createEngineTaskBackend({ engine });
    projects = createEngineProjectBackend({ engine });
  });

  it('Logbook 折叠已完成项目的子任务，重开项目后原已了结任务按原日期恢复显示（Things 3）', async () => {
    const project = await projects.createProject({ title: '项目 P' });
    const earlier = await backend.createTask({ title: '11号任务 A', projectId: project.id });
    const later = await backend.createTask({ title: '12号任务 B', projectId: project.id });
    const standalone = await backend.createTask({ title: '独立任务' });

    // 11 号先完成任务 A 与独立任务：项目未完成，任务 A 独立显示在 Logbook
    await backend.completeTask(earlier.id, { settledAt: '2026-10-11T10:00:00.000Z' });
    await backend.completeTask(standalone.id, { settledAt: '2026-10-11T09:00:00.000Z' });
    expect((await backend.getFeed('logbook')).map((i) => i.id)).toEqual([
      earlier.id,
      standalone.id,
    ]);
    expect((await backend.getTasks({ view: 'logbook' })).map((t) => t.id)).toEqual([
      earlier.id,
      standalone.id,
    ]);

    // 12 号完成项目 P（连同任务 B）：Logbook 只显示项目 P 与独立任务，A 与 B 收拢进项目内
    await projects.completeProject(project.id, { settleRemaining: 'completed' });
    expect((await backend.getFeed('logbook')).map((i) => i.id)).toEqual([
      project.id,
      standalone.id,
    ]);
    expect((await backend.getTasks({ view: 'logbook' })).map((t) => t.id)).toEqual([
      standalone.id,
    ]);

    // 点进项目页仍能读到所有已了结任务且保留各自原完成时间
    const inside = await backend.getTasks({ projectId: project.id, completed: true });
    expect(inside.find((t) => t.id === earlier.id)?.completedAt).toBe('2026-10-11T10:00:00.000Z');
    expect(inside.find((t) => t.id === later.id)?.status).toBe(TaskStatus.COMPLETED);

    // 重开项目 P：项目离开 Logbook，A 与 B 仍保持已完成并重新单独出现在 Logbook
    await projects.uncompleteProject(project.id);
    const logbookAfterReopen = (await backend.getFeed('logbook')).map((i) => i.id);
    expect(logbookAfterReopen).toContain(earlier.id);
    expect(logbookAfterReopen).toContain(later.id);
    expect(logbookAfterReopen).toContain(standalone.id);
    expect(logbookAfterReopen).not.toContain(project.id);
  });

  it('重开已完成项目 / 已归档分组中的任务时联动重开父级，其他已完成任务不动', async () => {
    const project = await projects.createProject({ title: '已完结项目' });
    const headingId = await engine.create('project-heading', {
      title: '阶段一',
      projectId: project.id,
      status: 'COMPLETED',
      completedAt: '2026-10-11T10:00:00.000Z',
      position: 'a0',
    });
    const t1 = await backend.createTask({ title: '任务 1', projectId: project.id });
    await engine.update('task', t1.id, { headingId });
    const t2 = await backend.createTask({ title: '任务 2', projectId: project.id });
    await projects.completeProject(project.id, { settleRemaining: 'completed' });
    // 也测已取消任务重开（uncancelTask）
    await backend.cancelTask(t2.id);

    // 重开 t1：父项目与已归档分组一并恢复 ACTIVE；t2 仍保持 CANCELLED 且重新出现在 Logbook
    await backend.uncompleteTask(t1.id);
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.ACTIVE);
    expect((await projects.getProject(project.id)).completedAt).toBeNull();
    expect((await engine.get('project-heading', headingId))?.fields.status).toBe('ACTIVE');
    expect((await backend.getTask(t2.id)).status).toBe(TaskStatus.CANCELLED);
    expect((await backend.getFeed('logbook')).map((i) => i.id)).toContain(t2.id);

    // 再次完成项目后，通过 uncancelTask 重开 t2 同样联动重开父项目
    await projects.completeProject(project.id, { settleRemaining: 'completed' });
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.COMPLETED);
    await backend.uncancelTask(t2.id);
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.ACTIVE);
  });

  it('在已完成项目内新建、移入、复制或放回活跃任务都会重开父项目；Trash 中重开不触碰父项目', async () => {
    const project = await projects.createProject({ title: '项目' });
    const seed = await backend.createTask({ title: '原任务', projectId: project.id });
    await projects.completeProject(project.id, { settleRemaining: 'completed' });

    // 1. 新建任务进入已完成项目 → 父项目重开
    const added = await backend.createTask({ title: '新增', projectId: project.id });
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.ACTIVE);

    // 2. 把活跃任务移入已完成项目 → 父项目重开
    await projects.completeProject(project.id, { settleRemaining: 'completed' });
    const outside = await backend.createTask({ title: '外部任务' });
    await backend.updateTask(outside.id, { projectId: project.id });
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.ACTIVE);

    // 3. 复制已完成项目内的已了结任务（副本为未完成） → 父项目重开
    await projects.completeProject(project.id, { settleRemaining: 'completed' });
    await backend.duplicateTask(seed.id);
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.ACTIVE);

    // 4. 在 Trash 中重开任务不重开外部已完成项目；放回该活跃任务后才重开父项目
    await projects.completeProject(project.id, { settleRemaining: 'completed' });
    await backend.deleteTask(added.id);
    await backend.uncompleteTask(added.id);
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.COMPLETED);
    await backend.restoreTask(added.id);
    expect((await projects.getProject(project.id)).status).toBe(ProjectStatus.ACTIVE);
  });
});

describe('EngineTaskBackend — 索引定位、列表计数与无全表扫描创建', () => {
  it('createTask 不触发整表 list("task")，支持 afterTaskId 一步定位，列表聚合返回 subtaskCount / attachmentCount', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-perf',
    });
    const backend = createEngineTaskBackend({ engine });

    const a = await backend.createTask({ title: 'A' });
    const c = await backend.createTask({ title: 'C' });

    const listSpy = vi.spyOn(engine, 'list');
    // 在 A 与 C 之间一步插入 B：不扫全表 task，直接落位 A 和 C 之间
    const b = await backend.createTask({ title: 'B' }, { afterTaskId: a.id });
    expect(
      listSpy.mock.calls.filter(
        ([entity, opts]) => entity === 'task' && (!opts || !opts.where),
      ),
    ).toHaveLength(0);

    await backend.createSubtask(b.id, { title: '子步骤 1' });
    await backend.createSubtask(b.id, { title: '子步骤 2' });
    await backend.createAttachment(b.id, {
      name: 'doc.pdf',
      mimeType: 'application/pdf',
      size: 128,
      blobHash: 'a'.repeat(64),
    });

    const list = await backend.getTasks({ view: 'inbox' });
    expect(list.map((t) => t.title)).toEqual(['A', 'B', 'C']);
    expect(list.map((t) => [t.subtaskCount, t.attachmentCount])).toEqual([
      [0, 0],
      [2, 1],
      [0, 0],
    ]);

    const feed = await backend.getFeed('inbox');
    const feedB = feed.find((item) => item.id === b.id);
    expect(feedB && feedB.type === 'task' ? [feedB.subtaskCount, feedB.attachmentCount] : null).toEqual([
      2, 1,
    ]);
  });
});
