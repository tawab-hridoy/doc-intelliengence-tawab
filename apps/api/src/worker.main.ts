import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { JobQueueService } from './queue/job-queue.service';

async function bootstrapWorker() {
  const app = await NestFactory.createApplicationContext(AppModule);
  const queue = app.get(JobQueueService);
  queue.startBullWorker();
  Logger.log('Standalone BullMQ Worker started', 'Worker');
}

bootstrapWorker();
