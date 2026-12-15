import { HeadingStatus } from '../enums/heading.enum';

/** 分组标题归属目标：项目或区域（互斥）。 */
export type HeadingOwnerTarget =
  | { projectId: string; areaId?: undefined }
  | { areaId: string; projectId?: undefined };

export interface CreateProjectHeadingDto {
  projectId?: string;
  areaId?: string;
  title: string;
}

export interface UpdateProjectHeadingDto {
  title?: string;
}

export interface MoveProjectHeadingDto {
  projectId?: string;
  areaId?: string;
}

export interface ProjectHeadingResponseDto {
  id: string;
  projectId: string | null;
  areaId?: string | null;
  title: string;
  /** 列表位次（fractional indexing 字符串，ADR 2026-09-20-local-first-engine）；列表顺序只看它。 */
  position?: string | null;
  status: HeadingStatus;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectHeadingLayoutGroupDto {
  headingId: string;
  taskIds: string[];
  projectIds?: string[];
}

export interface ReorderProjectHeadingLayoutDto {
  projectId?: string;
  areaId?: string;
  ungroupedTaskIds: string[];
  ungroupedProjectIds?: string[];
  groups: ProjectHeadingLayoutGroupDto[];
}
