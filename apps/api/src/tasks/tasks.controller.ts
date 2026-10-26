import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgRole } from '@taskflow/shared';
import { ProjectGuard, TaskGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, OrgCtx, RequirePermission } from '../common/auth/auth.decorators';
import { PaginationQuery } from '../common/dto/pagination.dto';
import { TasksService } from './tasks.service';
import { AddLinkDto, CreateTaskDto, MoveTaskDto, TaskListQuery, UpdateTaskDto } from './dto/task.dto';

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('projects/:projectId/tasks')
@UseGuards(ProjectGuard, PermissionsGuard)
export class ProjectTasksController {
  constructor(private readonly tasks: TasksService) {}

  @Post()
  @RequirePermission('task:create')
  @ApiOperation({ summary: 'Создать задачу (номер TF-N выделяется атомарно)' })
  create(@Param('projectId') projectId: string, @Body() dto: CreateTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.create(projectId, dto, user.id);
  }

  @Get()
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Список задач с фильтрами, сортировкой, группировкой и пагинацией' })
  list(
    @Param('projectId') projectId: string,
    @Query() query: TaskListQuery,
    @CurrentUser() user: AuthUser,
  ) {
    return this.tasks.list(projectId, query, user.id);
  }
}

@ApiTags('tasks')
@ApiBearerAuth()
@Controller('tasks')
@UseGuards(TaskGuard, PermissionsGuard)
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get(':taskId')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Задача с комментариями, связями, вложениями и watchers' })
  get(@Param('taskId') taskId: string, @CurrentUser() user: AuthUser) {
    return this.tasks.get(taskId, user.id);
  }

  @Patch(':taskId')
  @RequirePermission('task:update')
  @ApiOperation({ summary: 'Обновить задачу (требуется актуальная version)' })
  update(@Param('taskId') taskId: string, @Body() dto: UpdateTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.update(taskId, dto, user.id);
  }

  @Post(':taskId/move')
  @RequirePermission('task:update')
  @ApiOperation({ summary: 'Переместить задачу на доске (статус + позиция)' })
  move(@Param('taskId') taskId: string, @Body() dto: MoveTaskDto, @CurrentUser() user: AuthUser) {
    return this.tasks.move(taskId, dto, user.id);
  }

  @Delete(':taskId')
  @RequirePermission('task:delete')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить задачу (подзадачи становятся корневыми)' })
  async remove(@Param('taskId') taskId: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.tasks.remove(taskId, user.id);
  }

  @Get(':taskId/activities')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'История изменений задачи' })
  activities(@Param('taskId') taskId: string, @Query() query: PaginationQuery) {
    return this.tasks.activities(taskId, query.page, query.pageSize);
  }

  @Get(':taskId/subtasks')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Подзадачи' })
  subtasks(@Param('taskId') taskId: string) {
    return this.tasks.subtasks(taskId);
  }

  @Post(':taskId/links')
  @RequirePermission('task:update')
  @ApiOperation({ summary: 'Связать задачи (blocks / blocked by / relates to / duplicates)' })
  addLink(@Param('taskId') taskId: string, @Body() dto: AddLinkDto, @CurrentUser() user: AuthUser) {
    return this.tasks.addLink(taskId, dto, user.id);
  }

  @Delete(':taskId/links/:linkId')
  @RequirePermission('task:update')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить связь' })
  async removeLink(
    @Param('taskId') taskId: string,
    @Param('linkId') linkId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.tasks.removeLink(taskId, linkId, user.id);
  }

  @Post(':taskId/watch')
  @HttpCode(204)
  @ApiOperation({ summary: 'Подписаться на изменения задачи' })
  async watch(@Param('taskId') taskId: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.tasks.watch(taskId, user.id);
  }

  @Delete(':taskId/watch')
  @HttpCode(204)
  @ApiOperation({ summary: 'Отписаться от изменений задачи' })
  async unwatch(@Param('taskId') taskId: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.tasks.unwatch(taskId, user.id);
  }

  @Get(':taskId/watchers')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Наблюдатели задачи' })
  watchers(@Param('taskId') taskId: string) {
    return this.tasks.watchers(taskId);
  }
}
