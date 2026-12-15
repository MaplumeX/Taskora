/**
 * Repeat Instance 派生（recurring-tasks spec / ADR 2026-09-23-deterministic-repeat-instance-ids）：完成重复任务
 * 时派生下一个实例。实例一经创建即独立：重开来源任务不删除它
 * （recurring-tasks-v2）。设备与 hub（替 web 派生）共用：同一输入得到
 * 同一个确定性 id 与同一组字段，两端并发派生经 LWW 收敛。
 */

import { Start, TaskStatus, type RepeatRule } from '@taskora/shared';

import {
  deriveAttachmentId,
  deriveRepeatInstanceId,
  deriveSubtaskId,
  earlyAdvanceSettledAt,
  nextOccurrenceDate,
  skipOccurrenceDate,
} from '../repeat';
import { dateKeyOf, daysBetweenKeys, shiftDateKey, type CalendarZones } from './calendar';
import { occurrenceKeyOf } from './occurrence';
import { sortByEffectivePosition, type Positioned } from './order';
import { taskCancelPatch, type TaskFields, type TaskPatch } from './tasks';

export interface RepeatParent {
  id: string;
  title: string;
  notes: string | null;
  scheduledDate: unknown;
  /** 出现日（recurring-tasks-v4）：为空即等于计划日期；下一次从它推算。 */
  occurrenceDate?: unknown;
  /** 截止日期：实例按出现日的位移平移（保持提前量）。 */
  dueDate: unknown;
  /** 规范化后的规则（两端各自从存储解析）。 */
  repeatRule: RepeatRule | null;
  reminderTime: string | null;
  projectId: string | null;
  headingId: string | null;
  areaId: string | null;
  tagIds: readonly string[];
}

export interface RepeatParentSubtask extends Positioned {
  title: string;
}

export interface RepeatSubtaskFields {
  id: string;
  title: string;
  taskId: string;
  position: string | null;
  status: TaskStatus;
  settledAt: null;
}

/** 被复制的附件：元数据原样复制，指向同一 Blob（ADR 2026-10-07-task-attachments-and-blob-store）。 */
export interface RepeatParentAttachment extends Positioned {
  name: string;
  mimeType: string;
  size: number;
  blobHash: string;
}

export interface RepeatAttachmentFields {
  id: string;
  taskId: string;
  name: string;
  mimeType: string;
  size: number;
  blobHash: string;
  position: string | null;
}

/** 附件副本的字段：内容不变（同一 Blob），只换父任务与 id。 */
export function copyAttachment(
  attachment: RepeatParentAttachment,
  id: string,
  taskId: string,
): RepeatAttachmentFields {
  return {
    id,
    taskId,
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.size,
    blobHash: attachment.blobHash,
    position: attachment.position ?? null,
  };
}

/** 下一个实例的确定性 id（无规则 / 链已终结为 null）。 */
export function repeatInstanceId(
  parent: Pick<RepeatParent, 'id' | 'scheduledDate' | 'occurrenceDate' | 'repeatRule'>,
  settledAt: string | null,
  zones: CalendarZones,
): { id: string; occurrence: string } | null {
  const rule = parent.repeatRule;
  if (!rule) return null;
  const occurrence = nextOccurrenceDate(rule, {
    scheduledDate: dateKeyOf(parent.scheduledDate, zones),
    occurrenceDate: dateKeyOf(parent.occurrenceDate, zones),
    settledAt,
    timeZone: zones.timeZone,
    legacyDateTimeZone: zones.legacyDateTimeZone,
  });
  if (occurrence === null) return null; // 到达 until / 无锚：链终结
  return { id: deriveRepeatInstanceId(parent.id, rule, occurrence), occurrence };
}

/**
 * 完成时派生的实例：复制标题 / 备注 / 标签 / 提醒时刻 / 归属 / 规则，
 * 计划到下一个日期；截止日期按出现日的位移平移（与 Skip Occurrence
 * 同口径），来源没有截止日期则为 null；出现日为空（新实例即原定那天）；Subtask 复制并重置为未完成（序号决定确定性 id，
 * 按有效 Position——两端列表同一口径；新实例沿用原 Position）；附件
 * 同样按序号复制，指向同一 Blob（ADR 2026-10-07-task-attachments-and-blob-store）。
 *
 * 调用方先经 repeatDerivationTarget 决定跳过 / 用确定性 id / 换新 id，
 * 再用 subtasksFor / attachmentsFor(实际 id) 生成子实体。parent 取结算
 * 前的状态。
 */
