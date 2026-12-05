import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { appConfig } from './config/env';
import { DatabaseService } from './db/database.service';
import { StorageService } from './processing/storage.service';
import { DocumentProcessorService } from './processing/document-processor.service';
import { LlmExtractorService } from './extraction/llm-extractor.service';
import { ValidationService } from './validation/validation.service';
import { EmbeddingsService } from './search/embeddings.service';
import { SearchService } from './search/search.service';
import { CrossVerifyService } from './cross-verify/cross-verify.service';
import { PipelineService } from './queue/pipeline.service';
import { JobQueueService } from './queue/job-queue.service';
import { ApiKeyGuard } from './auth/api-key.guard';
import { DocumentsController } from './api/documents.controller';
import { InvoicesController } from './api/invoices.controller';
import { SystemController } from './api/system.controller';

@Module({
  imports: [
    ThrottlerModule.forRoot([
      {
        ttl: appConfig.rateLimitTtlMs,
        limit: appConfig.rateLimitMax,
      },
    ]),
  ],
  controllers: [DocumentsController, InvoicesController, SystemController],
  providers: [
    DatabaseService,
    StorageService,
    DocumentProcessorService,
    LlmExtractorService,
    ValidationService,
    EmbeddingsService,
    SearchService,
    CrossVerifyService,
    PipelineService,
    JobQueueService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: ApiKeyGuard },
  ],
})
export class AppModule {}
