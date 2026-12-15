import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ProjectViewMode, Start, type SettleRemainingTasks } from '@taskora/shared';

/** 项目的 start 只有 ANYTIME / SOMEDAY（ADR 2026-10-11-things-start-model）。 */
const PROJECT_STARTS = [Start.ANYTIME, Start.SOMEDAY];
const PROJECT_VIEW_MODES = Object.values(ProjectViewMode);

import { ReviewIntervalDto } from '../../common/review-interval.dto';
import { RepeatRuleDto } from '../../tasks/dto/tasks.dto';

export class CreateProjectDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  areaId?: string;

  @IsOptional()
  @IsString()
  headingId?: string;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @IsOptional()
  @IsIn(PROJECT_STARTS)
  start?: Start;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagIds?: string[];

  /** 回顾间隔（Review Interval）。 */
  @IsOptional()
  @ValidateNested()
  @Type(() => ReviewIntervalDto)
  reviewInterval?: ReviewIntervalDto;

  /** 下次回顾日（YYYY-MM-DD）。 */
  @IsOptional()
  @IsDateString()
  nextReviewDate?: string;

  /** 视图模式（LIST / BOARD）。 */
  @IsOptional()
  @IsIn(PROJECT_VIEW_MODES)
  viewMode?: ProjectViewMode;
}

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  areaId?: string | null;

  @IsOptional()
  @IsString()
  headingId?: string | null;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string | null;

  @IsOptional()
  @IsIn(PROJECT_STARTS)
  start?: Start;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagIds?: string[];

  /** 重复规则（recurring-projects spec）：仅 DATE 项目生效；null 清除。 */
  @IsOptional()
  @ValidateNested()
  @Type(() => RepeatRuleDto)
  repeatRule?: RepeatRuleDto | null;

  /** 回顾间隔（Review Interval）。 */
  @IsOptional()
  @ValidateNested()
  @Type(() => ReviewIntervalDto)
  reviewInterval?: ReviewIntervalDto;

  /** 下次回顾日（YYYY-MM-DD）。 */
  @IsOptional()
  @IsDateString()
  nextReviewDate?: string;

  /** Hide Later Items：是否隐藏稍后项。 */
  @IsOptional()
  @IsBoolean()
  hideLaterItems?: boolean;

  /** Hide Blocked Items：是否隐藏被阻塞项。 */
  @IsOptional()
  @IsBoolean()
  hideBlockedItems?: boolean;

  /** 视图模式（LIST / BOARD）。 */
  @IsOptional()
  @IsIn(PROJECT_VIEW_MODES)
  viewMode?: ProjectViewMode;
}

/** 完成项目：settleRemaining 给出时一并了结剩余任务（recurring-projects spec）。 */
export class CompleteProjectDto {
  @IsOptional()
  @IsIn(['completed', 'cancelled'])
  settleRemaining?: SettleRemainingTasks;
}

export class ProjectListQueryDto {
  @IsOptional()
  @IsIn(['active', 'all', 'logged'])
  view?: 'active' | 'all' | 'logged';
}

export class ReorderDto {
  @IsArray()
  @IsString({ each: true })
  orderedIds!: string[];
}
