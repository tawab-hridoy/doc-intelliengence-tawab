import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { appConfig } from './config/env';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.enableCors({
    origin: appConfig.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  });
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: false }));

  await app.listen(appConfig.port);
  Logger.log(
    `Document Intelligence API listening on http://localhost:${appConfig.port} (queue=${appConfig.queueMode}, ocr=${appConfig.ocrMode}, llm=${appConfig.llmProvider})`,
    'Bootstrap',
  );
}

bootstrap();
