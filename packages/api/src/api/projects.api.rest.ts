import axios from 'axios';
import { buildReviewQueue, RepeatSkipBlockedError, type RepeatSkipBlock } from '@taskora/engine';
import type {
  CompleteProjectDto,
  CreateProjectDto,
  ProjectResponseDto,
  ReviewQueue,
  UpdateProjectDto,
} from '@taskora/shared';

import { currentLegacyDateTimeZone, currentTimeZone, todayDateKey } from '@/utils/date';
import { getAreas } from './areas.api.rest';
import { apiClient } from './client';

/** REST 实现（thin-client，web 端在过渡期维持现状，ADR 2026-09-20-local-first-engine）。 */
export function getProjects(): Promise<ProjectResponseDto[]> {
  return apiClient.get<ProjectResponseDto[]>('/projects').then((res) => res.data);
}

export function getProject(id: string): Promise<ProjectResponseDto> {
  return apiClient.get<ProjectResponseDto>(`/projects/${id}`).then((res) => res.data);
}

export function createProject(data: CreateProjectDto): Promise<ProjectResponseDto> {
  return apiClient.post<ProjectResponseDto>('/projects', data).then((res) => res.data);
}

export function updateProject(id: string, data: UpdateProjectDto): Promise<ProjectResponseDto> {
  return apiClient.patch<ProjectResponseDto>(`/projects/${id}`, data).then((res) => res.data);
}

export function deleteProject(id: string): Promise<void> {
  return apiClient.delete(`/projects/${id}`).then(() => undefined);
}

export function restoreProject(id: string): Promise<ProjectResponseDto> {
  return apiClient.post<ProjectResponseDto>(`/projects/${id}/restore`).then((res) => res.data);
}

export function completeProject(
  id: string,
  options?: CompleteProjectDto,
): Promise<ProjectResponseDto> {
  return apiClient
    .post<ProjectResponseDto>(`/projects/${id}/complete`, options ?? {})
    .then((res) => res.data);
}

export function duplicateProject(id: string): Promise<ProjectResponseDto> {
  return apiClient.post<ProjectResponseDto>(`/projects/${id}/duplicate`).then((res) => res.data);
}

export function skipProject(id: string): Promise<ProjectResponseDto> {
  return apiClient
    .post<ProjectResponseDto>(`/projects/${id}/skip`)
    .then((res) => res.data)
    .catch((error: unknown) => {
      // 409 的 message 即不可跳过的原因（与 Engine 实现抛同一种错误）
      if (axios.isAxiosError(error) && error.response?.status === 409) {
        throw new RepeatSkipBlockedError(error.response.data?.message as RepeatSkipBlock);
      }
      throw error;
    });
}

export function createProjectNextCopy(id: string): Promise<ProjectResponseDto> {
  return apiClient
    .post<ProjectResponseDto>(`/projects/${id}/next-copy`)
    .then((res) => res.data)
    .catch((error: unknown) => {
      // 409 的 message 即不可生成的原因（与 Engine 实现抛同一种错误）
      if (axios.isAxiosError(error) && error.response?.status === 409) {
        throw new RepeatSkipBlockedError(error.response.data?.message as RepeatSkipBlock);
      }
      throw error;
    });
}

export function uncompleteProject(id: string): Promise<ProjectResponseDto> {
  return apiClient.post<ProjectResponseDto>(`/projects/${id}/uncomplete`).then((res) => res.data);
}

export function reorderProjects(orderedIds: string[]): Promise<void> {
  return apiClient.post('/projects/reorder', { orderedIds }).then(() => undefined);
}

export function markProjectReviewed(id: string): Promise<ProjectResponseDto> {
  return apiClient.post<ProjectResponseDto>(`/projects/${id}/review`).then((res) => res.data);
}

/** 回顾队列：hub 没有专门的端点，取项目与区域列表后按同一条领域规则推导。 */
export async function getReviewQueue(): Promise<ReviewQueue> {
  const [projects, areas] = await Promise.all([getProjects(), getAreas()]);
  return buildReviewQueue(projects, areas, todayDateKey(), {
    timeZone: currentTimeZone(),
    legacyDateTimeZone: currentLegacyDateTimeZone(),
  });
}
