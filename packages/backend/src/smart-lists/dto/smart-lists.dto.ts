import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  SMART_LIST_COLORS,
  SMART_LIST_ICONS,
  type SmartListColor,
  type SmartListIcon,
  type SmartListRuleGroup,
} from '@taskora/shared';

export class CreateSmartListDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsIn(SMART_LIST_ICONS)
  icon?: SmartListIcon;

  @IsOptional()
  @IsIn(SMART_LIST_COLORS)
  color?: SmartListColor;

  @IsOptional()
  @IsObject()
  rules?: SmartListRuleGroup;

  @IsOptional()
  @IsBoolean()
  showCount?: boolean;
}

export class UpdateSmartListDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsIn(SMART_LIST_ICONS)
  icon?: SmartListIcon;

  @IsOptional()
  @IsIn(SMART_LIST_COLORS)
  color?: SmartListColor;

  @IsOptional()
  @IsObject()
  rules?: SmartListRuleGroup;

  @IsOptional()
  @IsBoolean()
  showCount?: boolean;
}

export class ReorderSmartListsDto {
  @IsArray()
  @IsString({ each: true })
  orderedIds!: string[];
}
