import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { SearchService } from '../search/search.service';
import { CrossVerifyService } from '../cross-verify/cross-verify.service';
import { JobQueueService } from '../queue/job-queue.service';
import { appConfig } from '../config/env';

@Controller('api')
export class SystemController {
  constructor(
    private readonly db: DatabaseService,
    private readonly searchService: SearchService,
    private readonly crossVerify: CrossVerifyService,
    private readonly queue: JobQueueService,
  ) {}

  @Get('health')
  async health() {
    await this.db.query('SELECT 1');
    return {
      status: 'ok',
      db_driver: this.db.driver,
      pgvector: this.db.isPgVectorEnabled,
      ocr_mode: appConfig.ocrMode,
      llm_provider: appConfig.llmProvider,
      embed_provider: appConfig.embedProvider,
      queue: this.queue.getQueueStats(),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('metrics')
  async metrics() {
    const [docStats, invStats, issueStats, avgTime] = await Promise.all([
      this.db.query(`SELECT status, count(*)::int AS count FROM documents GROUP BY status`),
      this.db.query(`SELECT review_status, count(*)::int AS count FROM invoices GROUP BY review_status`),
      this.db.query(
        `SELECT rule, severity, count(*)::int AS count FROM validation_issues WHERE NOT resolved GROUP BY rule, severity ORDER BY count DESC`,
      ),
      this.db.query(
        `SELECT coalesce(avg(processing_ms), 0)::int AS avg_ms,
                coalesce(sum(page_count), 0)::int AS total_pages,
                count(*)::int AS total_documents
         FROM documents`,
      ),
    ]);

    return {
      totals: avgTime.rows[0],
      documents_by_status: docStats.rows,
      invoices_by_review_status: invStats.rows,
      top_validation_issues: issueStats.rows,
      queue: this.queue.getQueueStats(),
    };
  }

  @Get('search')
  async search(
    @Query('q') q?: string,
    @Query('mode') mode?: 'keyword' | 'semantic' | 'hybrid',
    @Query('supplier') supplier?: string,
    @Query('status') status?: string,
    @Query('file_kind') fileKind?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('min_total') minTotal?: string,
    @Query('max_total') maxTotal?: string,
    @Query('limit') limit?: string,
  ) {
    return this.searchService.search({
      q,
      mode,
      supplier,
      status,
      fileKind,
      dateFrom,
      dateTo,
      minTotal: minTotal ? Number(minTotal) : undefined,
      maxTotal: maxTotal ? Number(maxTotal) : undefined,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Post('cross-verify')
  async runCrossVerify(@Body() body: { document_ids?: string[] }) {
    return this.crossVerify.runCrossVerification(body?.document_ids);
  }

  @Get('cross-verify')
  async listCrossVerify() {
    const checks = await this.crossVerify.listCrossChecks();
    return { count: checks.length, checks };
  }
}
