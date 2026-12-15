/**
 * Project Heading 传输层注入点 — local-first 迁移（ADR 2026-09-20-local-first-engine / V2 spec）。
 * 注入模式沿用 TaskBackend 已验证的先例（interface + REST 默认 + setter）。
 */

import type {
  CreateProjectHeadingDto,
  ProjectHeadingResponseDto,
  ProjectResponseDto,
  ReorderProjectHeadingLayoutDto,
  UpdateProjectHeadingDto,
} from '@taskora/shared';

import * as rest from './project-headings.api.rest';

/** 分组归属参数：传字符串视为 projectId，或显式传 { projectId } / { areaId }。 */
export type HeadingOwnerInput = string | { projectId?: string | null; areaId?: string | null };

export interface ProjectHeadingBackend {
  getProjectHeadings(
    owner: HeadingOwnerInput,
    options?: { includeArchived?: boolean },
  ): Promise<ProjectHeadingResponseDto[]>;
  /** 所有项目与区域中未归档的 Heading（Quick Find 的导航目标），按位次。 */
  getActiveHeadings(): Promise<ProjectHeadingResponseDto[]>;
  createProjectHeading(data: CreateProjectHeadingDto): Promise<ProjectHeadingResponseDto>;
  updateProjectHeading(
    id: string,
    data: UpdateProjectHeadingDto,
  ): Promise<ProjectHeadingResponseDto>;
  deleteProjectHeading(id: string): Promise<void>;
  convertProjectHeadingToProject(id: string): Promise<ProjectResponseDto>;
  /** 分组连同其下任务移到另一个项目或区域，排在目标分组末尾。 */
  moveProjectHeading(
    id: string,
    target: HeadingOwnerInput,
  ): Promise<ProjectHeadingResponseDto>;
  reorderProjectHeadingLayout(data: ReorderProjectHeadingLayoutDto): Promise<void>;
  archiveProjectHeading(id: string): Promise<ProjectHeadingResponseDto>;
  unarchiveProjectHeading(id: string): Promise<ProjectHeadingResponseDto>;
}

let backend: ProjectHeadingBackend = rest as ProjectHeadingBackend;

/** 注入 Project Heading 传输层实现（如 Engine）。传 undefined 恢复 REST。 */
export function setProjectHeadingBackend(implementation: ProjectHeadingBackend | undefined): void {
  backend = implementation ?? (rest as ProjectHeadingBackend);
}

export function currentProjectHeadingBackend(): ProjectHeadingBackend {
  return backend;
}
