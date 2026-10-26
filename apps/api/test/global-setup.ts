import { execSync } from 'node:child_process';
import Redis from 'ioredis';

export default async function globalSetup(): Promise<void> {
  const databaseUrl =
    process.env.TEST_DATABASE_URL ?? 'postgresql://taskflow:taskflow@127.0.0.1:5432/taskflow_test?schema=public';
  process.env.DATABASE_URL = databaseUrl;
  execSync('npx prisma migrate deploy', {
    cwd: `${__dirname}/..`,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'pipe',
  });

  const redis = new Redis(process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/1');
  await redis.flushdb();
  await redis.quit();
}
