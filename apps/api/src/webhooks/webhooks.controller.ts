import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { OrgGuard } from '../common/access/scope.guards';
import { PermissionsGuard } from '../common/access/permissions.guard';
import { AuthUser, CurrentUser, RequirePermission } from '../common/auth/auth.decorators';
import { WebhooksService } from './webhooks.service';
import { CreateWebhookDto, UpdateWebhookDto } from './dto/webhook.dto';

@ApiTags('webhooks')
@ApiBearerAuth()
@Controller('organizations/:orgId/webhooks')
@UseGuards(OrgGuard, PermissionsGuard)
export class WebhooksController {
  constructor(private readonly webhooks: WebhooksService) {}

  @Get()
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Список webhook-подписок организации' })
  list(@Param('orgId') orgId: string) {
    return this.webhooks.list(orgId);
  }

  @Post()
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Создать webhook (секрет возвращается один раз)' })
  create(@Param('orgId') orgId: string, @Body() dto: CreateWebhookDto, @CurrentUser() user: AuthUser) {
    return this.webhooks.create(orgId, dto, user.id);
  }

  @Patch(':webhookId')
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Обновить webhook' })
  update(
    @Param('orgId') orgId: string,
    @Param('webhookId') webhookId: string,
    @Body() dto: UpdateWebhookDto,
  ) {
    return this.webhooks.update(orgId, webhookId, dto);
  }

  @Delete(':webhookId')
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Удалить webhook' })
  async remove(@Param('orgId') orgId: string, @Param('webhookId') webhookId: string) {
    await this.webhooks.remove(orgId, webhookId);
    return { ok: true };
  }

  @Post(':webhookId/rotate-secret')
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Перевыпустить секрет подписи' })
  rotate(@Param('orgId') orgId: string, @Param('webhookId') webhookId: string) {
    return this.webhooks.rotateSecret(orgId, webhookId);
  }

  @Get(':webhookId/deliveries')
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'История доставок webhook' })
  deliveries(
    @Param('orgId') orgId: string,
    @Param('webhookId') webhookId: string,
    @Query('page', new ParseIntPipe({ optional: true })) page?: number,
    @Query('pageSize', new ParseIntPipe({ optional: true })) pageSize?: number,
  ) {
    return this.webhooks.deliveries(orgId, webhookId, page ?? 1, pageSize ?? 20);
  }

  @Post(':webhookId/test')
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Отправить тестовую доставку (событие ping)' })
  test(@Param('orgId') orgId: string, @Param('webhookId') webhookId: string) {
    return this.webhooks.test(orgId, webhookId);
  }

  @Post(':webhookId/deliveries/:deliveryId/redeliver')
  @RequirePermission('webhook:manage')
  @ApiOperation({ summary: 'Повторить доставку' })
  redeliver(
    @Param('orgId') orgId: string,
    @Param('webhookId') webhookId: string,
    @Param('deliveryId') deliveryId: string,
  ) {
    return this.webhooks.redeliver(orgId, webhookId, deliveryId);
  }
}
