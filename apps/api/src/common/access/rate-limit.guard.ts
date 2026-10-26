import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AppException } from '../errors/app-exception';
import { RedisService } from '../redis/redis.service';
import { ScopedRequest } from '../auth/auth.decorators';

export interface RateLimitOptions {
  /** Сколько запросов разрешено в окне. */
  points: number;
  /** Длина окна в секундах. */
  windowSec: number;
  /** Что считать ключом: ip (по умолчанию), ip+email из body, user. */
  keyBy?: 'ip' | 'ip+email' | 'user';
  /** Сообщение в 429. */
  message?: string;
}

export const RATE_LIMIT_KEY = 'rateLimit';
export const RateLimit = (options: RateLimitOptions): MethodDecorator =>
  SetMetadata(RATE_LIMIT_KEY, options);

/**
 * Rate limiting на Redis: фиксированное окно, ключ = маршрут + IP (+ email).
 * Применяется точечно на auth-эндпоинтах и дорогих операциях (импорт, поиск).
 * При недоступности Redis запрос пропускается (не превращаем сбой кэша в отказ сервиса).
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const options = this.reflector.get<RateLimitOptions>(RATE_LIMIT_KEY, context.getHandler());
    if (!options) return true;

    const req = context.switchToHttp().getRequest<ScopedRequest>();
    const route = `${req.method}:${req.path}`;
    const ip = req.ip ?? 'unknown';
    const email =
      options.keyBy === 'ip+email' && typeof req.body?.email === 'string'
        ? String(req.body.email).toLowerCase().slice(0, 100)
        : '';
    const userPart = options.keyBy === 'user' ? (req.user?.id ?? 'anon') : '';
    const key = `rl:${route}:${ip}:${email}:${userPart}`;

    // Множитель нужен интеграционным тестам, которые создают сотни запросов
    // с одного IP: продовые лимиты при этом не меняются.
    const factor = Number(process.env.RATE_LIMIT_FACTOR ?? 1) || 1;
    const limit = Math.max(1, Math.round(options.points * factor));

    try {
      const count = await this.redis.incrementWindow(key, options.windowSec);
      if (count > limit) {
        throw new AppException(
          'RATE_LIMITED',
          options.message ?? `Too many requests. Try again in ${options.windowSec} seconds.`,
          { retryAfter: options.windowSec },
        );
      }
    } catch (error) {
      if (error instanceof AppException) throw error;
      // Redis недоступен — не блокируем трафик
    }
    return true;
  }
}
