/**
 * 每域 backend seam 级测试（spec「Testing Decisions」）：断言 Engine 实现
 * 与 REST 实现的语义对齐（bucket 解析、视图过滤、终态/恢复语义、排序、
 * 删除原语的引用清理），仿 task-backend.engine.test.ts 先例。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import { InMemorySyncHub, openEngine, type Engine } from '@taskora/engine';
import { createNodeSqliteStorage } from '@taskora/engine/node';
import { HeadingStatus, ProjectStatus, Start, TaskStatus } from '@taskora/shared';

import { createEngineProjectBackend } from './project-backend.engine';
import { createEngineAreaBackend } from './area-backend.engine';
import { createEngineTagBackend } from './tag-backend.engine';
import { createEngineProjectHeadingBackend } from './project-heading-backend.engine';
import { createEngineTaskBackend } from './task-backend.engine';

const USER = 'user-1';

describe('每域 Engine backends（V2：全实体离线）', () => {
  let engine: Engine;
  let projects: ReturnType<typeof createEngineProjectBackend>;
  let areas: ReturnType<typeof createEngineAreaBackend>;
  let tags: ReturnType<typeof createEngineTagBackend>;
  let headings: ReturnType<typeof createEngineProjectHeadingBackend>;
  let tasks: ReturnType<typeof createEngineTaskBackend>;
  let hub: InMemorySyncHub;

  beforeEach(async () => {
    const storage = await createNodeSqliteStorage(':memory:');
    hub = new InMemorySyncHub();
    engine = await openEngine({
      storage,
      deviceId: 'dev-test',
      transport: hub.transportFor(USER),
    });
    projects = createEngineProjectBackend({ engine });
    areas = createEngineAreaBackend({ engine });
    tags = createEngineTagBackend({ engine });
    headings = createEngineProjectHeadingBackend({ engine });
    tasks = createEngineTaskBackend({ engine });
  });

  it('Project：create start 解析（总是 ANYTIME，带日期也是），计数本地计算', async () => {
    const p1 = await projects.createProject({ title: '普通项目' });
    expect(p1.start).toBe(Start.ANYTIME);
    expect(p1.status).toBe(ProjectStatus.ACTIVE);
    expect(p1.taskTotalCount).toBe(0);

    const dated = await projects.createProject({
      title: '日程项目',
      start: Start.ANYTIME,
      scheduledDate: '2026-01-02',
    });
    expect(dated.start).toBe(Start.ANYTIME);
    expect(dated.scheduledDate).not.toBeNull();

    // 计数口径：非 trashed task 总数 / 已了结数
    const projectId = p1.id;
    await engine.create('task', {
      title: 't1',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId,
      trashedAt: null,
      settledAt: null,
    });
    await engine.create('task', {
      title: 't2',
      status: 'COMPLETED',
      start: 'ANYTIME',
      projectId,
      trashedAt: null,
      settledAt: '2026-01-01T00:00:00.000Z',
    });
    await engine.create('task', {
      title: 'trashed',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId,
      trashedAt: '2026-01-01T00:00:00.000Z',
      settledAt: null,
    });
    const detail = await projects.getProject(projectId);
    expect(detail.taskTotalCount).toBe(2);
    expect(detail.taskCompletedCount).toBe(1);
  });

  it('Project：软删级联（project + 下属 task 一起进 Trash）、恢复一并捡回；单独删掉的任务不被捡回', async () => {
    const project = await projects.createProject({ title: '要删的项目' });
    const taskId = await engine.create('task', {
      title: '下属任务',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId: project.id,
      trashedAt: null,
      settledAt: null,
    });

    await projects.deleteProject(project.id);
    expect((await projects.getProjects()).map((p) => p.title)).toEqual([]);
    expect((await engine.get('task', taskId))?.fields.trashedAt).not.toBeNull();

    await projects.restoreProject(project.id);
    expect((await projects.getProjects()).map((p) => p.title)).toEqual(['要删的项目']);
    expect((await engine.get('task', taskId))?.fields.trashedAt).toBeNull();

    // 恢复后项目处于未删状态：项目再入 Trash（级联 now2）期间，任务被
    // 单独捡回又单独删除（时间戳 now3 ≠ now2）→ 恢复项目时不应捡回它
    await projects.deleteProject(project.id);
    // 级联判定按 trashedAt 时间戳相等：保证 now3 与 now2 不落在同一毫秒
    await new Promise((resolve) => setTimeout(resolve, 2));
    await tasks.restoreTask(taskId);
    await tasks.deleteTask(taskId);
    await projects.restoreProject(project.id);
    expect((await engine.get('task', taskId))?.fields.trashedAt).not.toBeNull();
  });

  it('Project：Trash 中改日期即放回并级联捡回任务；改标题不放回', async () => {
    const project = await projects.createProject({ title: '要删的项目' });
    const taskId = await engine.create('task', {
      title: '下属任务',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId: project.id,
      trashedAt: null,
      settledAt: null,
    });
    await projects.deleteProject(project.id);

    await projects.updateProject(project.id, { title: '改名' });
    expect((await engine.get('project', project.id))?.fields.trashedAt).not.toBeNull();

    await projects.updateProject(project.id, { dueDate: '2026-10-01' });
    expect((await engine.get('project', project.id))?.fields.trashedAt).toBeNull();
    expect((await engine.get('task', taskId))?.fields.trashedAt).toBeNull();
  });

  it('Project：完成/重开语义与拖拽重排（Position 生效）', async () => {
    const a = await projects.createProject({ title: 'A' });
    const b = await projects.createProject({ title: 'B' });
    const c = await projects.createProject({ title: 'C' });
    expect((await projects.getProjects()).map((p) => p.title)).toEqual(['A', 'B', 'C']);

    const completed = await projects.completeProject(a.id);
    expect(completed.status).toBe(ProjectStatus.COMPLETED);
    expect(completed.completedAt).not.toBeNull();

    const reopened = await projects.uncompleteProject(a.id);
    expect(reopened.status).toBe(ProjectStatus.ACTIVE);
    expect(reopened.completedAt).toBeNull();

    await projects.reorderProjects([c.id, a.id, b.id]);
    expect((await projects.getProjects()).map((p) => p.title)).toEqual(['C', 'A', 'B']);
  });

  it('Area：增删改 + 重排；删除时其下项目与任务进 Trash，areaId 引用按 SetNull 清理', async () => {
    const area = await areas.createArea({ title: '工作' });
    const moved = await areas.createArea({ title: '生活' });
    expect((await areas.getAreas()).map((a) => a.title)).toEqual(['工作', '生活']);

    await areas.updateArea(area.id, { notes: '九到六' });
    expect((await areas.getArea(area.id)).notes).toBe('九到六');

    await areas.reorderAreas([moved.id, area.id]);
    expect((await areas.getAreas()).map((a) => a.title)).toEqual(['生活', '工作']);

    const projectId = await engine.create('project', {
      title: 'P',
      status: 'ACTIVE',
      start: 'ANYTIME',
      areaId: area.id,
    });
    const taskId = await engine.create('task', {
      title: 'T',
      status: 'ACTIVE',
      start: 'ANYTIME',
      areaId: area.id,
      trashedAt: null,
      settledAt: null,
    });
    const projectTaskId = await engine.create('task', {
      title: 'PT',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId,
      trashedAt: null,
      settledAt: null,
    });
    const otherTaskId = await engine.create('task', {
      title: 'O',
      status: 'ACTIVE',
      start: 'ANYTIME',
      areaId: moved.id,
      trashedAt: null,
      settledAt: null,
    });
    await areas.deleteArea(area.id);
    expect(await engine.get('area', area.id)).toBeNull();
    const task = await engine.get('task', taskId);
    expect(task?.fields.areaId).toBeNull();
    expect(task?.fields.trashedAt).not.toBeNull();
    const project = await engine.get('project', projectId);
    expect(project?.fields.areaId).toBeNull();
    expect(project?.fields.trashedAt).toBe(task?.fields.trashedAt);
    expect((await engine.get('task', projectTaskId))?.fields.trashedAt).toBe(
      task?.fields.trashedAt,
    );
    expect((await engine.get('task', otherTaskId))?.fields.trashedAt).toBeNull();
  });

  it('Tag：增删改；可挂父 Tag；删父 Tag 后子 Tag 提升为顶层（SetNull 语义）', async () => {
    const context = await tags.createTag({ title: '语境' });
    const urgent = await tags.createTag({ title: '紧急', color: '#FF0000', parentId: context.id });
    expect(urgent).toMatchObject({ color: '#FF0000', parentId: context.id });

    await tags.updateTag(urgent.id, { color: '#00FF00' });
    expect((await tags.getTag(urgent.id)).color).toBe('#00FF00');
    await tags.updateTag(urgent.id, { parentId: null });
    expect((await tags.getTag(urgent.id)).parentId).toBeNull();
    await tags.updateTag(urgent.id, { parentId: context.id });
    // 不能挂到自己或后代下面；父 Tag 必须存在
    await expect(tags.updateTag(context.id, { parentId: urgent.id })).rejects.toThrow();
    await expect(tags.updateTag(context.id, { parentId: context.id })).rejects.toThrow();
    await expect(tags.createTag({ title: 'x', parentId: 'missing' })).rejects.toThrow();

    await tags.deleteTag(context.id);
    expect(await engine.get('tag', context.id)).toBeNull();
    expect((await engine.get('tag', urgent.id))?.fields.parentId).toBeNull();

    await tags.deleteTag(urgent.id);
    expect(await engine.get('tag', urgent.id)).toBeNull();
  });

  it('Tag：拖拽重排（写 Position）', async () => {
    const a = await tags.createTag({ title: 'a' });
    const b = await tags.createTag({ title: 'b' });
    const c = await tags.createTag({ title: 'c' });
    await tags.reorderTags([a.id, c.id, b.id]);
    expect((await tags.getTags()).map((tag) => tag.title)).toEqual(['a', 'c', 'b']);
  });

  it('Area 重排：只给被移动的行分配新 Position，读序只看 Position', async () => {
    const a = await areas.createArea({ title: 'a' });
    const b = await areas.createArea({ title: 'b' });
    const c = await areas.createArea({ title: 'c' });
    const before = new Map((await areas.getAreas()).map((area) => [area.id, area.position]));

    await areas.reorderAreas([b.id, c.id, a.id]);
    const after = await areas.getAreas();
    expect(after.map((area) => area.title)).toEqual(['b', 'c', 'a']);
    expect(after.find((area) => area.id === b.id)?.position).toBe(before.get(b.id));
    expect(after.find((area) => area.id === c.id)?.position).toBe(before.get(c.id));
  });

  it('ProjectHeading：增改/归档/取消归档；删除软删下属 tasks 并物理删 heading', async () => {
    const project = await projects.createProject({ title: '项目' });
    const h1 = await headings.createProjectHeading({ projectId: project.id, title: '阶段一' });
    const h2 = await headings.createProjectHeading({ projectId: project.id, title: '阶段二' });
    expect(h1.position! < h2.position!).toBe(true);

    // 非本项目的 heading 查询校验归属（404 同语义）
    await expect(headings.getProjectHeadings('no-such-project')).rejects.toThrow();

    await headings.updateProjectHeading(h1.id, { title: '筹备' });
    expect((await headings.getProjectHeadings(project.id)).map((h) => h.title)).toEqual([
      '筹备',
      '阶段二',
    ]);

    // 归档：完成其下 ACTIVE tasks + heading 终态
    const taskId = await engine.create('task', {
      title: '归档目标',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId: project.id,
      trashedAt: null,
      settledAt: null,
    });
    await engine.update('task', taskId, { headingId: h1.id });
    const archived = await headings.archiveProjectHeading(h1.id);
    expect(archived.status).toBe(HeadingStatus.COMPLETED);
    expect((await engine.get('task', taskId))?.fields.status).toBe(TaskStatus.COMPLETED);
    expect((await headings.getProjectHeadings(project.id)).map((h) => h.title)).toEqual(['阶段二']);
    // Quick Find 的导航目标只有未归档的
    expect((await headings.getActiveHeadings()).map((h) => h.id)).toEqual([h2.id]);
    expect(
      (await headings.getProjectHeadings(project.id, { includeArchived: true })).map(
        (h) => h.title,
      ),
    ).toEqual(['筹备', '阶段二']);

    await headings.unarchiveProjectHeading(h1.id);
    expect((await headings.getProjectHeadings(project.id)).map((h) => h.title)).toEqual([
      '筹备',
      '阶段二',
    ]);

    // 删除：软删下属直接 tasks，heading 物理消失
    await headings.deleteProjectHeading(h2.id);
    expect(await engine.get('project-heading', h2.id)).toBeNull();
  });

  it('Heading convert：新 Project 继承源 Project 的 areaId，tasks 移入新 Project', async () => {
    const areaId = await engine.create('area', { title: 'A', notes: null, tagIds: [] });
    const project = await projects.createProject({ title: '源项目', areaId });
    const heading = await headings.createProjectHeading({ projectId: project.id, title: '子方向' });
    const taskId = await engine.create('task', {
      title: '搬走的任务',
      status: 'ACTIVE',
      start: 'ANYTIME',
      projectId: project.id,
      trashedAt: null,
      settledAt: null,
    });
    await engine.update('task', taskId, { headingId: heading.id });

    const newProject = await headings.convertProjectHeadingToProject(heading.id);
    expect(newProject.title).toBe('子方向');
    expect(newProject.areaId).toBe(areaId);
    const task = await engine.get('task', taskId);
    expect(task?.fields.projectId).toBe(newProject.id);
    expect(task?.fields.headingId).toBeNull();
    expect(await engine.get('project-heading', heading.id)).toBeNull();
  });

  it('Heading move：分组排到目标项目分组末尾，其下任务（含已完成）随之换项目、保留分组', async () => {
    const source = await projects.createProject({ title: '源项目' });
    const target = await projects.createProject({ title: '目标项目' });
    const existing = await headings.createProjectHeading({ projectId: target.id, title: '已有' });
    const heading = await headings.createProjectHeading({ projectId: source.id, title: '搬家' });
    const taskIds = await Promise.all(
      ['ACTIVE', 'COMPLETED'].map((status) =>
        engine.create('task', {
          title: status,
          status,
          start: 'ANYTIME',
          projectId: source.id,
          headingId: heading.id,
          trashedAt: null,
          settledAt: null,
        }),
      ),
    );

    const moved = await headings.moveProjectHeading(heading.id, target.id);
    expect(moved.projectId).toBe(target.id);
    expect((await headings.getProjectHeadings(target.id)).map((h) => h.id)).toEqual([
      existing.id,
      heading.id,
    ]);
    expect(await headings.getProjectHeadings(source.id)).toEqual([]);
    for (const taskId of taskIds) {
      const task = await engine.get('task', taskId);
      expect(task?.fields.projectId).toBe(target.id);
      expect(task?.fields.headingId).toBe(heading.id);
    }
  });

  it('断网全功能 + 恢复联网收敛：两台设备经同一 hub 达到一致', async () => {
    const hub = new InMemorySyncHub();
    const open = async (name: string) =>
      openEngine({
        storage: await createNodeSqliteStorage(':memory:'),
        deviceId: name,
        transport: hub.transportFor(USER),
      });
    const a = await open('dev-a');
    const b = await open('dev-b');
    const projectsA = createEngineProjectBackend({ engine: a });
    const areasA = createEngineAreaBackend({ engine: a });
    const tagsA = createEngineTagBackend({ engine: a });
    const projectsB = createEngineProjectBackend({ engine: b });
    const areasB = createEngineAreaBackend({ engine: b });
    const tagsB = createEngineTagBackend({ engine: b });

    // 断网（transport 拔线由 flush 失败体现：直接不 sync 就是离线写）
    const area = await areasA.createArea({ title: '领域' });
    const tag = await tagsA.createTag({ title: '标签' });
    const project = await projectsA.createProject({
      title: '项目',
      areaId: area.id,
      tagIds: [tag.id],
    });
    await projectsA.updateProject(project.id, { notes: '离线备注' });
    await projectsA.completeProject(project.id);

    await a.sync();
    await b.sync();

    // 收敛：B 读到同样的领域/标签/项目（含完成终态与标签解析）
    expect((await areasB.getAreas()).map((x) => x.title)).toEqual(['领域']);
    expect((await tagsB.getTags()).map((x) => x.title)).toEqual(['标签']);
    const seen = await projectsB.getProject(project.id);
    expect(seen.title).toBe('项目');
    expect(seen.notes).toBe('离线备注');
    expect(seen.status).toBe(ProjectStatus.COMPLETED);
    expect(seen.areaId).toBe(area.id);
    expect(seen.tags?.map((t) => t.id)).toEqual([tag.id]);

    // B 离线重排并同步回去，A 收敛
    await projectsA.createProject({ title: '第二个' });
    await a.sync();
    await b.sync();
    const all = await projectsB.getProjects();
    await projectsB.reorderProjects([...all.map((p) => p.id)].reverse());
    await b.sync();
    await a.sync();
    expect((await projectsA.getProjects()).map((p) => p.title)).toEqual(
      (await projectsB.getProjects()).map((p) => p.title),
    );
    expect((await projectsA.getProjects()).map((p) => p.title)).toEqual(['第二个', '项目']);
    await a.close();
    await b.close();
  });

  it('Task 换 Project：headingId 解除（对齐 REST 的 heading disconnect）', async () => {
    const source = await projects.createProject({ title: '源' });
    const target = await projects.createProject({ title: '目标' });
    const heading = await headings.createProjectHeading({ projectId: source.id, title: '分组' });
    const taskId = await engine.create('task', {
      title: '在分组里的任务',
      status: TaskStatus.ACTIVE,
      start: 'ANYTIME',
      projectId: source.id,
      headingId: heading.id,
      trashedAt: null,
      settledAt: null,
    });

    await tasks.updateTask(taskId, { projectId: target.id });
    expect((await engine.get('task', taskId))?.fields.headingId).toBeNull();

    // 同项目内的 projectId 写入（值未变）不动 headingId
    const other = await engine.create('task', {
      title: '同项目任务',
      status: TaskStatus.ACTIVE,
      start: 'ANYTIME',
      projectId: source.id,
      headingId: heading.id,
      trashedAt: null,
      settledAt: null,
    });
    await tasks.updateTask(other, { projectId: source.id });
    expect((await engine.get('task', other))?.fields.headingId).toBe(heading.id);
  });

  it('Project compact：副本级联移除其 ProjectHeading，不留孤儿', async () => {
    const project = await projects.createProject({ title: '带分组的项目' });
    const heading = await headings.createProjectHeading({
      projectId: project.id,
      title: '分组',
    });
    const otherProject = await projects.createProject({ title: '别的项目' });
    const otherHeading = await headings.createProjectHeading({
      projectId: otherProject.id,
      title: '别家的分组',
    });
    await engine.sync();

    await engine.delete('project', [project.id]);

    // 级联删除本项目的 heading；其它项目的 heading 不受影响
    expect(await engine.get('project-heading', heading.id)).toBeNull();
    expect(await engine.get('project-heading', otherHeading.id)).not.toBeNull();

    // Delete Request flush 到 hub → 广播 Compact（含级联 heading）
    await engine.sync();

    // 跨设备：另一台设备同步后也不含孤儿 heading
    const other = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-other',
      transport: hub.transportFor(USER),
    });
    await other.sync();
    expect(await other.get('project-heading', heading.id)).toBeNull();
    expect(await other.get('project-heading', otherHeading.id)).not.toBeNull();
    await other.close();
  });

  it('Heading 布局重排：只写变化的 position/headingId，副本读序反映视觉顺序且跨设备收敛', async () => {
    const projectId = (await projects.createProject({ title: '布局' })).id;
    const h1 = await headings.createProjectHeading({ projectId, title: 'H1' });
    const h2 = await headings.createProjectHeading({ projectId, title: 'H2' });
    const makeTask = (title: string, headingId: string | null) =>
      engine.create('task', {
        title,
        projectId,
        headingId,
        status: TaskStatus.ACTIVE,
        start: 'ANYTIME',
        trashedAt: null,
        settledAt: null,
      });
    const u1 = await makeTask('u1', null);
    const a1 = await makeTask('a1', h1.id);
    const a2 = await makeTask('a2', h1.id);
    const b1 = await makeTask('b1', h2.id);
    await engine.sync();

    // 重排：H2 分组提到 H1 前，H1 组内倒序；ungrouped 始终在最前
    // （normalizeLayout 惯例：视觉顺序 = ungrouped → 各 heading 分组）
    await headings.reorderProjectHeadingLayout({
      projectId,
      ungroupedTaskIds: [u1],
      groups: [
        { headingId: h2.id, taskIds: [b1] },
        { headingId: h1.id, taskIds: [a2, a1] },
      ],
    });

    // 副本读序（position）= 视觉顺序。回归：只写 sortOrder 不写 position
    // 时，本地副本读序不变，拖拽看起来「没有反应」。
    expect((await engine.list('task')).map((row) => row.fields.title)).toEqual([
      'u1',
      'b1',
      'a2',
      'a1',
    ]);

    // 分组归属不变、分组顺序写进 heading 的 Position
    const byTitle = new Map(
      (await engine.list('task')).map((row) => [row.fields.title as string, row]),
    );
    expect(byTitle.get('b1')!.fields.headingId).toBe(h2.id);
    expect(byTitle.get('a1')!.fields.headingId).toBe(h1.id);
    expect((await headings.getProjectHeadings(projectId)).map((heading) => heading.id)).toEqual([
      h2.id,
      h1.id,
    ]);

    // 再次提交同一布局：没有任何写（Outbox 不增长）
    await engine.sync();
    await headings.reorderProjectHeadingLayout({
      projectId,
      ungroupedTaskIds: [u1],
      groups: [
        { headingId: h2.id, taskIds: [b1] },
        { headingId: h1.id, taskIds: [a2, a1] },
      ],
    });
    expect(await engine.pendingCount()).toBe(0);

    // 跨设备收敛：另一台设备 bootstrap 后读序一致（hub 快照携带 position）
    await engine.sync();
    const other = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-other',
      transport: hub.transportFor(USER),
    });
    await other.bootstrap();
    expect((await other.list('task')).map((row) => row.fields.title)).toEqual([
      'u1',
      'b1',
      'a2',
      'a1',
    ]);
    await other.close();
  });

  it('Later Project：稍后项目内的任务不进 Anytime / Someday，有日期的任务照常进 Today / Upcoming', async () => {
    const someday = await projects.createProject({ title: '某天', start: Start.SOMEDAY });
    const future = await projects.createProject({
      title: '未来',
      start: Start.ANYTIME,
      scheduledDate: '2099-01-01',
    });
    const active = await projects.createProject({ title: '活跃' });

    const inSomeday = await tasks.createTask({ title: 'S1', projectId: someday.id });
    const inFuture = await tasks.createTask({ title: 'F1', projectId: future.id });
    const inActive = await tasks.createTask({ title: 'A1', projectId: active.id });
    const somedayTask = await tasks.createTask({
      title: 'S2',
      projectId: someday.id,
      start: Start.SOMEDAY,
    });
    const datedInSomeday = await tasks.createTask({
      title: 'D1',
      projectId: someday.id,
      start: Start.ANYTIME,
      scheduledDate: '2020-01-01',
    });

    const ids = (items: { id: string }[]) => items.map((item) => item.id);
    const anytime = ids(await tasks.getFeed('anytime'));
    expect(anytime).toContain(inActive.id);
    expect(anytime).not.toContain(inSomeday.id);
    expect(anytime).not.toContain(inFuture.id);
    expect(ids(await tasks.getTasks({ view: 'anytime' }))).not.toContain(inSomeday.id);
    expect(ids(await tasks.getFeed('someday'))).not.toContain(somedayTask.id);
    expect(ids(await tasks.getFeed('today'))).toContain(datedInSomeday.id);

    // 项目转为活跃后任务原样回来（任务字段未被改写）
    await projects.updateProject(someday.id, { start: Start.ANYTIME });
    const after = ids(await tasks.getFeed('anytime'));
    expect(after).toContain(inSomeday.id);
    expect(ids(await tasks.getFeed('someday'))).toContain(somedayTask.id);
  });

  it('Area Heading：区域支持创建分组标题、布局重排、跨项目/区域移动、转项目与区域删除级联', async () => {
    const areaA = await areas.createArea({ title: '工作' });
    const areaB = await areas.createArea({ title: '生活' });
    const proj = await projects.createProject({ title: '发布', areaId: areaA.id });

    // 1. 区域内创建分组标题与直属任务，并按布局重排
    const h1 = await headings.createProjectHeading({ areaId: areaA.id, title: '本周重点' });
    const h2 = await headings.createProjectHeading({ areaId: areaA.id, title: '待跟进' });
    expect(h1.projectId).toBeNull();
    expect(h1.areaId).toBe(areaA.id);
    expect((await headings.getProjectHeadings({ areaId: areaA.id })).map((h) => h.id)).toEqual([
      h1.id,
      h2.id,
    ]);

    const t1 = await tasks.createTask({ title: 'A1', areaId: areaA.id, headingId: h1.id });
    const t2 = await tasks.createTask({ title: 'A2', areaId: areaA.id });
    expect(t1.headingId).toBe(h1.id);

    await headings.reorderProjectHeadingLayout({
      areaId: areaA.id,
      ungroupedTaskIds: [],
      groups: [
        { headingId: h2.id, taskIds: [t2.id] },
        { headingId: h1.id, taskIds: [t1.id] },
      ],
    });
    expect((await headings.getProjectHeadings({ areaId: areaA.id })).map((h) => h.id)).toEqual([
      h2.id,
      h1.id,
    ]);
    expect((await tasks.getTask(t2.id)).headingId).toBe(h2.id);

    // 2. 任务换区域或移入项目时清空 headingId
    await tasks.updateTask(t2.id, { areaId: areaB.id });
    expect((await tasks.getTask(t2.id)).headingId).toBeNull();
    await tasks.updateTask(t2.id, { areaId: areaA.id });

    // 3. 分组在区域与项目间移动：任务随分组切换归属并保留分组归属
    const movedToProject = await headings.moveProjectHeading(h1.id, { projectId: proj.id });
    expect(movedToProject.projectId).toBe(proj.id);
    expect(movedToProject.areaId).toBeNull();
    const t1InProject = await tasks.getTask(t1.id);
    expect(t1InProject.projectId).toBe(proj.id);
    expect(t1InProject.areaId).toBeNull();
    expect(t1InProject.headingId).toBe(h1.id);

    const movedToAreaB = await headings.moveProjectHeading(h1.id, { areaId: areaB.id });
    expect(movedToAreaB.projectId).toBeNull();
    expect(movedToAreaB.areaId).toBe(areaB.id);
    const t1InAreaB = await tasks.getTask(t1.id);
    expect(t1InAreaB.projectId).toBeNull();
    expect(t1InAreaB.areaId).toBe(areaB.id);
    expect(t1InAreaB.headingId).toBe(h1.id);

    // 4. 区域分组转项目：新项目继承源区域，其下任务移入新项目且清空 areaId 与 headingId
    const converted = await headings.convertProjectHeadingToProject(h1.id);
    expect(converted.title).toBe('本周重点');
    expect(converted.areaId).toBe(areaB.id);
    const t1Converted = await tasks.getTask(t1.id);
    expect(t1Converted.projectId).toBe(converted.id);
    expect(t1Converted.areaId).toBeNull();
    expect(t1Converted.headingId).toBeNull();

    // 5. 删除区域时级联物理删除该区域的分组标题，不留孤儿
    await areas.deleteArea(areaA.id);
    expect(await engine.get('project-heading', h2.id)).toBeNull();
  });

  it('Area Heading Projects：项目可归入区域分组、原子重排保全局槽位、移动/转项目拦截、归档/删除级联与自动取消归档', async () => {
    const areaA = await areas.createArea({ title: '工作' });
    const areaB = await areas.createArea({ title: '生活' });
    const h1 = await headings.createProjectHeading({ areaId: areaA.id, title: 'Q1' });
    const h2 = await headings.createProjectHeading({ areaId: areaA.id, title: 'Q2' });

    const pB1 = await projects.createProject({ title: '生活项目', areaId: areaB.id });
    const p1 = await projects.createProject({ title: 'P1', areaId: areaA.id, headingId: h1.id });
    const p2 = await projects.createProject({ title: 'P2', areaId: areaA.id });
    const p1Task = await tasks.createTask({ title: 'P1内任务', projectId: p1.id });
    expect(p1.headingId).toBe(h1.id);

    // 1. 原子布局重排：P2 进 h2，h2 移到 h1 前，生活项目的全局槽位不变
    await headings.reorderProjectHeadingLayout({
      areaId: areaA.id,
      ungroupedTaskIds: [],
      ungroupedProjectIds: [],
      groups: [
        { headingId: h2.id, taskIds: [], projectIds: [p2.id] },
        { headingId: h1.id, taskIds: [], projectIds: [p1.id] },
      ],
    });
    expect((await projects.getProject(p2.id)).headingId).toBe(h2.id);
    expect((await projects.getProjects()).map((p) => p.id)).toEqual([pB1.id, p2.id, p1.id]);

    // 2. 含未删项目时禁止移入其他项目或转为项目；允许移往其他区域（项目随分组换 areaId）
    await expect(headings.moveProjectHeading(h1.id, { projectId: pB1.id })).rejects.toThrow();
    await expect(headings.convertProjectHeadingToProject(h1.id)).rejects.toThrow();
    await headings.moveProjectHeading(h1.id, { areaId: areaB.id });
    const p1Moved = await projects.getProject(p1.id);
    expect(p1Moved.areaId).toBe(areaB.id);
    expect(p1Moved.headingId).toBe(h1.id);

    // 3. 归档含活跃项目的分组：项目及其活跃任务一并完成；重开项目内任务联动重开项目并取消归档分组
    await headings.archiveProjectHeading(h1.id);
    expect((await engine.get('project-heading', h1.id))?.fields.status).toBe(HeadingStatus.COMPLETED);
    expect((await projects.getProject(p1.id)).status).toBe(ProjectStatus.COMPLETED);
    expect((await tasks.getTask(p1Task.id)).status).toBe(TaskStatus.COMPLETED);

    await tasks.uncompleteTask(p1Task.id);
    expect((await projects.getProject(p1.id)).status).toBe(ProjectStatus.ACTIVE);
    expect((await engine.get('project-heading', h1.id))?.fields.status).toBe(HeadingStatus.ACTIVE);

    // 4. 复制项目沿用 headingId，项目换区域清空 headingId
    const copy = await projects.duplicateProject(p1.id);
    expect(copy.headingId).toBe(h1.id);
    await projects.updateProject(copy.id, { areaId: areaA.id });
    expect((await projects.getProject(copy.id)).headingId).toBeNull();

    // 5. 删除分组：其下项目与项目内任务进 Trash，分组物理删除
    await headings.deleteProjectHeading(h1.id);
    expect(await engine.get('project-heading', h1.id)).toBeNull();
    expect((await projects.getProject(p1.id)).trashedAt).not.toBeNull();
    expect((await projects.getProject(p1.id)).headingId).toBeNull();
    expect((await tasks.getTask(p1Task.id)).trashedAt).not.toBeNull();
  });
});
