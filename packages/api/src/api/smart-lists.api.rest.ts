import type {
  CreateSmartListDto,
  SmartListResponseDto,
  TaskResponseDto,
  UpdateSmartListDto,
} from '@taskora/shared';

import { apiClient } from './client';

export function getSmartLists(): Promise<SmartListResponseDto[]> {
  return apiClient.get<SmartListResponseDto[]>('/smart-lists').then((r) => r.data);
}

export function getSmartList(id: string): Promise<SmartListResponseDto> {
  return apiClient.get<SmartListResponseDto>(`/smart-lists/${id}`).then((r) => r.data);
}

export function getSmartListTasks(id: string): Promise<TaskResponseDto[]> {
  return apiClient.get<TaskResponseDto[]>(`/smart-lists/${id}/tasks`).then((r) => r.data);
}

export function createSmartList(data: CreateSmartListDto): Promise<SmartListResponseDto> {
  return apiClient.post<SmartListResponseDto>('/smart-lists', data).then((r) => r.data);
}

export function updateSmartList(
  id: string,
  data: UpdateSmartListDto,
): Promise<SmartListResponseDto> {
  return apiClient.patch<SmartListResponseDto>(`/smart-lists/${id}`, data).then((r) => r.data);
}

export function deleteSmartList(id: string): Promise<void> {
  return apiClient.delete(`/smart-lists/${id}`).then(() => undefined);
}

export function reorderSmartLists(orderedIds: string[]): Promise<void> {
  return apiClient.post('/smart-lists/reorder', { orderedIds }).then(() => undefined);
}
