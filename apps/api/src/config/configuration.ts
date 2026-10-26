export interface AppConfig {
  nodeEnv: string;
  port: number;
  webOrigin: string;
  databaseUrl: string;
  redisUrl: string;
  jwt: {
    accessSecret: string;
    refreshSecret: string;
    accessTtl: number;
    refreshTtl: number;
  };
  cookieSecure: boolean;
  smtp: { host: string; port: number; from: string };
  upload: { dir: string; maxBytes: number };
  logLevel: string;
}

function num(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(): AppConfig {
  const required = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length && process.env.NODE_ENV !== 'test') {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const accessSecret = process.env.JWT_ACCESS_SECRET ?? 'test-access-secret-000000000000000000';
  const refreshSecret = process.env.JWT_REFRESH_SECRET ?? 'test-refresh-secret-00000000000000000';
  if (process.env.NODE_ENV === 'production') {
    for (const [name, secret] of [
      ['JWT_ACCESS_SECRET', accessSecret],
      ['JWT_REFRESH_SECRET', refreshSecret],
    ] as const) {
      if (secret.startsWith('change-me') || secret.length < 32) {
        throw new Error(`${name} must be set to a random string of at least 32 chars in production`);
      }
    }
    if (accessSecret === refreshSecret) {
      throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
    }
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: num(process.env.API_PORT, 3000),
    webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
    databaseUrl: process.env.DATABASE_URL ?? '',
    redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
    jwt: {
      accessSecret,
      refreshSecret,
      accessTtl: num(process.env.ACCESS_TOKEN_TTL, 900),
      refreshTtl: num(process.env.REFRESH_TOKEN_TTL, 60 * 60 * 24 * 30),
    },
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    smtp: {
      host: process.env.SMTP_HOST ?? 'localhost',
      port: num(process.env.SMTP_PORT, 1025),
      from: process.env.SMTP_FROM ?? 'Taskflow <no-reply@taskflow.local>',
    },
    upload: {
      dir: process.env.UPLOAD_DIR ?? './uploads',
      maxBytes: num(process.env.MAX_UPLOAD_BYTES, 25 * 1024 * 1024),
    },
    logLevel: process.env.LOG_LEVEL ?? 'info',
  };
}
