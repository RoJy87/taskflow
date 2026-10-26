import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import { requestContext } from './request-context';

/**
 * Проставляет X-Request-Id (или генерирует), оборачивает обработку в
 * AsyncLocalStorage и логирует завершение запроса с длительностью.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    const incoming = req.headers['x-request-id'];
    const requestId = typeof incoming === 'string' && incoming.length <= 100 ? incoming : randomUUID();
    const startedAt = Date.now();

    res.setHeader('X-Request-Id', requestId);

    requestContext.run(
      { requestId, method: req.method, path: req.originalUrl, startedAt },
      () => {
        res.on('finish', () => {
          const duration = Date.now() - startedAt;
          if (req.originalUrl.startsWith('/health')) return;
          if (process.env.LOG_REQUESTS === 'false') return;
          process.stdout.write(
            JSON.stringify({
              ts: new Date().toISOString(),
              level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
              msg: 'request',
              requestId,
              method: req.method,
              path: req.originalUrl,
              status: res.statusCode,
              durationMs: duration,
            }) + '\n',
          );
        });
        next();
      },
    );
  }
}
