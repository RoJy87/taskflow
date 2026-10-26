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
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { OrgGuard, ProjectGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, RequirePermission } from '../common/auth/auth.decorators';
import { PaginationQuery } from '../common/dto/pagination.dto';
import { ProjectsService } from './projects.service';
import {
  CreateLabelDto,
  CreateProjectDto,
  CreateStatusDto,
  ReorderStatusesDto,
  UpdateLabelDto,
  UpdateProjectDto,
  UpdateStatusDto,
} from './dto/project.dto';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('organizations/:orgId/projects')
@UseGuards(OrgGuard, PermissionsGuard)
export class OrganizationProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @RequirePermission('project:create')
  @ApiOperation({ summary: 'Создать проект (создаются статусы по умолчанию и счётчик номеров)' })
  create(@Param('orgId') orgId: string, @Body() dto: CreateProjectDto, @CurrentUser() user: AuthUser) {
    return this.projects.create(orgId, dto, user.id);
  }

  @Get()
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Проекты организации' })
  @ApiQuery({ name: 'includeArchived', required: false, type: Boolean })
  list(
    @Param('orgId') orgId: string,
    @Query() query: PaginationQuery,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.projects.list(orgId, query.page, query.pageSize, includeArchived === 'true');
  }
}

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects')
@UseGuards(ProjectGuard, PermissionsGuard)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get(':projectId')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Проект: настройки и workflow' })
  get(@Param('projectId') projectId: string) {
    return this.projects.get(projectId);
  }

  @Patch(':projectId')
  @RequirePermission('project:update')
  @ApiOperation({ summary: 'Обновить проект / workflow' })
  update(@Param('projectId') projectId: string, @Body() dto: UpdateProjectDto) {
    return this.projects.update(projectId, dto);
  }

  @Delete(':projectId')
  @RequirePermission('project:delete')
  @ApiOperation({ summary: 'Удалить проект со всеми задачами (необратимо)' })
  async remove(@Param('projectId') projectId: string) {
    await this.projects.remove(projectId);
    return { ok: true };
  }

  @Get(':projectId/statuses')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Статусы проекта в порядке workflow' })
  statuses(@Param('projectId') projectId: string) {
    return this.projects.statuses(projectId);
  }

  @Post(':projectId/statuses')
  @RequirePermission('status:manage')
  @ApiOperation({ summary: 'Добавить статус' })
  createStatus(@Param('projectId') projectId: string, @Body() dto: CreateStatusDto) {
    return this.projects.createStatus(projectId, dto);
  }

  @Patch(':projectId/statuses/:statusId')
  @RequirePermission('status:manage')
  @ApiOperation({ summary: 'Изменить статус' })
  updateStatus(
    @Param('projectId') projectId: string,
    @Param('statusId') statusId: string,
    @Body() dto: UpdateStatusDto,
  ) {
    return this.projects.updateStatus(projectId, statusId, dto);
  }

  @Delete(':projectId/statuses/:statusId')
  @RequirePermission('status:manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить статус (задачи переносятся в moveToStatusId)' })
  @ApiQuery({ name: 'moveToStatusId', required: false })
  async removeStatus(
    @Param('projectId') projectId: string,
    @Param('statusId') statusId: string,
    @Query('moveToStatusId') moveToStatusId?: string,
  ): Promise<void> {
    await this.projects.removeStatus(projectId, statusId, moveToStatusId);
  }

  @Post(':projectId/statuses/reorder')
  @RequirePermission('status:manage')
  @ApiOperation({ summary: 'Изменить порядок статусов' })
  reorder(@Param('projectId') projectId: string, @Body() dto: ReorderStatusesDto) {
    return this.projects.reorderStatuses(projectId, dto);
  }
}

@ApiTags('projects')
@ApiBearerAuth()
@Controller('organizations/:orgId/labels')
@UseGuards(OrgGuard, PermissionsGuard)
export class LabelsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Метки организации' })
  async list(@Param('orgId') orgId: string) {
    const labels = await this.projects.labels(orgId);
    return labels.map(({ _count, ...label }) => ({ ...label, taskCount: _count.tasks }));
  }

  @Post()
  @RequirePermission('label:manage')
  @ApiOperation({ summary: 'Создать метку' })
  create(@Param('orgId') orgId: string, @Body() dto: CreateLabelDto) {
    return this.projects.createLabel(orgId, dto);
  }

  @Patch(':labelId')
  @RequirePermission('label:manage')
  @ApiOperation({ summary: 'Изменить метку' })
  update(
    @Param('orgId') orgId: string,
    @Param('labelId') labelId: string,
    @Body() dto: UpdateLabelDto,
  ) {
    return this.projects.updateLabel(orgId, labelId, dto);
  }

  @Delete(':labelId')
  @RequirePermission('label:manage')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить метку' })
  async remove(@Param('orgId') orgId: string, @Param('labelId') labelId: string): Promise<void> {
    await this.projects.removeLabel(orgId, labelId);
  }
}
