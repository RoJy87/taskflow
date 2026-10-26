import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { loadConfig } from './config/configuration';
import { configureApp } from './app.setup';
import { JsonLogger } from './common/logging/json-logger';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = new JsonLogger();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger });
  app.useLogger(logger);
  app.set('trust proxy', 1);
  configureApp(app, { webOrigin: config.webOrigin });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Taskflow API')
    .setDescription(
      'REST API трекера задач. Аутентификация: Bearer JWT (access-токен, 15 минут) или personal access token (префикс tf_).',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addServer('http://localhost:3000', 'Local')
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true, tagsSorter: 'alpha', docExpansion: 'none' },
  });

  app.enableShutdownHooks();
  await app.listen(config.port, '0.0.0.0');
  logger.log(`Taskflow API listening on :${config.port} (${config.nodeEnv})`, 'Bootstrap');
}

bootstrap().catch((error) => {
  process.stderr.write(
    JSON.stringify({ level: 'error', msg: 'Fatal bootstrap error', error: String(error?.stack ?? error) }) + '\n',
  );
  process.exit(1);
});
