import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { MailModule } from './mail/mail.module';
import { EventsModule } from './common/events/events.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { ProjectsModule } from './projects/projects.module';
import { TasksModule } from './tasks/tasks.module';
import { SprintsModule } from './sprints/sprints.module';
import { ViewsModule } from './views/views.module';
import { SearchModule } from './search/search.module';
import { NotificationsModule } from './notifications/notifications.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { ReportsModule } from './reports/reports.module';
import { CsvModule } from './csv/csv.module';
import { TokensModule } from './tokens/tokens.module';
import { RealtimeModule } from './realtime/realtime.module';
import { JwtAuthGuard } from './common/auth/jwt-auth.guard';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    MailModule,
    EventsModule,
    HealthModule,
    AuthModule,
    NotificationsModule,
    OrganizationsModule,
    ProjectsModule,
    TasksModule,
    SprintsModule,
    ViewsModule,
    SearchModule,
    WebhooksModule,
    ReportsModule,
    CsvModule,
    TokensModule,
    RealtimeModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: JwtAuthGuard }],
})
export class AppModule {}
