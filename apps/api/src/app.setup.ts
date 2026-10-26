import { INestApplication, ValidationError, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { AppException } from './common/errors/app-exception';
import { RequestContextMiddleware } from './common/logging/request-context.middleware';

/**
 * Общая настройка приложения для main.ts и интеграционных тестов:
 * одинаковые пайпы, фильтры и префикс — иначе тесты проверяют не то,
 * что работает в проде.
 */
export function configureApp(app: INestApplication, options: { webOrigin?: string } = {}): void {
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  app.use(cookieParser());
  const middleware = new RequestContextMiddleware();
  app.use(middleware.use.bind(middleware));

  const origins = (options.webOrigin ?? process.env.WEB_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  app.enableCors({
    origin: origins.length ? origins : true,
    credentials: true,
    exposedHeaders: ['X-Request-Id'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-Request-Id', 'If-Match'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      exceptionFactory: (errors) =>
        new AppException('VALIDATION_ERROR', 'Request validation failed', flattenErrors(errors)),
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });
}

function flattenErrors(errors: ValidationError[], parent = ''): Array<{ field: string; messages: string[] }> {
  const result: Array<{ field: string; messages: string[] }> = [];
  for (const error of errors) {
    const field = parent ? `${parent}.${error.property}` : error.property;
    if (error.constraints) result.push({ field, messages: Object.values(error.constraints) });
    if (error.children?.length) result.push(...flattenErrors(error.children, field));
  }
  return result;
}
