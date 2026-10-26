import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import { requestContext } from './request-context';

type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Структурные JSON-логи: одна строка на событие, requestId во всех записях,
 * никаких секретов (пароли/токены не логируются на уровне сервисов).
 */
@Injectable()
export class JsonLogger implements NestLoggerService {
  private readonly threshold = LEVEL_WEIGHT[process.env.LOG_LEVEL ?? 'info'] ?? 20;

  debug(message: unknown, context?: string): void {
    this.write('debug', message, context);
  }

  log(message: unknown, context?: string): void {
    this.write('info', message, context);
  }

  info(message: unknown, context?: string): void {
    this.write('info', message, context);
  }

  warn(message: unknown, context?: string): void {
    this.write('warn', message, context);
  }

  error(message: unknown, stack?: string, context?: string): void {
    this.write('error', message, context, stack);
  }

  private write(level: Level, message: unknown, context?: string, stack?: string): void {
    if (LEVEL_WEIGHT[level] < this.threshold) return;
    const ctx = requestContext.getStore();
    const entry: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      msg: typeof message === 'string' ? message : JSON.stringify(message),
      ...(context ? { context } : {}),
      ...(ctx?.requestId ? { requestId: ctx.requestId } : {}),
      ...(ctx?.userId ? { userId: ctx.userId } : {}),
      ...(ctx?.method ? { method: ctx.method, path: ctx.path } : {}),
      ...(stack ? { stack } : {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  }
}
