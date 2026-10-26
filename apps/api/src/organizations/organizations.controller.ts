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
import { OrgGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, OrgCtx, RequirePermission } from '../common/auth/auth.decorators';
import { PaginationQuery } from '../common/dto/pagination.dto';
import { OrganizationsService } from './organizations.service';
import {
  CreateOrganizationDto,
  DeleteOrganizationDto,
  InviteMemberDto,
  TransferOwnershipDto,
  UpdateMemberRoleDto,
  UpdateOrganizationDto,
} from './dto/organization.dto';

@ApiTags('organizations')
@ApiBearerAuth()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Post()
  @ApiOperation({ summary: 'Создать организацию (пользователь становится OWNER)' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateOrganizationDto) {
    return this.orgs.create(user.id, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Мои организации' })
  list(@CurrentUser() user: AuthUser) {
    return this.orgs.listForUser(user.id);
  }

  @Get(':orgId')
  @UseGuards(OrgGuard)
  @ApiOperation({ summary: 'Организация: настройки, роль, права' })
  get(@Param('orgId') orgId: string, @OrgCtx() ctx: { role: OrgRole }) {
    return this.orgs.get(orgId, ctx.role);
  }

  @Patch(':orgId')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('org:update')
  @ApiOperation({ summary: 'Обновить организацию' })
  update(
    @Param('orgId') orgId: string,
    @Body() dto: UpdateOrganizationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orgs.update(orgId, dto, user.id);
  }

  @Delete(':orgId')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('org:delete')
  @ApiOperation({ summary: 'Удалить организацию (нужно подтвердить slug)' })
  async remove(
    @Param('orgId') orgId: string,
    @Body() dto: DeleteOrganizationDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.orgs.remove(orgId, dto, user.id);
    return { ok: true };
  }

  @Get(':orgId/members')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('member:read')
  @ApiOperation({ summary: 'Участники организации' })
  members(@Param('orgId') orgId: string, @Query() query: PaginationQuery) {
    return this.orgs.members(orgId, query.page, query.pageSize);
  }

  @Patch(':orgId/members/:userId')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('member:update_role')
  @ApiOperation({ summary: 'Изменить роль участника' })
  updateRole(
    @Param('orgId') orgId: string,
    @Param('userId') userId: string,
    @Body() dto: UpdateMemberRoleDto,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { role: OrgRole },
  ) {
    return this.orgs.updateMemberRole(orgId, userId, dto, user.id, ctx.role);
  }

  @Delete(':orgId/members/:userId')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('member:remove')
  @HttpCode(204)
  @ApiOperation({ summary: 'Удалить участника из организации' })
  async removeMember(
    @Param('orgId') orgId: string,
    @Param('userId') userId: string,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { role: OrgRole },
  ): Promise<void> {
    await this.orgs.removeMember(orgId, userId, user.id, ctx.role);
  }

  @Post(':orgId/leave')
  @UseGuards(OrgGuard)
  @HttpCode(204)
  @ApiOperation({ summary: 'Выйти из организации' })
  async leave(@Param('orgId') orgId: string, @CurrentUser() user: AuthUser): Promise<void> {
    await this.orgs.leave(orgId, user.id);
  }

  @Post(':orgId/transfer')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('org:transfer')
  @ApiOperation({ summary: 'Передать владение организацией' })
  transfer(
    @Param('orgId') orgId: string,
    @Body() dto: TransferOwnershipDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.orgs.transferOwnership(orgId, dto, user.id);
  }

  @Get(':orgId/invitations')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('member:invite')
  @ApiOperation({ summary: 'Ожидающие приглашения' })
  invitations(@Param('orgId') orgId: string, @Query() query: PaginationQuery) {
    return this.orgs.invitations(orgId, query.page, query.pageSize);
  }

  @Post(':orgId/invitations')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('member:invite')
  @ApiOperation({ summary: 'Пригласить участника по email или создать ссылку' })
  invite(
    @Param('orgId') orgId: string,
    @Body() dto: InviteMemberDto,
    @CurrentUser() user: AuthUser,
    @OrgCtx() ctx: { role: OrgRole },
  ) {
    return this.orgs.invite(orgId, dto, user.id, user.email.split('@')[0], ctx.role);
  }

  @Delete(':orgId/invitations/:invitationId')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('member:invite')
  @HttpCode(204)
  @ApiOperation({ summary: 'Отозвать приглашение' })
  async revokeInvitation(
    @Param('orgId') orgId: string,
    @Param('invitationId') invitationId: string,
    @CurrentUser() user: AuthUser,
  ): Promise<void> {
    await this.orgs.revokeInvitation(orgId, invitationId, user.id);
  }

  @Get(':orgId/audit-logs')
  @UseGuards(OrgGuard, PermissionsGuard)
  @RequirePermission('audit:read')
  @ApiOperation({ summary: 'Журнал действий в организации' })
  auditLogs(@Param('orgId') orgId: string, @Query() query: PaginationQuery) {
    return this.orgs.auditLogs(orgId, query.page, query.pageSize);
  }
}
