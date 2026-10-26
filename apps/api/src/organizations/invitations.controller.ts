import { Body, Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser, Public } from '../common/auth/auth.decorators';
import { RateLimit, RateLimitGuard } from '../common/access/rate-limit.guard';
import { UseGuards } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@Controller('invitations')
export class InvitationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Public()
  @UseGuards(RateLimitGuard)
  @RateLimit({ points: 60, windowSec: 60 })
  @Get(':token')
  @ApiOperation({ summary: 'Данные приглашения по токену (для страницы принятия)' })
  preview(@Param('token') token: string) {
    return this.orgs.previewInvitation(token);
  }

  @ApiBearerAuth()
  @Post(':token/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Принять приглашение' })
  accept(@Param('token') token: string, @CurrentUser() user: AuthUser) {
    return this.orgs.acceptInvitation(token, user.id, user.email);
  }
}
