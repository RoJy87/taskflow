import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean as IsBoolean_,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { TASK_LINK_TYPES, TASK_PRIORITIES, TaskLinkType, TaskPriority } from '@taskflow/shared';

export class CreateTaskDto {
  /** Заголовок задачи. */
  @IsString()
  @Length(1, 300)
  title: string;

  /** Описание в Markdown. */
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  description?: string;

  /** Статус; по умолчанию — статус проекта по умолчанию. */
  @IsOptional()
  @IsUUID()
  statusId?: string;

  @IsOptional()
  @IsIn(TASK_PRIORITIES as unknown as string[])
  priority?: TaskPriority;

  /** Исполнитель — только участник организации. */
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  /** Оценка в story points. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  estimate?: number;

  @IsOptional()
  @IsUUID()
  parentId?: string;

  @IsOptional()
  @IsUUID()
  sprintId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  labelIds?: string[];
}

export class UpdateTaskDto {
  /** Текущая версия задачи — обязательна для защиты от потерянных обновлений. */
  @IsInt()
  @Min(1)
  version: number;

  @IsOptional()
  @IsString()
  @Length(1, 300)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  description?: string;

  @IsOptional()
  @IsUUID()
  statusId?: string;

  @IsOptional()
  @IsIn(TASK_PRIORITIES as unknown as string[])
  priority?: TaskPriority;

  /** null — снять исполнителя. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  assigneeId?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(1000)
  estimate?: number | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  parentId?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  sprintId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  labelIds?: string[];

  /** Новый rank для kanban (если клиент пересчитал порядок сам). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  rank?: string;

  @IsOptional()
  @IsBoolean_()
  isArchived?: boolean;

}

export class MoveTaskDto {
  /** Целевой статус (колонка) — обязателен для drag-and-drop между колонками. */
  @IsUUID()
  statusId: string;

  /** Задача, после которой нужно вставить (null — в начало колонки). */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  afterTaskId?: string | null;

  /** Задача, перед которой нужно вставить. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  beforeTaskId?: string | null;

  /** Ожидаемая версия задачи. */
  @IsInt()
  @Min(1)
  version: number;
}

export class AddLinkDto {
  @IsUUID()
  targetTaskId: string;

  @IsIn(TASK_LINK_TYPES as unknown as string[])
  type: TaskLinkType;
}

export class TaskListQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize: number = 25;

  /** Фильтр по статусам (csv). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  statusId?: string;

  /** assigneeId, "me" или "none" (csv). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  assigneeId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  priority?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  labelId?: string;

  /** id спринта, "active" или "none". */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sprintId?: string;

  @IsOptional()
  @IsUUID()
  parentId?: string;

  /** Полнотекстовый поиск по заголовку и описанию. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  q?: string;

  /** Сортировка: поле:направление, например dueDate:asc. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  sort?: string;

  /** Группировка для списка: status, assignee, priority, label, sprint. */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  groupBy?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  due?: 'overdue' | 'today' | 'week' | 'none';

  @IsOptional()
  @IsString()
  includeArchived?: string;

  /** Курсор для keyset-пагинации (id задачи). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;
}
