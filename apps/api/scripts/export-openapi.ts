/**
 * Экспорт OpenAPI-спецификации в docs/openapi.json без запуска сервера.
 * Запуск: pnpm --filter @taskflow/api openapi:export
 */
import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AppModule } from '../src/app.module';

async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1', { exclude: ['health/live', 'health/ready'] });

  const config = new DocumentBuilder()
    .setTitle('Taskflow API')
    .setDescription(
      'REST API трекера задач. Аутентификация: Bearer JWT (access-токен, 15 минут) или personal access token (префикс tf_).',
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addServer('http://localhost:3000', 'Local')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  const outputPath = join(process.cwd(), '../../docs/openapi.json');
  mkdirSync(join(process.cwd(), '../../docs'), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(document, null, 2));
  console.log(`OpenAPI written to ${outputPath} (${Object.keys(document.paths).length} paths)`);
  // WebSocket-гейтвей и воркер держат event loop, поэтому выходим явно.
  await Promise.race([app.close(), new Promise((resolve) => setTimeout(resolve, 3000))]);
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
