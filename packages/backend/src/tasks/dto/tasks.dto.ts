import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  IsDateString,
  IsArray,
  IsInt,
  IsIn,
  IsNumber,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { Start } from '@taskora/shared';

/**
 * Repeat Rule（recurring-tasks spec）：结构化规则对象的入参校验。
 * 形状与 @taskora/shared 的 RepeatRule 对齐；规范化（canonical form）由
 * @taskora/engine 的 normalizeRepeatRule 在写入时完成。
 */
export class RepeatRuleDto {
  @IsIn(['day', 'week', 'month', 'year'])
  unit!: 'day' | 'week' | 'month' | 'year';

  @IsInt()
  @Min(1)
  @Max(999)
  interval!: number;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  weekdays?: number[];

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(31, { each: true })
  monthDays?: number[];

  @IsIn(['scheduled', 'completion'])
  anchor!: 'scheduled' | 'completion';

  @IsOptional()
  @IsDateString()
  until?: string | null;
}

export class TaskGraphPositionDto {
  @IsNumber()
  x!: number;

  @IsNumber()
  y!: number;
}

export class CreateTaskDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsUUID()
  id?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string;

  @IsOptional()
  @IsEnum(Start)
  start?: Start;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'reminderTime must be an HH:mm time-of-day string',
  })
  reminderTime?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => RepeatRuleDto)
  repeatRule?: RepeatRuleDto | null;

  @IsOptional()
  @IsDateString()
  dueDate?: string; // 截止日期

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  headingId?: string;

  @IsOptional()
  @IsString()
  areaId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blockedByIds?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => TaskGraphPositionDto)
  graphPosition?: TaskGraphPositionDto | null;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsDateString()
  scheduledDate?: string | null;

  @IsOptional()
  @IsEnum(Start)
  start?: Start;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'reminderTime must be an HH:mm time-of-day string',
  })
  reminderTime?: string | null;

  /** 重复规则：null 清除；对象经 normalizeRepeatRule 归一后落库。 */
  @IsOptional()
  @ValidateNested()
  @Type(() => RepeatRuleDto)
  repeatRule?: RepeatRuleDto | null;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null; // 截止日期

  @IsOptional()
  @IsString()
  projectId?: string | null;

  @IsOptional()
  @IsString()
  areaId?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blockedByIds?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => TaskGraphPositionDto)
  graphPosition?: TaskGraphPositionDto | null;
}

export class TaskQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsEnum([
    'inbox',
    'today',
    'tomorrow',
    'upcoming',
    'anytime',
    'someday',
    'trash',
    'logbook',
    'deadlines',
    'repeating',
  ])
  view?:
    | 'inbox'
    | 'today'
    | 'tomorrow'
    | 'upcoming'
    | 'anytime'
    | 'someday'
    | 'trash'
    | 'logbook'
    | 'deadlines'
    | 'repeating';

  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  areaId?: string;

  @IsOptional()
  @IsString()
  tagId?: string;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  completed?: boolean;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  hasScheduled?: boolean;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  hasRepeatSource?: boolean;
}

/** 任务搜索（Quick Find）：GET /tasks/search。 */
export class TaskSearchQueryDto {
  /** 有 Tag 条件时可以为空。 */
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  extended?: boolean;

  /** Tag 条件，逗号分隔（Quick Find `#tag`）：各 Tag 之间 AND，按有效 Tag 的子树命中。 */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').filter((id) => id !== '') : value,
  )
  tagIds?: string[];
}

export class ReorderDto {
  @IsArray()
  @IsString({ each: true })
  orderedIds!: string[];
}
