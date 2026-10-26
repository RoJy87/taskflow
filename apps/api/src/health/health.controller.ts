import { Controller, Get, Header } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/auth/auth.decorators';
import { PrismaService } from '../common/prisma/prisma.service';
import { RedisService } from '../common/redis/redis.service';

const startedAt = Date.now();

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get('live')
  @ApiOperation({ summary: 'Liveness probe — процесс жив' })
  live(): { status: string; uptimeSec: number } {
    return { status: 'ok', uptimeSec: Math.round((Date.now() - startedAt) / 1000) };
  }

  @Public()
  @Get('ready')
  @ApiOperation({ summary: 'Readiness probe — БД и Redis доступны' })
  @Header('Cache-Control', 'no-store')
  async ready(): Promise<{
    status: 'ok' | 'degraded';
    checks: Record<string, { status: string; latencyMs?: number; error?: string }>;
    uptimeSec: number;
    version: string;
  }> {
    const checks: Record<string, { status: string; latencyMs?: number; error?: string }> = {};

    const dbStart = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      checks.database = { status: 'up', latencyMs: Date.now() - dbStart };
    } catch (error) {
      checks.database = { status: 'down', error: (error as Error).message };
    }

    const redisStart = Date.now();
    try {
      const pong = await this.redis.client.ping();
      checks.redis = { status: pong === 'PONG' ? 'up' : 'down', latencyMs: Date.now() - redisStart };
    } catch (error) {
      checks.redis = { status: 'down', error: (error as Error).message };
    }

    const status = Object.values(checks).every((c) => c.status === 'up') ? 'ok' : 'degraded';
    return {
      status,
      checks,
      uptimeSec: Math.round((Date.now() - startedAt) / 1000),
      version: process.env.APP_VERSION ?? '1.0.0',
    };
  }
}
