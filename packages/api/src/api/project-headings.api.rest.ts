import type {
  CreateProjectHeadingDto,
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  ReorderProjectHeadingLayoutDto,
  UpdateProjectHeadingDto,
} from '@taskora/shared';

import { apiClient } from './client';
import type { HeadingOwnerInput } from './project-heading-backend';

function ownerParams(owner: HeadingOwnerInput): { projectId?: string; areaId?: string } {
  if (typeof owner === 'string') return { projectId: owner };
  return {
    ...(owner.projectId ? { projectId: owner.projectId } : {}),
    ...(owner.areaId ? { areaId: owner.areaId } : {}),
  };
}

/** REST 实现（thin-client，web 端在过渡期维持现状，ADR 2026-09-20-local-first-engine）。 */
export function getProjectHeadings(
  owner: HeadingOwnerInput,
  options?: { includeArchived?: boolean },
): Promise<ProjectHeadingResponseDto[]> {
  return apiClient
    .get<ProjectHeadingResponseDto[]>('/project-headings', {
      params: { ...ownerParams(owner), includeArchived: options?.includeArchived },
    })
    .then((response) => response.data);
}

export function getActiveHeadings(): Promise<ProjectHeadingResponseDto[]> {
  return apiClient
    .get<ProjectHeadingResponseDto[]>('/project-headings/active')
    .then((response) => response.data);
}

export function createProjectHeading(
  data: CreateProjectHeadingDto,
): Promise<ProjectHeadingResponseDto> {
  return apiClient
    .post<ProjectHeadingResponseDto>('/project-headings', data)
    .then((response) => response.data);
}

export function updateProjectHeading(
  id: string,
  data: UpdateProjectHeadingDto,
): Promise<ProjectHeadingResponseDto> {
  return apiClient
    .patch<ProjectHeadingResponseDto>(`/project-headings/${id}`, data)
    .then((response) => response.data);
}

export function deleteProjectHeading(id: string): Promise<void> {
  return apiClient.delete(`/project-headings/${id}`).then(() => undefined);
}

export function convertProjectHeadingToProject(id: string): Promise<ProjectResponseDto> {
  return apiClient
    .post<ProjectResponseDto>(`/project-headings/${id}/convert-to-project`)
    .then((response) => response.data);
}

export function moveProjectHeading(
  id: string,
  target: HeadingOwnerInput,
): Promise<ProjectHeadingResponseDto> {
  return apiClient
    .post<ProjectHeadingResponseDto>(`/project-headings/${id}/move`, ownerParams(target))
    .then((response) => response.data);
}

export function reorderProjectHeadingLayout(data: ReorderProjectHeadingLayoutDto): Promise<void> {
  return apiClient.post('/project-headings/reorder', data).then(() => undefined);
}

export function archiveProjectHeading(id: string): Promise<ProjectHeadingResponseDto> {
  return apiClient
    .post<ProjectHeadingResponseDto>(`/project-headings/${id}/archive`)
    .then((response) => response.data);
}

export function unarchiveProjectHeading(id: string): Promise<ProjectHeadingResponseDto> {
  return apiClient
    .post<ProjectHeadingResponseDto>(`/project-headings/${id}/unarchive`)
    .then((response) => response.data);
}
