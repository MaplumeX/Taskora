/**
 * Task API — REST 实现的转发层。
 *
 * 真正的 HTTP 实现在 `tasks.api.rest.ts`；这里按当前注入的 TaskBackend
 * （默认 REST，桌面端注入 Engine，见 `task-backend.ts`）转发。导出名与
 * 签名保持不变，既有 import 无需改动。
 */

import { currentTaskBackend, type CreateTaskOptions } from './task-backend';

export type { CreateTaskOptions, TaskQuery, TaskSearchOptions } from './task-backend';
export type { TaskView } from './tasks.api.rest';

// Per-ID creation barrier: follow-up reads/edits targeting a pre-generated UUID await
// the in-flight createTask before hitting Engine/REST, preventing Task-not-found races.
// See ADR 2026-12-21-local-replica-concurrency-and-instant-task-creation.
const pendingCreates = new Map<string, Promise<unknown>>();

async function awaitPendingCreate(id: string): Promise<void> {
  const pending = pendingCreates.get(id);
  if (!pending) return;
  try {
    await pending;
  } catch {
    // 创建本身失败时交由后续调用正常报错
  }
}

async function awaitPendingCreates(ids: readonly string[]): Promise<void> {
  if (pendingCreates.size === 0) return;
  const waiting: Promise<unknown>[] = [];
  for (const id of ids) {
    const pending = pendingCreates.get(id);
    if (pending) waiting.push(pending);
  }
  if (waiting.length > 0) await Promise.allSettled(waiting);
}

export function getTasks(...args: Parameters<typeof import('./tasks.api.rest').getTasks>) {
  return currentTaskBackend().getTasks(...args);
}

export function searchTasks(...args: Parameters<typeof import('./tasks.api.rest').searchTasks>) {
  return currentTaskBackend().searchTasks(...args);
}

export async function getTask(...args: Parameters<typeof import('./tasks.api.rest').getTask>) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().getTask(...args);
}

export async function createTask(
  data: Parameters<typeof import('./tasks.api.rest').createTask>[0],
  options?: CreateTaskOptions,
) {
  const promise = currentTaskBackend().createTask(data, options);
  const id = data.id;
  if (!id) return promise;
  pendingCreates.set(id, promise);
  try {
    return await promise;
  } finally {
    if (pendingCreates.get(id) === promise) pendingCreates.delete(id);
  }
}

export async function updateTask(...args: Parameters<typeof import('./tasks.api.rest').updateTask>) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().updateTask(...args);
}

export async function updateTaskGraphPositions(
  ...args: Parameters<typeof import('./tasks.api.rest').updateTaskGraphPositions>
) {
  await awaitPendingCreates(args[0].map((patch) => patch.id));
  return currentTaskBackend().updateTaskGraphPositions(...args);
}

export async function deleteTask(...args: Parameters<typeof import('./tasks.api.rest').deleteTask>) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().deleteTask(...args);
}

export async function restoreTask(...args: Parameters<typeof import('./tasks.api.rest').restoreTask>) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().restoreTask(...args);
}

export async function completeTask(
  ...args: Parameters<typeof import('./tasks.api.rest').completeTask>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().completeTask(...args);
}

export async function uncompleteTask(
  ...args: Parameters<typeof import('./tasks.api.rest').uncompleteTask>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().uncompleteTask(...args);
}

export async function cancelTask(...args: Parameters<typeof import('./tasks.api.rest').cancelTask>) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().cancelTask(...args);
}

export async function uncancelTask(
  ...args: Parameters<typeof import('./tasks.api.rest').uncancelTask>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().uncancelTask(...args);
}

export async function skipTask(...args: Parameters<typeof import('./tasks.api.rest').skipTask>) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().skipTask(...args);
}

export async function createNextCopy(id: string) {
  if (pendingCreates.has(id)) await awaitPendingCreate(id);
  return currentTaskBackend().createNextCopy(id);
}

export async function duplicateTask(
  ...args: Parameters<typeof import('./tasks.api.rest').duplicateTask>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().duplicateTask(...args);
}

export async function reorderTasks(
  ...args: Parameters<typeof import('./tasks.api.rest').reorderTasks>
) {
  await awaitPendingCreates(args[0]);
  return currentTaskBackend().reorderTasks(...args);
}

export async function reorderFeed(
  ...args: Parameters<typeof import('./tasks.api.rest').reorderFeed>
) {
  await awaitPendingCreates(args[0].filter((item) => item.type === 'task').map((item) => item.id));
  return currentTaskBackend().reorderFeed(...args);
}

export async function convertTaskToProject(
  ...args: Parameters<typeof import('./tasks.api.rest').convertTaskToProject>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().convertTaskToProject(...args);
}

export async function createSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').createSubtask>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().createSubtask(...args);
}

export function updateSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').updateSubtask>
) {
  return currentTaskBackend().updateSubtask(...args);
}

export function deleteSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').deleteSubtask>
) {
  return currentTaskBackend().deleteSubtask(...args);
}

export function completeSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').completeSubtask>
) {
  return currentTaskBackend().completeSubtask(...args);
}

export function uncompleteSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').uncompleteSubtask>
) {
  return currentTaskBackend().uncompleteSubtask(...args);
}

export function cancelSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').cancelSubtask>
) {
  return currentTaskBackend().cancelSubtask(...args);
}

export function uncancelSubtask(
  ...args: Parameters<typeof import('./tasks.api.rest').uncancelSubtask>
) {
  return currentTaskBackend().uncancelSubtask(...args);
}

export function reorderSubtasks(
  ...args: Parameters<typeof import('./tasks.api.rest').reorderSubtasks>
) {
  return currentTaskBackend().reorderSubtasks(...args);
}

export async function createAttachment(
  ...args: Parameters<typeof import('./tasks.api.rest').createAttachment>
) {
  if (pendingCreates.has(args[0])) await awaitPendingCreate(args[0]);
  return currentTaskBackend().createAttachment(...args);
}

export function updateAttachment(
  ...args: Parameters<typeof import('./tasks.api.rest').updateAttachment>
) {
  return currentTaskBackend().updateAttachment(...args);
}

export function deleteAttachment(
  ...args: Parameters<typeof import('./tasks.api.rest').deleteAttachment>
) {
  return currentTaskBackend().deleteAttachment(...args);
}

export function reorderAttachments(
  ...args: Parameters<typeof import('./tasks.api.rest').reorderAttachments>
) {
  return currentTaskBackend().reorderAttachments(...args);
}
