import { afterEach, describe, expect, it } from 'vitest';
import { openEngine } from '@taskora/engine';
import { createNodeSqliteStorage } from '@taskora/engine/node';

import { setTaskBackend } from './task-backend';
import { createTask, getTask, updateTask } from './tasks.api';
import { createEngineTaskBackend } from '../engine/task-backend.engine';

describe('tasks.api 按 ID 创建屏障', () => {
  afterEach(() => {
    setTaskBackend(undefined);
  });

  it('预生成 UUID 的 createTask 尚未落库时，同 ID 的 updateTask / getTask 自动等待而不报 Task not found', async () => {
    const engine = await openEngine({
      storage: await createNodeSqliteStorage(':memory:'),
      deviceId: 'dev-barrier',
    });
    const inner = createEngineTaskBackend({ engine });

    let releaseCreate!: () => void;
    const createStarted = new Promise<void>((resolve) => {
      setTaskBackend({
        ...inner,
        async createTask(data, options) {
          resolve();
          await new Promise<void>((done) => {
            releaseCreate = done;
          });
          return inner.createTask(data, options);
        },
      });
    });

    const id = '11111111-1111-4111-8111-111111111111';
    const creating = createTask({ id, title: '' });
    await createStarted;

    // 模拟用户在 createTask 落库前瞬间输入标题并触发读取
    const updating = updateTask(id, { title: '极速输入标题' });
    const reading = getTask(id);

    releaseCreate();

    await creating;
    const updated = await updating;
    const detail = await reading;

    expect(updated.title).toBe('极速输入标题');
    expect(detail.id).toBe(id);
    expect((await engine.get('task', id))?.fields.title).toBe('极速输入标题');
  });
});
