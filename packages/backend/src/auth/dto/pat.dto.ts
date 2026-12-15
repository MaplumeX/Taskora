import { IsIn, IsISO8601, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { PAT_SCOPES, type PatScope } from '@taskora/shared';

export class CreatePatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsIn([...PAT_SCOPES])
  scope!: PatScope;

  @IsOptional()
  @IsISO8601()
  expiresAt?: string | null;
}
