import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
  Sse,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { Observable } from 'rxjs';
import { appConfig } from '../config/env';
import { DatabaseService } from '../db/database.service';
import { detectFileKind, sanitizeFilename } from '../processing/file-security';
import { StorageService } from '../processing/storage.service';
import { JobQueueService } from '../queue/job-queue.service';
import { PipelineProgressEvent, PipelineService } from '../queue/pipeline.service';

@Controller('api/documents')
export class DocumentsController {
  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly queue: JobQueueService,
    private readonly pipeline: PipelineService,
  ) {}

  @Post()
  @UseInterceptors(
    FilesInterceptor('files', appConfig.maxFilesPerUpload, {
      limits: { fileSize: appConfig.maxUploadMb * 1024 * 1024 },
    }),
  )
  async uploadDocuments(@UploadedFiles() files: Express.Multer.File[]) {
    if (!files || files.length === 0) {
      throw new BadRequestException('No files uploaded. Use multipart field "files".');
    }

    const created: any[] = [];

    for (const file of files) {
      const safeName = sanitizeFilename(file.originalname);
      let detected;
      try {
        detected = detectFileKind(file.buffer, safeName);
      } catch (err: any) {
        created.push({
          original_name: safeName,
          status: 'REJECTED',
          error: err.message,
        });
        continue;
      }

      // Check for duplicate file hash
      const dupRes = await this.db.query<{ id: string }>(
        'SELECT id FROM documents WHERE sha256 = $1 ORDER BY created_at ASC LIMIT 1',
        [detected.sha256],
      );
      const duplicateOf = dupRes.rows[0]?.id ?? null;

      const storageKey = this.storage.saveBuffer(file.buffer, safeName);

      const docRes = await this.db.query(
        `INSERT INTO documents (original_name, storage_key, mime_type, file_kind, sha256, size_bytes, status, duplicate_of)
         VALUES ($1, $2, $3, $4, $5, $6, 'QUEUED', $7)
         RETURNING *`,
        [
          safeName,
          storageKey,
          detected.mimeType,
          detected.kind,
          detected.sha256,
          file.size,
          duplicateOf,
        ],
      );

      const doc = docRes.rows[0];
      const jobId = await this.queue.enqueueDocument(doc.id, 'upload');
      created.push({ ...doc, job_id: jobId });
    }

    return {
      uploaded: created.length,
      documents: created,
    };
  }

  @Get()
  async listDocuments(
    @Query('status') status?: string,
    @Query('file_kind') fileKind?: string,
    @Query('q') q?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    const where: string[] = [];
    const params: any[] = [];
    const push = (v: any) => {
      params.push(v);
      return `$${params.length}`;
    };

    if (status) where.push(`d.status = ${push(status)}`);
    if (fileKind) where.push(`d.file_kind = ${push(fileKind)}`);
    if (q) where.push(`d.original_name ILIKE ${push(`%${q}%`)}`);

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const res = await this.db.query(
      `SELECT d.*,
              (SELECT count(*)::int FROM invoices i WHERE i.document_id = d.id) AS invoice_count,
              (SELECT count(*)::int FROM validation_issues vi WHERE vi.document_id = d.id AND NOT vi.resolved) AS open_issues
       FROM documents d
       ${whereSql}
       ORDER BY d.created_at DESC
       LIMIT ${push(limit)}`,
      params,
    );

    return { count: res.rows.length, documents: res.rows };
  }

  @Get(':id')
  async getDocument(@Param('id') id: string) {
    const docRes = await this.db.query('SELECT * FROM documents WHERE id = $1', [id]);
    if (docRes.rows.length === 0) throw new NotFoundException('Document not found');

    const [pages, invoices, jobs, events, issues] = await Promise.all([
      this.db.query(
        'SELECT id, page_no, sheet_name, method, left(text, 8000) AS text, ocr_confidence, error FROM document_pages WHERE document_id = $1 ORDER BY page_no ASC',
        [id],
      ),
      this.db.query('SELECT * FROM invoices WHERE document_id = $1 ORDER BY seq ASC', [id]),
      this.db.query('SELECT * FROM processing_jobs WHERE document_id = $1 ORDER BY created_at DESC', [id]),
      this.db.query('SELECT * FROM processing_events WHERE document_id = $1 ORDER BY id ASC LIMIT 100', [id]),
      this.db.query('SELECT * FROM validation_issues WHERE document_id = $1 ORDER BY severity ASC, created_at ASC', [id]),
    ]);

    // Attach line items to each invoice
    const invoiceList = await Promise.all(
      invoices.rows.map(async (inv) => {
        const li = await this.db.query(
          'SELECT * FROM line_items WHERE invoice_id = $1 ORDER BY position ASC',
          [inv.id],
        );
        return {
          ...inv,
          line_items: li.rows,
          issues: issues.rows.filter((iss) => iss.invoice_id === inv.id),
        };
      }),
    );

    return {
      document: docRes.rows[0],
      pages: pages.rows,
      invoices: invoiceList,
      jobs: jobs.rows,
      events: events.rows,
      issues: issues.rows,
    };
  }

  @Get(':id/file')
  async downloadOriginalFile(@Param('id') id: string, @Res() res: Response) {
    const docRes = await this.db.query('SELECT * FROM documents WHERE id = $1', [id]);
    if (docRes.rows.length === 0) throw new NotFoundException('Document not found');
    const doc = docRes.rows[0];
    if (!this.storage.exists(doc.storage_key)) {
      throw new NotFoundException('Stored file not found on disk');
    }
    const fullPath = this.storage.resolvePath(doc.storage_key);
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${doc.original_name}"`);
    res.sendFile(fullPath);
  }

  @Sse(':id/events')
  streamProgress(@Param('id') id: string): Observable<{ data: PipelineProgressEvent }> {
    return new Observable((subscriber) => {
      const handler = (event: PipelineProgressEvent) => {
        subscriber.next({ data: event });
        if (event.status === 'COMPLETED' || event.status === 'NEEDS_REVIEW' || event.status === 'FAILED') {
          subscriber.complete();
        }
      };
      this.pipeline.events.on(`doc:${id}`, handler);
      return () => {
        this.pipeline.events.off(`doc:${id}`, handler);
      };
    });
  }

  @Post(':id/reprocess')
  async reprocessDocument(@Param('id') id: string) {
    const docRes = await this.db.query('SELECT * FROM documents WHERE id = $1', [id]);
    if (docRes.rows.length === 0) throw new NotFoundException('Document not found');

    await this.db.query(
      `UPDATE documents SET status = 'QUEUED', error = NULL, progress = 0, updated_at = now() WHERE id = $1`,
      [id],
    );
    const jobId = await this.queue.enqueueDocument(id, 'reprocess');
    return { document_id: id, job_id: jobId, status: 'QUEUED' };
  }
}
