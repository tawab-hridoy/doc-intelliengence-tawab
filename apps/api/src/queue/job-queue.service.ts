import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { appConfig } from '../config/env';
import { DatabaseService } from '../db/database.service';
import { PipelineService } from './pipeline.service';

interface QueuedTask {
  documentId: string;
  jobId: string;
  attemptsLeft: number;
}

@Injectable()
export class JobQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobQueueService.name);
  private bullQueue: Queue | null = null;
  private bullWorker: Worker | null = null;
  private redisConn: IORedis | null = null;

  // In-process queue state (Option C zero-install mode)
  private pending: QueuedTask[] = [];
  private activeCount = 0;

  constructor(
    private readonly db: DatabaseService,
    private readonly pipeline: PipelineService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (appConfig.queueMode === 'bullmq') {
      try {
        this.redisConn = new IORedis(appConfig.redisUrl, {
          maxRetriesPerRequest: null,
          lazyConnect: true,
        });
        await this.redisConn.connect();
        this.bullQueue = new Queue('document-processing', { connection: this.redisConn });
        if (appConfig.runWorkerInApi) {
          this.startBullWorker();
        }
        this.logger.log('Initialized BullMQ queue (Redis connected)');
      } catch (err: any) {
        this.logger.warn(
          `Redis unavailable (${err.message}); falling back to in-process background queue`,
        );
        this.bullQueue = null;
      }
    } else {
      this.logger.log(
        `Initialized in-process background queue (concurrency=${appConfig.workerConcurrency})`,
      );
    }
  }

  startBullWorker(): void {
    if (!this.redisConn) {
      this.redisConn = new IORedis(appConfig.redisUrl, { maxRetriesPerRequest: null });
    }
    this.bullWorker = new Worker(
      'document-processing',
      async (job) => {
        await this.pipeline.runDocumentJob(job.data.documentId, job.data.jobId);
      },
      {
        connection: this.redisConn,
        concurrency: appConfig.workerConcurrency,
      },
    );
  }

  async enqueueDocument(
    documentId: string,
    trigger: 'upload' | 'reprocess' | 'retry' | 'recovery' = 'upload',
  ): Promise<string> {
    const jobRes = await this.db.query<{ id: string }>(
      `INSERT INTO processing_jobs (document_id, trigger, stage, status, progress)
       VALUES ($1, $2, 'queued', 'queued', 0)
       RETURNING id`,
      [documentId, trigger],
    );
    const jobId = jobRes.rows[0].id;

    if (this.bullQueue) {
      const bullJob = await this.bullQueue.add(
        'process-document',
        { documentId, jobId },
        {
          attempts: appConfig.jobAttempts,
          backoff: { type: 'exponential', delay: appConfig.jobBackoffMs },
        },
      );
      await this.db.query('UPDATE processing_jobs SET queue_job_id = $2 WHERE id = $1', [
        jobId,
        String(bullJob.id),
      ]);
    } else {
      this.pending.push({ documentId, jobId, attemptsLeft: appConfig.jobAttempts });
      setImmediate(() => this.drainInProcess());
    }

    return jobId;
  }

  private drainInProcess(): void {
    while (this.activeCount < appConfig.workerConcurrency && this.pending.length > 0) {
      const task = this.pending.shift()!;
      this.activeCount++;
      this.pipeline
        .runDocumentJob(task.documentId, task.jobId)
        .catch((err) => {
          const msg = String(err?.message || '');
          // Don't waste retries on corrupted files
          const isPermanent = /corrupted|unsupported|missing %PDF|invalid ZIP|invalid OLE2/i.test(msg);
          if (!isPermanent && task.attemptsLeft > 1) {
            task.attemptsLeft--;
            setTimeout(() => {
              this.pending.push(task);
              this.drainInProcess();
            }, appConfig.jobBackoffMs);
          }
        })
        .finally(() => {
          this.activeCount--;
          this.drainInProcess();
        });
    }
  }

  getQueueStats() {
    return {
      mode: this.bullQueue ? 'bullmq' : 'inprocess',
      pending: this.pending.length,
      active: this.activeCount,
    };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.bullWorker) await this.bullWorker.close();
    if (this.bullQueue) await this.bullQueue.close();
    if (this.redisConn) await this.redisConn.quit();
  }
}
