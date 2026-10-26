import 'reflect-metadata';
import { ValidationError, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { loadConfig } from './config/configuration';
import { AllExceptionsFilter } from './common/errors/all-exceptions.filter';
import { AppException } from './common/errors/app-exception';
import { JsonLogger } from './common/logging/json-logger';
import { RequestContextMiddleware } from './common/logging/request-context.middleware';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = new JsonLogger();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger, bufferLogs: false });
  app.useLogger(logger);

  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  app.use(cookieParser());
  app.use(new RequestContextMiddleware().use.bind(new RequestContextMiddleware()));

  const origins = config.webOrigin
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

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Taskflow API')
    .setDescription(
      'REST API трекера задач. Аутентификация: Bearer JWT (access-токен) или personal access token (префикс tf_).',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addTag('auth')
    .addTag('organizations')
    .addTag('projects')
    .addTag('tasks')
    .addTag('sprints')
    .addTag('search')
    .addTag('notifications')
    .addTag('webhooks')
    .addTag('reports')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true, tagsSorter: 'alpha' },
  });

  app.enableShutdownHooks();
  await app.listen(config.port, '0.0.0.0');
  logger.log(`Taskflow API listening on :${config.port} (${config.nodeEnv})`, 'Bootstrap');
}

function flattenErrors(errors: ValidationError[], parent = ''): Array<{ field: string; messages: string[] }> {
  const result: Array<{ field: string; messages: string[] }> = [];
  for (const error of errors) {
    const field = parent ? `${parent}.${error.property}` : error.property;
    if (error.constraints) {
      result.push({ field, messages: Object.values(error.constraints) });
    }
    if (error.children?.length) {
      result.push(...flattenErrors(error.children, field));
    }
  }
  return result;
}

bootstrap().catch((error) => {
  process.stderr.write(
    JSON.stringify({ level: 'error', msg: 'Fatal bootstrap error', error: String(error?.stack ?? error) }) + '\n',
  );
  process.exit(1);
});
