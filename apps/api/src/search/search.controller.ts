import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { OrgGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, RequirePermission } from '../common/auth/auth.decorators';
import { RateLimit, RateLimitGuard } from '../common/access/rate-limit.guard';
import { SearchService } from './search.service';

@ApiTags('search')
@ApiBearerAuth()
@Controller('organizations/:orgId/search')
@UseGuards(OrgGuard, PermissionsGuard, RateLimitGuard)
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @RequirePermission('org:read')
  @RateLimit({ points: 120, windowSec: 60 })
  @ApiOperation({
    summary: 'Полнотекстовый поиск по задачам и комментариям',
    description:
      'Язык запросов: status:open assignee:me priority:high label:bug due:overdue created:>-7d; отрицание: -status:done; кавычки: label:"bug fix".',
  })
  @ApiQuery({ name: 'q', required: true })
  run(
    @Param('orgId') orgId: string,
    @CurrentUser() user: AuthUser,
    @Query('q') q: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.search.search({
      orgId,
      userId: user.id,
      query: q ?? '',
      page: Number(page ?? 1),
      pageSize: Number(pageSize ?? 20),
    });
  }
}
