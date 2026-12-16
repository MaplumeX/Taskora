import type {
  CreateSmartListDto,
  SmartListResponseDto,
  SmartListRuleGroup,
  TaskResponseDto,
  UpdateSmartListDto,
} from '@taskora/shared';

import {
  currentSmartListBackend,
  type SmartListDraftPreview,
} from './smart-list-backend';

export function getSmartLists(): Promise<SmartListResponseDto[]> {
  return currentSmartListBackend().getSmartLists();
}

export function getSmartList(id: string): Promise<SmartListResponseDto> {
  return currentSmartListBackend().getSmartList(id);
}

export function getSmartListTasks(id: string): Promise<TaskResponseDto[]> {
  return currentSmartListBackend().getSmartListTasks(id);
}

export function getSmartListCounts(
  ids?: readonly string[],
): Promise<Record<string, number>> | null {
  const fn = currentSmartListBackend().getSmartListCounts;
  return fn ? fn(ids) : null;
}

export function countSmartListDraft(rules: SmartListRuleGroup): Promise<number> | null {
  const fn = currentSmartListBackend().countSmartListDraft;
  return fn ? fn(rules) : null;
}

export function previewSmartListDraft(
  rules: SmartListRuleGroup,
  limit = 5,
): Promise<SmartListDraftPreview> | null {
  const fn = currentSmartListBackend().previewSmartListDraft;
  return fn ? fn(rules, limit) : null;
}

export function createSmartList(data: CreateSmartListDto): Promise<SmartListResponseDto> {
  return currentSmartListBackend().createSmartList(data);
}

export function updateSmartList(
  id: string,
  data: UpdateSmartListDto,
): Promise<SmartListResponseDto> {
  return currentSmartListBackend().updateSmartList(id, data);
}

export function deleteSmartList(id: string): Promise<void> {
  return currentSmartListBackend().deleteSmartList(id);
}

export function reorderSmartLists(orderedIds: string[]): Promise<void> {
  return currentSmartListBackend().reorderSmartLists(orderedIds);
}
