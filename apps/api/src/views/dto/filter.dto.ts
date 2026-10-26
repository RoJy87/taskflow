import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';

export class CreateSavedFilterDto {
  @IsString()
  @Length(1, 80)
  name: string;

  /** Строка запроса в языке поиска, например status:open assignee:me. */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  query?: string;

  @IsOptional()
  @IsIn(['board', 'list'])
  view?: 'board' | 'list';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  sort?: string;

  @IsOptional()
  @IsIn(['status', 'assignee', 'priority', 'label', 'sprint'])
  groupBy?: string;

  /** Общий фильтр виден всем участникам проекта. */
  @IsOptional()
  @IsBoolean()
  isShared?: boolean;

  @IsOptional()
  @IsUUID()
  projectId?: string;
}

export class UpdateSavedFilterDto {
  @IsOptional()
  @IsString()
  @Length(1, 80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  query?: string;

  @IsOptional()
  @IsIn(['board', 'list'])
  view?: 'board' | 'list';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  sort?: string;

  @IsOptional()
  @IsIn(['status', 'assignee', 'priority', 'label', 'sprint'])
  groupBy?: string;

  @IsOptional()
  @IsBoolean()
  isShared?: boolean;
}
