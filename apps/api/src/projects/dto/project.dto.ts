import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsHexColor,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { STATUS_CATEGORIES, StatusCategory } from '@taskflow/shared';

export class CreateProjectDto {
  /** Название проекта. */
  @IsString()
  @Length(2, 80)
  name: string;

  /** Ключ задач: 2–6 заглавных латинских букв (TF → TF-1). Если не указан — из названия. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Z][A-Z0-9]{1,5}$/, { message: 'key must be 2-6 uppercase latin letters/digits' })
  key?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsHexColor()
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;
}

export class WorkflowTransitionDto {
  @IsUUID()
  from: string;

  @IsUUID()
  to: string;
}

export class WorkflowDto {
  /** Запрещённые переходы между статусами. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowTransitionDto)
  blockedTransitions?: WorkflowTransitionDto[];

  /** Запрещать перевод задачи в DONE, пока есть открытые подзадачи. */
  @IsOptional()
  @IsBoolean()
  requireSubtasksDone?: boolean;
}

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @Length(2, 80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsHexColor()
  color?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => WorkflowDto)
  workflow?: WorkflowDto;
}

export class CreateStatusDto {
  @IsString()
  @Length(1, 40)
  name: string;

  @IsOptional()
  @IsHexColor()
  color?: string;

  @IsEnum({ TODO: 'TODO', IN_PROGRESS: 'IN_PROGRESS', DONE: 'DONE', CANCELED: 'CANCELED' })
  @IsIn(STATUS_CATEGORIES as unknown as string[])
  category: StatusCategory;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  position?: number;
}

export class UpdateStatusDto {
  @IsOptional()
  @IsString()
  @Length(1, 40)
  name?: string;

  @IsOptional()
  @IsHexColor()
  color?: string;

  @IsOptional()
  @IsIn(STATUS_CATEGORIES as unknown as string[])
  category?: StatusCategory;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  position?: number;
}

export class ReorderStatusesDto {
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  ids: string[];
}

export class CreateLabelDto {
  @IsString()
  @Length(1, 40)
  name: string;

  @IsOptional()
  @IsHexColor()
  color?: string;
}

export class UpdateLabelDto {
  @IsOptional()
  @IsString()
  @Length(1, 40)
  name?: string;

  @IsOptional()
  @IsHexColor()
  color?: string;
}