export function planRepeatInstance(
  parent: RepeatParent,
  subtasks: readonly RepeatParentSubtask[],
  settledAt: string | null,
  zones: CalendarZones,
  attachments: readonly RepeatParentAttachment[] = [],
): {
  id: string;
  task: TaskFields;
  subtasksFor: (instanceId: string) => RepeatSubtaskFields[];
  attachmentsFor: (instanceId: string) => RepeatAttachmentFields[];
} | null {
  const target = repeatInstanceId(parent, settledAt, zones);
  if (!target) return null;
  const ordered = sortByEffectivePosition(subtasks);
  const orderedAttachments = sortByEffectivePosition(attachments);
  const occurrenceKey = occurrenceKeyOf(parent, zones);
  const dueKey = dateKeyOf(parent.dueDate, zones);
  const dueDate =
    occurrenceKey !== null && dueKey !== null
      ? shiftDateKey(dueKey, daysBetweenKeys(occurrenceKey, target.occurrence))
      : null;
  return {
    id: target.id,
    task: {
      title: parent.title,
      notes: parent.notes,
      start: Start.ANYTIME,
      scheduledDate: target.occurrence,
      reminderTime: parent.reminderTime,
      repeatRule: parent.repeatRule,
      repeatSourceId: parent.id,
      occurrenceDate: null,
      dueDate,
      status: TaskStatus.ACTIVE,
      settledAt: null,
      trashedAt: null,
      projectId: parent.projectId,
      headingId: parent.headingId,
      areaId: parent.areaId,
      tagIds: [...parent.tagIds],
      blockedByIds: [],
      graphPosition: null,
    },
    subtasksFor: (instanceId) =>
      ordered.map((subtask, index) => ({
        id: deriveSubtaskId(instanceId, index),
        title: subtask.title,
        taskId: instanceId,
        position: subtask.position ?? null,
        status: TaskStatus.ACTIVE,
        settledAt: null,
      })),
    attachmentsFor: (instanceId) =>
      orderedAttachments.map((attachment, index) =>
        copyAttachment(attachment, deriveAttachmentId(instanceId, index), instanceId),
      ),
  };
}

/** 确定性 id 在存储里的现状。 */
export type PlannedIdState = 'absent' | 'live' | 'trashed' | 'compacted';

/**
 * 派生的落地决策（设备与 REST 共用，recurring-tasks-v2 issue 01）：
 *
 * - 来源已有未进 Trash 的派生实例（按 repeatSourceId）→ skip：重开后再
 *   完成、anchor=completion 换日再完成都不重复派生；
 * - 确定性 id 上已有未进 Trash 的行 → skip：另一端并发派生，或
 *   repeatSourceId 出现之前派生的存量实例；
 * - 确定性 id 的行在 Trash，或已被 compact → fresh：用户主动丢弃了上一
 *   个实例，重新派生只能换新 id（ADR 2026-09-20-device-initiated-delete-requests 唯一的复活路径）；
 * - 否则 → planned：用确定性 id（并发派生经 LWW 收敛，ADR 2026-09-23-deterministic-repeat-instance-ids）。
 */
export function repeatDerivationTarget(input: {
  hasLinkedInstance: boolean;
  plannedId: PlannedIdState;
}): 'skip' | 'planned' | 'fresh' {
  if (input.hasLinkedInstance || input.plannedId === 'live') return 'skip';
  if (input.plannedId === 'absent') return 'planned';
  return 'fresh';
}

// ---------- 提前生成下一份（recurring-tasks-v4） ----------

/** 判定提前生成下一份需要的来源字段。 */
export interface RepeatNextCopySource {
  id: string;
  status: unknown;
  trashedAt: unknown;
  scheduledDate: unknown;
  occurrenceDate?: unknown;
  /** 规范化后的规则。 */
  repeatRule: RepeatRule | null;
}

/**
 * 提前生成下一份时当作完成时刻传给派生的值：anchor=completion 从今天推算，
 * 计划日期在未来时从计划日期推算（为 null），保证下一份晚于来源。
 */
export function nextCopySettledAt(
  source: Pick<RepeatNextCopySource, 'scheduledDate' | 'repeatRule'>,
  now: string,
  zones: CalendarZones,
): string | null {
  if (!source.repeatRule) return now;
  return earlyAdvanceSettledAt(source.repeatRule, {
    scheduledDate: dateKeyOf(source.scheduledDate, zones),
    now,
    timeZone: zones.timeZone,
    legacyDateTimeZone: zones.legacyDateTimeZone,
  });
}

