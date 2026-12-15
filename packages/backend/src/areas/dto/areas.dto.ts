import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsOptional, IsString, ValidateNested } from 'class-validator';

import { ReviewIntervalDto } from '../../common/review-interval.dto';

export class CreateAreaDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  notes?: string;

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
}

export class UpdateAreaDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  notes?: string;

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

  /** Hide Later Items：是否隐藏稍后项。 */
  @IsOptional()
  @IsBoolean()
  hideLaterItems?: boolean;

  /** Hide Blocked Items：是否隐藏被阻塞项。 */
  @IsOptional()
  @IsBoolean()
  hideBlockedItems?: boolean;
}

export class ReorderDto {
  @IsArray()
  @IsString({ each: true })
  orderedIds!: string[];
}