import { Module } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';
import { WebhookDispatchService } from './webhook-dispatch.service';
import { WebhookProcessor } from './webhook.processor';

@Module({
  controllers: [WebhooksController],
  providers: [WebhooksService, WebhookDispatchService, WebhookProcessor],
  exports: [WebhookDispatchService, WebhooksService],
})
export class WebhooksModule {}