/**
 * 提前生成下一份（Create Next Copy，对齐 Things 3.23）的阻断原因；可用时
 * 为 null。下一份就是完成时会派生的那个 Repeat Instance（完成时刻见
 * nextCopySettledAt），提前写入；
 * 之后来源完成时因已有派生实例而不再派生。原因同 Skip Occurrence：
 * not-repeating / not-active / next-exists（已生成过）/ no-next（链在下一次
 * 之前终结）。
 */
export function nextCopyBlock(
  source: RepeatNextCopySource,
  hasLinkedInstance: boolean,
  now: string,
  zones: CalendarZones,
): RepeatSkipBlock | null {
  if (!source.repeatRule || dateKeyOf(source.scheduledDate, zones) === null) {
    return 'not-repeating';
  }
  if (source.status !== TaskStatus.ACTIVE || source.trashedAt) return 'not-active';
  if (hasLinkedInstance) return 'next-exists';
  return repeatInstanceId(source, nextCopySettledAt(source, now, zones), zones) === null
    ? 'no-next'
    : null;
}

// ---------- 跳过本次（recurring-tasks-v2 issue 02） ----------

/**
 * 不可跳过的原因：
 * - not-repeating：无规则或没有计划日期；
 * - not-active：已了结或在 Trash；
 * - no-next：链在下一次之前终结（until）——任务的跳过不再因此受阻（改为取消），
 *   只有没有取消态的 Project 仍用它；
 * - next-exists：该任务已有未进 Trash 的派生实例（撤销完成后留下的），
 *   跳过会在同一天叠出两条。
 */
export type RepeatSkipBlock = 'not-repeating' | 'not-active' | 'no-next' | 'next-exists';

export class RepeatSkipBlockedError extends Error {
  readonly name = 'RepeatSkipBlockedError';

  constructor(readonly reason: RepeatSkipBlock) {
    super(`Cannot skip occurrence: ${reason}`);
  }
}

export interface RepeatSkipSource {
  status: unknown;
  trashedAt: unknown;
  scheduledDate: unknown;
  /** 出现日（recurring-tasks-v4）：为空即等于计划日期。 */
  occurrenceDate?: unknown;
  dueDate: unknown;
  /** 规范化后的规则。 */
  repeatRule: RepeatRule | null;
}

/**
 * 跳过本次：计划日期原地推进到下一个出现日（目标见 skipOccurrenceDate），
 * 出现日清空，已有截止日期按出现日到目标的天数平移；不新建实体、不进 Logbook。调用方另把
 * 该任务的全部 Subtask 置回 ACTIVE（subtaskStatusPatch）。
 *
 * 已是最后一次（链在下一次之前终结）时 ends 为真：patch 为取消，任务以
 * 已取消进 Logbook、链就此结束（取消不派生）；Subtask 不动，同取消。
 */
export function planRepeatSkip(
  task: RepeatSkipSource,
  hasLinkedInstance: boolean,
  now: string,
  zones: CalendarZones,
): { patch: TaskPatch; ends: boolean } | { blocked: RepeatSkipBlock } {
  const rule = task.repeatRule;
  const scheduledKey = dateKeyOf(task.scheduledDate, zones);
  if (!rule || scheduledKey === null) {
    return { blocked: 'not-repeating' };
  }
  if (task.status !== TaskStatus.ACTIVE || task.trashedAt) return { blocked: 'not-active' };
  if (hasLinkedInstance) return { blocked: 'next-exists' };
  const occurrenceKey = occurrenceKeyOf(task, zones) ?? scheduledKey;
  const occurrence = skipOccurrenceDate(rule, {
    scheduledDate: scheduledKey,
    occurrenceDate: dateKeyOf(task.occurrenceDate, zones),
    now,
    timeZone: zones.timeZone,
    legacyDateTimeZone: zones.legacyDateTimeZone,
  });
  if (occurrence === null) return { patch: taskCancelPatch(now), ends: true };
  const patch: TaskPatch = { scheduledDate: occurrence };
  if (task.occurrenceDate != null) patch.occurrenceDate = null;
  const dueKey = dateKeyOf(task.dueDate, zones);
  if (dueKey !== null) {
    patch.dueDate = shiftDateKey(dueKey, daysBetweenKeys(occurrenceKey, occurrence));
  }
  return { patch, ends: false };
}
