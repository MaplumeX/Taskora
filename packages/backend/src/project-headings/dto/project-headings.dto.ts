import { Transform, Type } from 'class-transformer';
import { IsArray, IsBoolean, IsOptional, IsString, ValidateNested } from 'class-validator';

export class CreateProjectHeadingDto {
  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  areaId?: string;

  @IsString()
  title!: string;
}

export class ProjectHeadingQueryDto {
  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  areaId?: string;

  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  includeArchived?: boolean;
}

export class UpdateProjectHeadingDto {
  @IsOptional()
  @IsString()
  title?: string;
}

export class MoveProjectHeadingDto {
  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  areaId?: string;
}

export class ProjectHeadingLayoutGroupDto {
  @IsString()
  headingId!: string;

  @IsArray()
  @IsString({ each: true })
  taskIds!: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  projectIds?: string[];
}

export class ReorderProjectHeadingLayoutDto {
  @IsOptional()
  @IsString()
  projectId?: string;

  @IsOptional()
  @IsString()
  areaId?: string;

  @IsArray()
  @IsString({ each: true })
  ungroupedTaskIds!: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  ungroupedProjectIds?: string[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProjectHeadingLayoutGroupDto)
  groups!: ProjectHeadingLayoutGroupDto[];
}
