import { Global, Injectable, Module, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import Redis from 'ioredis';
import { JsonLogger } from '../logging/json-logger';

/**
 * Redis используется для: rate limiting, кэша API-токенов и прав,
 * pub/sub realtime и очередей BullMQ.
 */
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new JsonLogger();
  readonly client: Redis;
  readonly subscriber: Redis;
  readonly publisher: Redis;

  constructor() {
    const url = process.env.REDIS_URL ?? 'redis://localhost:6379';
    const options = { maxRetriesPerRequest: null as null, enableOfflineQueue: true, lazyConnect: false };
    this.client = new Redis(url, options);
    this.subscriber = new Redis(url, options);
    this.publisher = new Redis(url, options);

    this.client.on('error', (err) => this.logger.warn(`Redis client error: ${err.message}`, 'RedisService'));
  }

  async onModuleInit(): Promise<void> {
    await this.client.ping();
    this.logger.log('Redis connected', 'RedisService');
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.client.quit(), this.subscriber.quit(), this.publisher.quit()]);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.client.set(key, JSON.stringify(value), 'EX', ttlSeconds);
  }

  /** Скользящее окно на фиксированных бакетах: INCR + EXPIRE, без лишних зависимостей. */
  async incrementWindow(key: string, ttlSeconds: number): Promise<number> {
    const bucket = `${key}:${Math.floor(Date.now() / (ttlSeconds * 1000))}`;
    const count = await this.client.incr(bucket);
    if (count === 1) await this.client.expire(bucket, ttlSeconds + 1);
    return count;
  }
}

@Global()
@Module({
  providers: [RedisService],
  exports: [RedisService],
})
export class RedisModule {}
