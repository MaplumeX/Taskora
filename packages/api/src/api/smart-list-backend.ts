import type {
  CreateSmartListDto,
  SmartListResponseDto,
  SmartListRuleGroup,
  TaskResponseDto,
  UpdateSmartListDto,
} from '@taskora/shared';

import * as rest from './smart-lists.api.rest';

export interface SmartListDraftPreviewTask {
  id: string;
  title: string;
  dueDate?: string | null;
  scheduledDate?: string | null;
}

export interface SmartListDraftPreview {
  count: number;
  sampleTasks: SmartListDraftPreviewTask[];
}

export interface SmartListBackend {
  getSmartLists(): Promise<SmartListResponseDto[]>;
  getSmartList(id: string): Promise<SmartListResponseDto>;
  getSmartListTasks(id: string): Promise<TaskResponseDto[]>;
  /** Engine-only fast path: batch-evaluates counts for all lists with showCount = true. */
  getSmartListCounts?(ids?: readonly string[]): Promise<Record<string, number>>;
  /** Engine-only fast path: live preview count for an unsaved rule draft. */
  countSmartListDraft?(rules: SmartListRuleGroup): Promise<number>;
  /** Engine-only fast path: live preview count + sample matched tasks for an unsaved rule draft. */
  previewSmartListDraft?(
    rules: SmartListRuleGroup,
    limit?: number,
  ): Promise<SmartListDraftPreview>;
  createSmartList(data: CreateSmartListDto): Promise<SmartListResponseDto>;
  updateSmartList(id: string, data: UpdateSmartListDto): Promise<SmartListResponseDto>;
  deleteSmartList(id: string): Promise<void>;
  reorderSmartLists(orderedIds: string[]): Promise<void>;
}

let backend: SmartListBackend = rest as SmartListBackend;

export function setSmartListBackend(implementation: SmartListBackend | undefined): void {
  backend = implementation ?? (rest as SmartListBackend);
}

export function currentSmartListBackend(): SmartListBackend {
  return backend;
}
