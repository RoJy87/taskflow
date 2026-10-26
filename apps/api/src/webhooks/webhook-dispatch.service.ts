import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { JsonLogger } from '../common/logging/json-logger';
import type { DomainEvent } from '../common/events/events.service';

export const WEBHOOK_QUEUE = 'webhook-delivery';

/**
 * Ставит доставку webhook'а в BullMQ. Отдельная запись webhook_deliveries
 * на каждую попытку-цепочку: в БД виден статус, код ответа и ошибка.
 */
@Injectable()
export class WebhookDispatchService {
  private readonly logger = new JsonLogger();
  readonly queue: Queue;

  constructor(private readonly prisma: PrismaService) {
    const connection = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
    });
    this.queue = new Queue(WEBHOOK_QUEUE, {
      connection,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 86400, count: 1000 },
        removeOnFail: { age: 604800, count: 5000 },
      },
    });
  }

  async dispatch(event: DomainEvent): Promise<void> {
    const hooks = await this.prisma.webhook.findMany({
      where: {
        orgId: event.orgId,
        isActive: true,
        events: { has: event.type },
        OR: [{ projectId: null }, ...(event.projectId ? [{ projectId: event.projectId }] : [])],
      },
      select: { id: true, url: true },
    });
    if (!hooks.length) return;

    const data = {
      type: event.type,
      orgId: event.orgId,
      projectId: event.projectId ?? null,
      taskId: event.taskId ?? null,
      actorId: event.actorId ?? null,
      payload: event.payload,
    };

    for (const hook of hooks) {
      const delivery = await this.prisma.webhookDelivery.create({
        data: { webhookId: hook.id, event: event.type, payload: data as unknown as Prisma.InputJsonValue },
      });
      await this.queue.add(
        'deliver',
        { deliveryId: delivery.id },
        { jobId: `${delivery.id}` },
      );
      this.logger.debug(`Webhook ${hook.id} queued for ${event.type}`, 'WebhookDispatch');
    }
  }

  async redeliver(deliveryId: string): Promise<void> {
    await this.queue.add('deliver', { deliveryId }, { jobId: `${deliveryId}-retry-${Date.now()}` });
  }
}
