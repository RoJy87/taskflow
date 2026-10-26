import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { OrgGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { RequirePermission } from '../common/auth/auth.decorators';
import { ReportsService } from './reports.service';

@ApiTags('reports')
@ApiBearerAuth()
@Controller('organizations/:orgId/reports')
@UseGuards(OrgGuard, PermissionsGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Сводка: всего/открыто/закрыто/просрочено/без исполнителя' })
  @ApiQuery({ name: 'projectId', required: false })
  summary(@Param('orgId') orgId: string, @Query('projectId') projectId?: string) {
    return this.reports.summary(orgId, projectId);
  }

  @Get('tasks-by-status')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Задачи по статусам' })
  byStatus(@Param('orgId') orgId: string, @Query('projectId') projectId?: string) {
    return this.reports.byStatus(orgId, projectId);
  }

  @Get('tasks-by-assignee')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Задачи по исполнителям' })
  byAssignee(@Param('orgId') orgId: string, @Query('projectId') projectId?: string) {
    return this.reports.byAssignee(orgId, projectId);
  }

  @Get('cycle-time')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Время жизни задач: среднее, медиана, p90 (дни)' })
  cycleTime(@Param('orgId') orgId: string, @Query('projectId') projectId?: string) {
    return this.reports.cycleTime(orgId, projectId);
  }

  @Get('throughput')
  @RequirePermission('report:read')
  @ApiOperation({ summary: 'Создано/завершено по неделям' })
  throughput(
    @Param('orgId') orgId: string,
    @Query('projectId') projectId?: string,
    @Query('weeks') weeks?: string,
  ) {
    return this.reports.throughput(orgId, projectId, Number(weeks ?? 8));
  }
}
