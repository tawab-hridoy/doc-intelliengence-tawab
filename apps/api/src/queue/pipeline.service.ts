import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { DatabaseService } from '../db/database.service';
import { DocumentProcessorService } from '../processing/document-processor.service';
import { LlmExtractorService } from '../extraction/llm-extractor.service';
import { extractInvoicesFromSpreadsheetRows } from '../extraction/rules-extractor';
import { ExtractedInvoice } from '../extraction/types';
import { ValidationService } from '../validation/validation.service';
import { SearchService } from '../search/search.service';

export interface PipelineProgressEvent {
  documentId: string;
  jobId: string;
  stage: string;
  progress: number;
  status: string;
  message?: string;
}

@Injectable()
export class PipelineService {
  private readonly logger = new Logger(PipelineService.name);
  public readonly events = new EventEmitter();

  constructor(
    private readonly db: DatabaseService,
    private readonly processor: DocumentProcessorService,
    private readonly extractor: LlmExtractorService,
    private readonly validator: ValidationService,
    private readonly search: SearchService,
  ) {
    this.events.setMaxListeners(200);
  }

  private async emitProgress(
    documentId: string,
    jobId: string,
    stage: string,
    progress: number,
    status: string,
    message?: string,
    level: 'info' | 'warn' | 'error' = 'info',
  ) {
    await this.db.query(
      `UPDATE documents SET progress = $2, updated_at = now() WHERE id = $1`,
      [documentId, progress],
    );
    await this.db.query(
      `UPDATE processing_jobs SET stage = $2, progress = $3 WHERE id = $1`,
      [jobId, stage, progress],
    );
    await this.db.query(
      `INSERT INTO processing_events (document_id, job_id, level, event, data)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [documentId, jobId, level, stage, JSON.stringify({ progress, status, message })],
    );
    const payload: PipelineProgressEvent = {
      documentId,
      jobId,
      stage,
      progress,
      status,
      message,
    };
    this.events.emit(`doc:${documentId}`, payload);
  }

  async runDocumentJob(documentId: string, jobId: string): Promise<void> {
    const startMs = Date.now();

    const docRes = await this.db.query('SELECT * FROM documents WHERE id = $1', [documentId]);
    const doc = docRes.rows[0];
    if (!doc) throw new Error(`Document ${documentId} not found`);

    await this.db.query(
      `UPDATE documents SET status = 'PROCESSING', error = NULL, progress = 5, updated_at = now() WHERE id = $1`,
      [documentId],
    );
    await this.db.query(
      `UPDATE processing_jobs SET status = 'active', attempts = attempts + 1, started_at = now(), error = NULL WHERE id = $1`,
      [jobId],
    );
    await this.emitProgress(documentId, jobId, 'started', 5, 'PROCESSING', `Processing ${doc.original_name}`);

    try {
      // 1. Document processing (PDF text / OCR / Spreadsheet parsing)
      const processed = await this.processor.processDocument(
        doc.storage_key,
        doc.file_kind,
        async (pct, stage) => {
          await this.emitProgress(documentId, jobId, stage, pct, 'PROCESSING');
        },
      );

      // Clear previous derived data on reprocess
      await this.db.query('DELETE FROM document_pages WHERE document_id = $1', [documentId]);
      await this.db.query('DELETE FROM invoices WHERE document_id = $1', [documentId]);
      await this.db.query('DELETE FROM validation_issues WHERE document_id = $1', [documentId]);

      for (const p of processed.pages) {
        await this.db.query(
          `INSERT INTO document_pages (document_id, page_no, sheet_name, method, text, ocr_confidence, error)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            documentId,
            p.pageNo,
            p.sheetName ?? null,
            p.method,
            p.text,
            p.ocrConfidence ?? null,
            p.error ?? null,
          ],
        );
      }

      await this.db.query(
        `UPDATE documents
         SET source_type = $2, page_count = $3, avg_ocr_confidence = $4, updated_at = now()
         WHERE id = $1`,
        [documentId, processed.sourceType, processed.pageCount, processed.avgOcrConfidence],
      );

      // 2. Segment pages into logical invoices and extract structured JSON
      await this.emitProgress(documentId, jobId, 'extracting', 65, 'PROCESSING', 'Extracting structured invoice fields');
      const segments = this.processor.segmentPagesIntoInvoices(processed.pages);
      const extractedList: ExtractedInvoice[] = [];

      for (const seg of segments) {
        if (seg.rows && seg.rows.length > 0) {
          const sheetInvoices = extractInvoicesFromSpreadsheetRows(
            seg.rows,
            seg.sheetName,
            seg.pageFrom,
          );
          extractedList.push(...sheetInvoices);
        } else {
          const inv = await this.extractor.extractFromText(seg.text);
          inv.page_from = seg.pageFrom;
          inv.page_to = seg.pageTo;
          extractedList.push(inv);
        }
      }

      // Ensure at least one record is created even if text was sparse so validation flags missing fields
      if (extractedList.length === 0) {
        extractedList.push({
          invoice_number: null,
          invoice_date: null,
          supplier_name: null,
          customer_name: null,
          subtotal: null,
          tax: null,
          total: null,
          currency: null,
          line_items: [],
          field_confidence: {},
          field_sources: {},
          extraction_method: 'rules',
          page_from: 1,
          page_to: processed.pageCount,
        });
      }

      // 3. Validate & persist invoices + line items + validation issues
      await this.emitProgress(documentId, jobId, 'validating', 82, 'PROCESSING', `Validating ${extractedList.length} invoice(s)`);
      let anyNeedsReview = false;
      const chunksToIndex: Array<{
        invoiceId?: string | null;
        pageNo?: number | null;
        kind: 'page' | 'invoice_summary';
        content: string;
      }> = [];

      for (let i = 0; i < extractedList.length; i++) {
        const inv = extractedList[i];
        const validation = await this.validator.validateInvoice(inv, {
          avgOcrConfidence: processed.avgOcrConfidence,
          isDuplicateFile: Boolean(doc.duplicate_of),
        });
        const reviewStatus = validation.needsReview ? 'NEEDS_REVIEW' : 'AUTO_APPROVED';
        if (validation.needsReview) anyNeedsReview = true;

        const invInsert = await this.db.query<{ id: string }>(
          `INSERT INTO invoices (
             document_id, seq, invoice_number, invoice_date, supplier_name, customer_name,
             subtotal, tax, total, currency, field_confidence, field_sources,
             extraction_method, raw_extraction, review_status, page_from, page_to, sheet_name, source_rows
           ) VALUES (
             $1, $2, $3, $4, $5, $6,
             $7, $8, $9, $10, $11::jsonb, $12::jsonb,
             $13, $14::jsonb, $15, $16, $17, $18, $19
           ) RETURNING id`,
          [
            documentId,
            i + 1,
            inv.invoice_number,
            inv.invoice_date,
            inv.supplier_name,
            inv.customer_name,
            inv.subtotal,
            inv.tax,
            inv.total,
            inv.currency,
            JSON.stringify(inv.field_confidence || {}),
            JSON.stringify(inv.field_sources || {}),
            inv.extraction_method,
            JSON.stringify(inv.raw_extraction || {}),
            reviewStatus,
            inv.page_from ?? 1,
            inv.page_to ?? processed.pageCount,
            inv.sheet_name ?? null,
            inv.source_rows ?? null,
          ],
        );

        const invoiceId = invInsert.rows[0].id;

        for (let li = 0; li < inv.line_items.length; li++) {
          const item = inv.line_items[li];
          await this.db.query(
            `INSERT INTO line_items (invoice_id, position, description, quantity, unit_price, amount)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [invoiceId, li + 1, item.description, item.quantity, item.unit_price, item.amount],
          );
        }

        for (const issue of validation.issues) {
          await this.db.query(
            `INSERT INTO validation_issues (document_id, invoice_id, rule, severity, field, message, details)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
            [
              documentId,
              invoiceId,
              issue.rule,
              issue.severity,
              issue.field ?? null,
              issue.message,
              JSON.stringify(issue.details || {}),
            ],
          );
        }

        const summaryText = [
          `Invoice ${inv.invoice_number || 'unknown'}`,
          inv.supplier_name ? `Supplier: ${inv.supplier_name}` : '',
          inv.customer_name ? `Customer: ${inv.customer_name}` : '',
          inv.invoice_date ? `Date: ${inv.invoice_date}` : '',
          inv.total !== null ? `Total: ${inv.currency || ''} ${inv.total}` : '',
          inv.line_items.map((l) => l.description).filter(Boolean).join(', '),
        ]
          .filter(Boolean)
          .join(' | ');

        chunksToIndex.push({
          invoiceId,
          pageNo: inv.page_from ?? 1,
          kind: 'invoice_summary',
          content: summaryText,
        });
      }

      // 4. Index page text chunks for keyword + semantic search
      await this.emitProgress(documentId, jobId, 'indexing', 92, 'PROCESSING', 'Indexing text and embeddings');
      for (const p of processed.pages.slice(0, 200)) {
        if (p.text.trim()) {
          chunksToIndex.push({
            invoiceId: null,
            pageNo: p.pageNo,
            kind: 'page',
            content: p.text.slice(0, 3000),
          });
        }
      }
      await this.search.indexDocumentChunks(documentId, chunksToIndex);

      const processingMs = Date.now() - startMs;
      const finalStatus = anyNeedsReview ? 'NEEDS_REVIEW' : 'COMPLETED';

      await this.db.query(
        `UPDATE documents
         SET status = $2, progress = 100, processing_ms = $3, processed_at = now(), updated_at = now()
         WHERE id = $1`,
        [documentId, finalStatus, processingMs],
      );
      await this.db.query(
        `UPDATE processing_jobs
         SET status = 'completed', stage = 'completed', progress = 100, finished_at = now()
         WHERE id = $1`,
        [jobId],
      );
      await this.emitProgress(
        documentId,
        jobId,
        'completed',
        100,
        finalStatus,
        `Processed ${extractedList.length} invoice(s) in ${processingMs}ms`,
      );
    } catch (err: any) {
      const processingMs = Date.now() - startMs;
      const errMsg = err?.message || 'Unknown processing error';
      this.logger.error(`Document ${documentId} failed: ${errMsg}`);

      await this.db.query(
        `UPDATE documents
         SET status = 'FAILED', error = $2, processing_ms = $3, updated_at = now()
         WHERE id = $1`,
        [documentId, errMsg, processingMs],
      );
      await this.db.query(
        `UPDATE processing_jobs
         SET status = 'failed', stage = 'failed', error = $2, finished_at = now()
         WHERE id = $1`,
        [jobId, errMsg],
      );
      await this.emitProgress(documentId, jobId, 'failed', 100, 'FAILED', errMsg, 'error');
      throw err;
    }
  }
}
