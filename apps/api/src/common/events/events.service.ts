import { Injectable } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { JsonLogger } from '../logging/json-logger';
import { WebhookDispatchService } from '../../webhooks/webhook-dispatch.service';

export type DomainEventType =
  | 'task.created'
  | 'task.updated'
  | 'task.deleted'
  | 'task.moved'
  | 'comment.created'
  | 'comment.updated'
  | 'comment.deleted'
  | 'sprint.started'
  | 'sprint.completed'
  | 'attachment.created'
  | 'notification.created';

export interface DomainEvent {
  type: DomainEventType;
  orgId: string;
  projectId?: string | null;
  taskId?: string | null;
  actorId?: string | null;
  payload: Record<string, unknown>;
  /** Только для notification.created: кому показать. */
  targetUserId?: string | null;
}

export const REALTIME_CHANNEL = 'tf:events';

/**
 * Единая точка публикации доменных событий.
 *  - Redis pub/sub → WebSocket-клиенты (в т.ч. другие инстансы API);
 *  - webhooks → BullMQ с ретраями.
 * Ошибка доставки события не должна ломать бизнес-операцию, поэтому всё
 * обёрнуто в try/catch: запись в БД уже закоммичена, событие — вторично.
 */
@Injectable()
export class EventsService {
  private readonly logger = new JsonLogger();

  constructor(
    private readonly redis: RedisService,
    private readonly webhooks: WebhookDispatchService,
  ) {}

  async emit(event: DomainEvent): Promise<void> {
    const envelope = { ...event, ts: new Date().toISOString() };
    try {
      await this.redis.publisher.publish(REALTIME_CHANNEL, JSON.stringify(envelope));
    } catch (error) {
      this.logger.warn(`Realtime publish failed: ${(error as Error).message}`, 'EventsService');
    }

    if (event.type === 'notification.created') return;
    try {
      await this.webhooks.dispatch(event);
    } catch (error) {
      this.logger.warn(`Webhook enqueue failed: ${(error as Error).message}`, 'EventsService');
    }
  }

  /** Публикация в комнату пользователя (уведомления в UI). */
  async emitToUser(userId: string, event: DomainEvent): Promise<void> {
    await this.emit({ ...event, targetUserId: userId });
  }
}
