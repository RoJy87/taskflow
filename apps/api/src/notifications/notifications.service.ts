import { Injectable } from '@nestjs/common';
import { NotificationType, NOTIFICATION_TYPES } from '@taskflow/shared';
import { PrismaService } from '../common/prisma/prisma.service';
import { MailService } from '../mail/mail.service';
import { EventsService } from '../common/events/events.service';
import { JsonLogger } from '../common/logging/json-logger';
import { pageArgs, paginated } from '../common/dto/pagination.dto';
import { NotificationPreferenceItemDto } from './dto/notification.dto';

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string | null;
  orgId?: string | null;
  projectId?: string | null;
  taskId?: string | null;
  actorId?: string | null;
  meta?: Record<string, unknown>;
  /** Ссылка для письма (относительный путь SPA). */
  linkPath?: string;
}

/**
 * In-app + email уведомления. Настройки хранятся по типу; отсутствие записи = включено.
 * Email отправляется асинхронно (fire-and-forget), чтобы не задерживать запрос.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new JsonLogger();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly events: EventsService,
  ) {}

  async notify(input: NotifyInput): Promise<void> {
    if (input.actorId && input.actorId === input.userId) return;

    const [preference, user] = await Promise.all([
      this.prisma.notificationPreference.findUnique({
        where: { userId_type: { userId: input.userId, type: input.type } },
      }),
      this.prisma.user.findUnique({
        where: { id: input.userId },
        select: { email: true, name: true, isActive: true },
      }),
    ]);
    if (!user || !user.isActive) return;

    const inApp = preference?.inApp ?? true;
    const email = preference?.email ?? true;

    if (inApp) {
      const created = await this.prisma.notification.create({
        data: {
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body ?? null,
          orgId: input.orgId ?? null,
          projectId: input.projectId ?? null,
          taskId: input.taskId ?? null,
          actorId: input.actorId ?? null,
          meta: (input.meta ?? undefined) as object | undefined,
        },
      });
      await this.events.emitToUser(input.userId, {
        type: 'notification.created',
        orgId: input.orgId ?? '',
        projectId: input.projectId ?? null,
        taskId: input.taskId ?? null,
        actorId: input.actorId ?? null,
        payload: {
          id: created.id,
          type: created.type,
          title: created.title,
          body: created.body,
          taskId: created.taskId,
          createdAt: created.createdAt.toISOString(),
          unread: true,
        },
      });
    }

    if (email) {
      const webOrigin = (process.env.WEB_ORIGIN ?? 'http://localhost:5173').split(',')[0];
      const link = input.linkPath ? `${webOrigin}${input.linkPath}` : undefined;
      void this.mail
        .sendNotification(user.email, input.title, input.body ?? input.title, link)
        .catch((error) => this.logger.warn(`Notification email failed: ${(error as Error).message}`, 'Notifications'));
    }
  }

  async list(userId: string, page: number, pageSize: number, unreadOnly: boolean) {
    const { skip, take } = pageArgs(page, pageSize);
    const where = { userId, ...(unreadOnly ? { readAt: null } : {}) };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return paginated(
      rows.map((n) => ({
        ...n,
        meta: (n.meta ?? null) as Record<string, unknown> | null,
        readAt: n.readAt?.toISOString() ?? null,
        createdAt: n.createdAt.toISOString(),
      })),
      total,
      page,
      pageSize,
    );
  }

  async unreadCount(userId: string): Promise<{ count: number }> {
    const count = await this.prisma.notification.count({ where: { userId, readAt: null } });
    return { count };
  }

  async markRead(userId: string, notificationId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  async preferences(userId: string) {
    const stored = await this.prisma.notificationPreference.findMany({ where: { userId } });
    const map = new Map(stored.map((p) => [p.type, p]));
    return NOTIFICATION_TYPES.map((type) => ({
      type,
      inApp: map.get(type)?.inApp ?? true,
      email: map.get(type)?.email ?? true,
    }));
  }

  async updatePreferences(userId: string, preferences: NotificationPreferenceItemDto[]) {
    await this.prisma.$transaction(
      preferences.map((preference) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_type: { userId, type: preference.type } },
          create: { userId, type: preference.type, inApp: preference.inApp, email: preference.email },
          update: { inApp: preference.inApp, email: preference.email },
        }),
      ),
    );
    return this.preferences(userId);
  }
}
