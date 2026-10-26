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
import { ProjectGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, OrgCtx, RequirePermission } from '../common/auth/auth.decorators';
import { TaskListQuery } from '../tasks/dto/task.dto';
import { ViewsService } from './views.service';
import { CreateSavedFilterDto, UpdateSavedFilterDto } from './dto/filter.dto';

@ApiTags('projects')
@ApiBearerAuth()
@Controller('projects/:projectId')
@UseGuards(ProjectGuard, PermissionsGuard)
export class BoardController {
  constructor(private readonly views: ViewsService) {}

  @Get('board')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Kanban: задачи, сгруппированные по статусам' })
  board(
    @Param('projectId') projectId: string,
    @Query() query: TaskListQuery,
    @CurrentUser() user: AuthUser,
  ) {
    return this.views.board(projectId, query, user.id);
  }

  @Get('filters')
  @RequirePermission('org:read')
  @ApiOperation({ summary: 'Сохранённые фильтры (свои + общие)' })
  filters(
    @Param('projectId') projectId: string,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { orgId: string },
  ) {
    return this.views.listFilters(projectId, user.id, ctx.orgId);
  }

  @Post('filters')
  @RequirePermission('filter:create')
  @ApiOperation({ summary: 'Сохранить фильтр' })
  createFilter(
    @Param('projectId') projectId: string,
    @Body() dto: CreateSavedFilterDto,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { orgId: string },
  ) {
    return this.views.createFilter(ctx.orgId, user.id, { ...dto, projectId });
  }
}

@ApiTags('projects')
@ApiBearerAuth()
@Controller('filters')
export class SavedFiltersController {
  constructor(private readonly views: ViewsService) {}

  @Get(':filterId')
  @ApiOperation({ summary: 'Сохранённый фильтр' })
  get(@Param('filterId') filterId: string, @CurrentUser() user: AuthUser) {
    return this.views.getFilter(filterId, user.id);
  }

  @Patch(':filterId')
  @ApiOperation({ summary: 'Изменить свой фильтр' })
  update(
    @Param('filterId') filterId: string,
    @Body() dto: UpdateSavedFilterDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.views.updateFilter(filterId, user.id, dto);
  }

  @Delete(':filterId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить свой фильтр' })
  async remove(@Param('filterId') filterId: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.views.removeFilter(filterId, user.id);
  }
}
