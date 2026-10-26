import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../common/auth/auth.decorators';
import { NotificationsService } from './notifications.service';
import { NotificationQuery, UpdateNotificationPreferencesDto } from './dto/notification.dto';

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Мои уведомления' })
  list(@CurrentUser() user: AuthUser, @Query() query: NotificationQuery) {
    return this.notifications.list(user.id, query.page, query.pageSize, query.unreadOnly === 'true');
  }

  @Get('unread-count')
  @ApiOperation({ summary: 'Количество непрочитанных' })
  unread(@CurrentUser() user: AuthUser) {
    return this.notifications.unreadCount(user.id);
  }

  @Post(':notificationId/read')
  @HttpCode(204)
  @ApiOperation({ summary: 'Отметить уведомление прочитанным' })
  async read(@CurrentUser() user: AuthUser, @Param('notificationId') notificationId: string): Promise<void> {
    await this.notifications.markRead(user.id, notificationId);
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Отметить все уведомления прочитанными' })
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @Get('preferences')
  @ApiOperation({ summary: 'Настройки уведомлений по типам' })
  preferences(@CurrentUser() user: AuthUser) {
    return this.notifications.preferences(user.id);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Обновить настройки уведомлений' })
  updatePreferences(@CurrentUser() user: AuthUser, @Body() dto: UpdateNotificationPreferencesDto) {
    return this.notifications.updatePreferences(user.id, dto.preferences);
  }
}
