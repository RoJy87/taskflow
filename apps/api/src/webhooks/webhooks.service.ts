import { Injectable } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppException } from '../common/errors/app-exception';
import { WebhookDispatchService } from './webhook-dispatch.service';
import { assertDeliverableUrl } from './webhook-url.util';
import { CreateWebhookDto, UpdateWebhookDto } from './dto/webhook.dto';

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dispatcher: WebhookDispatchService,
  ) {}

  async list(orgId: string) {
    const hooks = await this.prisma.webhook.findMany({
      where: { orgId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        url: true,
        events: true,
        description: true,
        isActive: true,
        projectId: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { deliveries: true } },
      },
    });
    return hooks.map(({ _count, createdAt, updatedAt, ...hook }) => ({
      ...hook,
      deliveryCount: _count.deliveries,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    }));
  }

  async create(orgId: string, dto: CreateWebhookDto, actorId: string) {
    await assertDeliverableUrl(dto.url);
    if (dto.projectId) {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.projectId, orgId },
        select: { id: true },
      });
      if (!project) throw AppException.notFound('Project');
    }

    const secret = `whsec_${randomBytes(32).toString('hex')}`;
    const hook = await this.prisma.webhook.create({
      data: {
        orgId,
        projectId: dto.projectId ?? null,
        url: dto.url,
        events: dto.events,
        description: dto.description ?? null,
        secret,
        createdById: actorId,
      },
    });
    // Секрет возвращается один раз при создании — потом только ротация.
    return { ...hook, secret, createdAt: hook.createdAt.toISOString(), updatedAt: hook.updatedAt.toISOString() };
  }

  async update(orgId: string, webhookId: string, dto: UpdateWebhookDto) {
    await this.getOwned(orgId, webhookId);
    if (dto.url) await assertDeliverableUrl(dto.url);
    const hook = await this.prisma.webhook.update({
      where: { id: webhookId },
      data: {
        ...(dto.url !== undefined ? { url: dto.url } : {}),
        ...(dto.events !== undefined ? { events: dto.events } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      select: {
        id: true,
        url: true,
        events: true,
        description: true,
        isActive: true,
        projectId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    return { ...hook, createdAt: hook.createdAt.toISOString(), updatedAt: hook.updatedAt.toISOString() };
  }

  async remove(orgId: string, webhookId: string): Promise<void> {
    await this.getOwned(orgId, webhookId);
    await this.prisma.webhook.delete({ where: { id: webhookId } });
  }

  async rotateSecret(orgId: string, webhookId: string) {
    await this.getOwned(orgId, webhookId);
    const secret = `whsec_${randomBytes(32).toString('hex')}`;
    await this.prisma.webhook.update({ where: { id: webhookId }, data: { secret } });
    return { secret };
  }

  async deliveries(orgId: string, webhookId: string, page = 1, pageSize = 20) {
    await this.getOwned(orgId, webhookId);
    const take = Math.min(Math.max(pageSize, 1), 100);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.webhookDelivery.findMany({
        where: { webhookId },
        orderBy: { createdAt: 'desc' },
        skip: (Math.max(page, 1) - 1) * take,
        take,
      }),
      this.prisma.webhookDelivery.count({ where: { webhookId } }),
    ]);
    return {
      items: items.map((d) => ({
        ...d,
        createdAt: d.createdAt.toISOString(),
        deliveredAt: d.deliveredAt?.toISOString() ?? null,
      })),
      total,
      page: Math.max(page, 1),
      pageSize: take,
      hasMore: Math.max(page, 1) * take < total,
    };
  }

  /** Тестовая доставка: событие ping, чтобы проверить подпись и доступность. */
  async test(orgId: string, webhookId: string) {
    const hook = await this.getOwned(orgId, webhookId);
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        event: 'ping',
        payload: { message: 'This is a test delivery from Taskflow', webhookId: hook.id },
      },
    });
    await this.dispatcher.redeliver(delivery.id);
    return { deliveryId: delivery.id };
  }

  async redeliver(orgId: string, webhookId: string, deliveryId: string) {
    await this.getOwned(orgId, webhookId);
    const delivery = await this.prisma.webhookDelivery.findFirst({
      where: { id: deliveryId, webhookId },
      select: { id: true },
    });
    if (!delivery) throw AppException.notFound('Delivery');
    await this.dispatcher.redeliver(delivery.id);
    return { queued: true };
  }

  private async getOwned(orgId: string, webhookId: string) {
    const hook = await this.prisma.webhook.findFirst({ where: { id: webhookId, orgId } });
    if (!hook) throw AppException.notFound('Webhook');
    return hook;
  }
}
