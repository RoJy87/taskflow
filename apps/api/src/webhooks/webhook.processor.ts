import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import { createHmac } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { JsonLogger } from '../common/logging/json-logger';
import { WEBHOOK_QUEUE } from './webhook-dispatch.service';
import { assertDeliverableUrl } from './webhook-url.util';

interface DeliverJob {
  deliveryId: string;
}

@Injectable()
export class WebhookProcessor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new JsonLogger();
  private worker: Worker | null = null;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (process.env.RUN_INLINE_WORKER === 'false') {
      this.logger.log('Inline webhook worker disabled (RUN_INLINE_WORKER=false)', 'WebhookProcessor');
      return;
    }
    const connection = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: null,
    });
    this.worker = new Worker<DeliverJob>(
      WEBHOOK_QUEUE,
      async (job: Job<DeliverJob>) => this.deliver(job),
      { connection, concurrency: Number(process.env.WEBHOOK_CONCURRENCY ?? 5) },
    );
    this.worker.on('failed', (job, error) => {
      this.logger.warn(`Webhook job ${job?.id} failed (attempt ${job?.attemptsMade}): ${error.message}`, 'WebhookProcessor');
    });
    this.logger.log('Webhook worker started', 'WebhookProcessor');
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  private async deliver(job: Job<DeliverJob>): Promise<void> {
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: job.data.deliveryId },
      include: { webhook: true },
    });
    if (!delivery) return;
    if (!delivery.webhook.isActive) {
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: { error: 'Webhook is disabled', success: false },
      });
      return;
    }

    const body = JSON.stringify({
      id: delivery.id,
      event: delivery.event,
      createdAt: delivery.createdAt.toISOString(),
      data: delivery.payload,
    });
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = createHmac('sha256', delivery.webhook.secret)
      .update(`${timestamp}.${body}`)
      .digest('hex');

    const started = Date.now();
    let statusCode: number | null = null;
    let responseBody: string | null = null;
    let error: string | null = null;

    try {
      await assertDeliverableUrl(delivery.webhook.url);
      const response = await fetch(delivery.webhook.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'Taskflow-Webhook/1.0',
          'x-taskflow-event': delivery.event,
          'x-taskflow-delivery': delivery.id,
          'x-taskflow-timestamp': timestamp,
          'x-taskflow-signature': `sha256=${signature}`,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      statusCode = response.status;
      responseBody = (await response.text().catch(() => '')).slice(0, 2000);
      if (!response.ok) error = `HTTP ${response.status}`;
    } catch (caught) {
      error = (caught as Error).message;
    }

    const success = error === null && statusCode !== null && statusCode >= 200 && statusCode < 300;
    await this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        statusCode,
        responseBody,
        success,
        error,
        attempts: { increment: 1 },
        durationMs: Date.now() - started,
        deliveredAt: success ? new Date() : null,
      },
    });

    if (!success) throw new Error(error ?? 'Delivery failed');
  }
}
