import { describe, expect, it, vi } from 'vitest';
import {
  LocalReplica,
  openEngine,
  positionBetween,
  type HubChange,
  type SqlStatement,
  type SqlStorage,
} from '../src';
import { createNodeSqliteStorage } from '../src/node';

function remoteTaskChange(id: string, title: string, position: string, hlc: string): HubChange {
  return {
    kind: 'entity',
    entity: 'task',
    id,
    fields: { title, status: 'ACTIVE', start: 'INBOX', position },
    clocks: { title: hlc, status: hlc, start: hlc, position: hlc },
  };
}

describe('LocalReplica 并发优先级、批处理与索引/聚合查询', () => {
  it('create 经单次 runBatch 原子提交，不拆成多次写 IPC', async () => {
    const base = await createNodeSqliteStorage(':memory:');
    const runBatch = vi.spyOn(base, 'runBatch');
    const run = vi.spyOn(base, 'run');
    const engine = await openEngine({ storage: base, deviceId: 'dev-1' });
    runBatch.mockClear();
    run.mockClear();

    const id = await engine.create('task', { title: '单批创建', position: 'a0' });

    expect(runBatch).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    expect((await engine.get('task', id))?.fields.title).toBe('单批创建');
    expect(await engine.pendingCount()).toBe(1);
  });

  it('本地高优先级写可插队抢占大批量远端同步的后续分片', async () => {
    const base = await createNodeSqliteStorage(':memory:');
    let releaseFirstChunk: (() => void) | null = null;
    const firstChunkStarted = new Promise<void>((resolve) => {
      const origRunBatch = base.runBatch!.bind(base);
      let syncBatchCalls = 0;
      base.runBatch = async (statements: readonly SqlStatement[]) => {
        const isBigSyncChunk = statements.length >= 100;
        if (isBigSyncChunk) {
          syncBatchCalls += 1;
          if (syncBatchCalls === 1) {
            resolve();
            await new Promise<void>((done) => {
              releaseFirstChunk = done;
            });
          }
        }
        return origRunBatch(statements);
      };
    });

    const replica = new LocalReplica(base, { deviceId: 'dev-1' });
    await replica.init();

    // 450 条远端变更会被拆成 200 + 200 + 50 三片
    const changes: HubChange[] = Array.from({ length: 450 }, (_, i) =>
      remoteTaskChange(`r-${i}`, `远端 ${i}`, `a${String(i).padStart(4, '0')}`, '1700000000000:0:hub'),
    );

    const order: string[] = [];
    const syncPromise = replica.applyRemoteBatch(changes, 450).then(() => order.push('sync-done'));

    await firstChunkStarted;
    // 第一片正在执行时发起本地新建：必须抢在后续分片之前完成
    const localCreate = replica
      .create('task', { title: '本地优先创建', position: 'z0' })
      .then((id) => {
        order.push('local-create');
        return id;
      });

    releaseFirstChunk!();
    const createdId = await localCreate;
    await syncPromise;

    expect(order).toEqual(['local-create', 'sync-done']);
    expect((await replica.get('task', createdId))?.fields.title).toBe('本地优先创建');
    expect(await replica.getCursor()).toBe(450);
    expect((await replica.list('task')).length).toBe(451);
  });

  it('supportsConcurrentReads 为 true 时公共读不被进行中的写事务阻塞', async () => {
    const base = await createNodeSqliteStorage(':memory:');
    let releaseBatch: (() => void) | null = null;
    const origRunBatch = base.runBatch!.bind(base);
    const batchStarted = new Promise<void>((resolve) => {
      base.runBatch = async (statements) => {
        resolve();
        await new Promise<void>((done) => {
          releaseBatch = done;
        });
        return origRunBatch(statements);
      };
    });
    const concurrentStorage: SqlStorage = {
      ...base,
      supportsConcurrentReads: true,
      writeAll: (sql, params) => base.all(sql, params),
    };

    const replica = new LocalReplica(concurrentStorage, { deviceId: 'dev-1' });
    await replica.init();

    const writePromise = replica.create('task', { title: '写事务进行中', position: 'a0' });
    await batchStarted;

    // 写事务尚未释放时，并发读应立即返回，不卡在 readGate
    const readDuringWrite = await replica.list('task');
    expect(Array.isArray(readDuringWrite)).toBe(true);

    releaseBatch!();
    await writePromise;
    expect((await replica.list('task')).length).toBe(1);
  });

  it('maxPosition、positionNeighbors、countByField 与 nonEmptyJsonArray 查询准确', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-1',
    });

    expect(await engine.maxPosition('task')).toBeNull();
    expect(await engine.positionNeighbors('task', 'missing')).toBeNull();

    const p1 = positionBetween(null, null);
    const p2 = positionBetween(p1, null);
    const p3 = positionBetween(p2, null);
    const t1 = await engine.create('task', { title: 'T1', position: p1, blockedByIds: [] });
    const t2 = await engine.create('task', { title: 'T2', position: p2, blockedByIds: [t1] });
    const t3 = await engine.create('task', { title: 'T3', position: p3 });

    expect(await engine.maxPosition('task')).toBe(p3);
    expect(await engine.positionNeighbors('task', t1)).toEqual({ after: p1, next: p2 });
    expect(await engine.positionNeighbors('task', t3)).toEqual({ after: p3, next: null });

    await engine.create('subtask', { taskId: t1, title: 'S1', position: p1 });
    await engine.create('subtask', { taskId: t1, title: 'S2', position: p2 });
    await engine.create('subtask', { taskId: t2, title: 'S3', position: p1 });

    expect(await engine.countByField('subtask', 'taskId', [t1, t2, t3])).toEqual({
      [t1]: 2,
      [t2]: 1,
    });
    expect(await engine.countByField('subtask', 'taskId', [])).toEqual({});

    const withDeps = await engine.list('task', {
      where: { blockedByIds: { nonEmptyJsonArray: true } },
    });
    expect(withDeps.map((row) => row.id)).toEqual([t2]);
  });
});
