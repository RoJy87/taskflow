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
import { ProjectGuard, SprintGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, RequirePermission } from '../common/auth/auth.decorators';
import { PaginationQuery } from '../common/dto/pagination.dto';
import { SprintsService } from './sprints.service';
import {
  CompleteSprintDto,
  CreateSprintDto,
  SprintTasksDto,
  UpdateSprintDto,
} from './dto/sprint.dto';

@ApiTags('sprints')
@ApiBearerAuth()
@Controller('projects/:projectId')
@UseGuards(ProjectGuard, PermissionsGuard)
export class ProjectSprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Get('sprints')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Спринты проекта' })
  list(@Param('projectId') projectId: string) {
    return this.sprints.list(projectId);
  }

  @Post('sprints')
  @RequirePermission('sprint:manage')
  @ApiOperation({ summary: 'Создать спринт' })
  create(@Param('projectId') projectId: string, @Body() dto: CreateSprintDto, @CurrentUser() user: AuthUser) {
    return this.sprints.create(projectId, dto, user.id);
  }

  @Get('backlog')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Бэклог: задачи без спринта' })
  backlog(@Param('projectId') projectId: string, @Query() query: PaginationQuery) {
    return this.sprints.backlog(projectId, query.page, query.pageSize);
  }

  @Get('velocity')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Velocity по завершённым спринтам' })
  velocity(@Param('projectId') projectId: string) {
    return this.sprints.velocity(projectId);
  }
}

@ApiTags('sprints')
@ApiBearerAuth()
@Controller('sprints')
@UseGuards(SprintGuard, PermissionsGuard)
export class SprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Get(':sprintId')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Спринт' })
  get(@Param('sprintId') sprintId: string) {
    return this.sprints.get(sprintId);
  }

  @Patch(':sprintId')
  @RequirePermission('sprint:manage')
  @ApiOperation({ summary: 'Обновить спринт' })
  update(@Param('sprintId') sprintId: string, @Body() dto: UpdateSprintDto) {
    return this.sprints.update(sprintId, dto);
  }

  @Delete(':sprintId')
  @RequirePermission('sprint:manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить спринт (задачи уходят в бэклог)' })
  async remove(@Param('sprintId') sprintId: string): Promise<void> {
    await this.sprints.remove(sprintId);
  }

  @Post(':sprintId/start')
  @RequirePermission('sprint:manage')
  @ApiOperation({ summary: 'Старт спринта (только один активный на проект)' })
  start(@Param('sprintId') sprintId: string, @CurrentUser() user: AuthUser) {
    return this.sprints.start(sprintId, user.id);
  }

  @Post(':sprintId/complete')
  @RequirePermission('sprint:manage')
  @ApiOperation({ summary: 'Завершить спринт, незавершённые — в бэклог или другой спринт' })
  complete(
    @Param('sprintId') sprintId: string,
    @Body() dto: CompleteSprintDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.sprints.complete(sprintId, dto, user.id);
  }

  @Post(':sprintId/tasks')
  @RequirePermission('sprint:manage')
  @ApiOperation({ summary: 'Добавить задачи в спринт' })
  addTasks(@Param('sprintId') sprintId: string, @Body() dto: SprintTasksDto) {
    return this.sprints.addTasks(sprintId, dto.taskIds);
  }

  @Delete(':sprintId/tasks')
  @RequirePermission('sprint:manage')
  @ApiOperation({ summary: 'Убрать задачи из спринта (в бэклог)' })
  removeTasks(@Param('sprintId') sprintId: string, @Body() dto: SprintTasksDto) {
    return this.sprints.removeTasks(sprintId, dto.taskIds);
  }

  @Get(':sprintId/burndown')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Burndown-график спринта' })
  burndown(@Param('sprintId') sprintId: string) {
    return this.sprints.burndown(sprintId);
  }
}
