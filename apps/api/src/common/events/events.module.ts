import { Global, Module } from '@nestjs/common';
import { EventsService } from './events.service';
import { WebhooksModule } from '../../webhooks/webhooks.module';

@Global()
@Module({
  imports: [WebhooksModule],
  providers: [EventsService],
  exports: [EventsService],
})
export class EventsModule {}
