import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import Redis from 'ioredis';
import { closeTestContext, getTestContext, TestContext } from './helpers';

let ctx: TestContext;
let redis: Redis;

beforeAll(async () => {
  ctx = await getTestContext();
  redis = new Redis(process.env.REDIS_URL ?? 'redis://127.0.0.1:6379/1');
});
afterAll(async () => {
  await redis.quit();
  await closeTestContext();
});

describe('rate limiting', () => {
  it('returns 429 after the configured number of attempts on auth endpoints', async () => {
    const previous = process.env.RATE_LIMIT_FACTOR;
    process.env.RATE_LIMIT_FACTOR = '1';

    // чистим счётчики лимитера, чтобы тест не зависел от порядка запуска
    const keys = await redis.keys('rl:*');
    if (keys.length) await redis.del(...keys);

    let limited = 0;
    let lastStatus = 0;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const response = await ctx
        .http()
        .post('/api/v1/auth/forgot-password')
        .send({ email: `limit-${attempt}@example.com` });
      lastStatus = response.status;
      if (response.status === 429) {
        limited += 1;
        expect(response.body.error.code).toBe('RATE_LIMITED');
      }
    }
    expect(limited).toBeGreaterThan(0);
    expect(lastStatus).toBe(429);

    process.env.RATE_LIMIT_FACTOR = previous;
  });

  it('does not limit read endpoints for normal usage', async () => {
    const response = await ctx.http().get('/health/ready').expect(200);
    expect(response.body.status).toBe('ok');
  });
});
