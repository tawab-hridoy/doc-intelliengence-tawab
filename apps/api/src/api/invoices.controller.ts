import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { ValidationService } from '../validation/validation.service';
import { ExtractedInvoice } from '../extraction/types';
import { normalizeCurrency, normalizeDate, parseNumber } from '../extraction/rules-extractor';

interface UpdateInvoiceDto {
  invoice_number?: string | null;
  invoice_date?: string | null;
  supplier_name?: string | null;
  customer_name?: string | null;
  subtotal?: number | null;
  tax?: number | null;
  total?: number | null;
  currency?: string | null;
  review_status?: 'AUTO_APPROVED' | 'NEEDS_REVIEW' | 'APPROVED' | 'REJECTED';
  line_items?: Array<{
    description: string | null;
    quantity: number | null;
    unit_price: number | null;
    amount: number | null;
  }>;
  corrected_by?: string;
  reason?: string;
}

@Controller('api')
export class InvoicesController {
  constructor(
    private readonly db: DatabaseService,
    private readonly validator: ValidationService,
  ) {}

  @Get('invoices/:id')
  async getInvoice(@Param('id') id: string) {
    const invRes = await this.db.query(
      `SELECT i.*, d.original_name, d.file_kind, d.status AS document_status
       FROM invoices i
       JOIN documents d ON d.id = i.document_id
       WHERE i.id = $1`,
      [id],
    );
    if (invRes.rows.length === 0) throw new NotFoundException('Invoice not found');

    const [lineItems, issues, corrections] = await Promise.all([
      this.db.query('SELECT * FROM line_items WHERE invoice_id = $1 ORDER BY position ASC', [id]),
      this.db.query('SELECT * FROM validation_issues WHERE invoice_id = $1 ORDER BY severity ASC, created_at ASC', [id]),
      this.db.query('SELECT * FROM corrections WHERE invoice_id = $1 ORDER BY at DESC', [id]),
    ]);

    return {
      invoice: invRes.rows[0],
      line_items: lineItems.rows,
      issues: issues.rows,
      corrections: corrections.rows,
    };
  }

  @Patch('invoices/:id')
  async correctInvoice(@Param('id') id: string, @Body() body: UpdateInvoiceDto) {
    const invRes = await this.db.query('SELECT * FROM invoices WHERE id = $1', [id]);
    if (invRes.rows.length === 0) throw new NotFoundException('Invoice not found');
    const existing = invRes.rows[0];

    const correctedBy = body.corrected_by || 'reviewer';
    const reason = body.reason || 'Manual correction';

    const updatedFields = {
      invoice_number:
        body.invoice_number !== undefined ? body.invoice_number : existing.invoice_number,
      invoice_date:
        body.invoice_date !== undefined
          ? normalizeDate(body.invoice_date) ?? body.invoice_date
          : existing.invoice_date
            ? new Date(existing.invoice_date).toISOString().slice(0, 10)
            : null,
      supplier_name:
        body.supplier_name !== undefined ? body.supplier_name : existing.supplier_name,
      customer_name:
        body.customer_name !== undefined ? body.customer_name : existing.customer_name,
      subtotal:
        body.subtotal !== undefined ? parseNumber(body.subtotal) : parseNumber(existing.subtotal),
      tax: body.tax !== undefined ? parseNumber(body.tax) : parseNumber(existing.tax),
      total: body.total !== undefined ? parseNumber(body.total) : parseNumber(existing.total),
      currency:
        body.currency !== undefined
          ? normalizeCurrency(body.currency) ?? body.currency
          : existing.currency,
    };

    // Audit log for every changed scalar field
    const scalarKeys = [
      'invoice_number',
      'invoice_date',
      'supplier_name',
      'customer_name',
      'subtotal',
      'tax',
      'total',
      'currency',
    ] as const;

    for (const key of scalarKeys) {
      const oldStr = existing[key] === null || existing[key] === undefined ? null : String(existing[key]);
      const newStr = updatedFields[key] === null || updatedFields[key] === undefined ? null : String(updatedFields[key]);
      if (oldStr !== newStr) {
        await this.db.query(
          `INSERT INTO corrections (invoice_id, field, old_value, new_value, corrected_by, reason)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, key, oldStr, newStr, correctedBy, reason],
        );
      }
    }

    // Update line items if provided
    let currentLineItems: any[];
    if (Array.isArray(body.line_items)) {
      await this.db.query('DELETE FROM line_items WHERE invoice_id = $1', [id]);
      for (let i = 0; i < body.line_items.length; i++) {
        const li = body.line_items[i];
        await this.db.query(
          `INSERT INTO line_items (invoice_id, position, description, quantity, unit_price, amount)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            id,
            i + 1,
            li.description ?? null,
            parseNumber(li.quantity),
            parseNumber(li.unit_price),
            parseNumber(li.amount),
          ],
        );
      }
      currentLineItems = body.line_items;
    } else {
      const liRes = await this.db.query(
        'SELECT description, quantity, unit_price, amount FROM line_items WHERE invoice_id = $1 ORDER BY position ASC',
        [id],
      );
      currentLineItems = liRes.rows.map((r) => ({
        description: r.description,
        quantity: parseNumber(r.quantity),
        unit_price: parseNumber(r.unit_price),
        amount: parseNumber(r.amount),
      }));
    }

    // Re-run validation
    const candidate: ExtractedInvoice = {
      ...updatedFields,
      line_items: currentLineItems,
      field_confidence: existing.field_confidence || {},
      field_sources: existing.field_sources || {},
      extraction_method: existing.extraction_method || 'rules',
    };

    const validation = await this.validator.validateInvoice(candidate, {
      excludeInvoiceId: id,
    });

    const newReviewStatus =
      body.review_status || (validation.needsReview ? 'NEEDS_REVIEW' : 'APPROVED');

    await this.db.query(
      `UPDATE invoices
       SET invoice_number = $2, invoice_date = $3, supplier_name = $4, customer_name = $5,
           subtotal = $6, tax = $7, total = $8, currency = $9, review_status = $10, updated_at = now()
       WHERE id = $1`,
      [
        id,
        updatedFields.invoice_number,
        updatedFields.invoice_date,
        updatedFields.supplier_name,
        updatedFields.customer_name,
        updatedFields.subtotal,
        updatedFields.tax,
        updatedFields.total,
        updatedFields.currency,
        newReviewStatus,
      ],
    );

    // Replace validation issues for this invoice
    await this.db.query('DELETE FROM validation_issues WHERE invoice_id = $1', [id]);
    for (const issue of validation.issues) {
      await this.db.query(
        `INSERT INTO validation_issues (document_id, invoice_id, rule, severity, field, message, details)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          existing.document_id,
          id,
          issue.rule,
          issue.severity,
          issue.field ?? null,
          issue.message,
          JSON.stringify(issue.details || {}),
        ],
      );
    }

    // Update parent document status if no invoices still need review
    const remRes = await this.db.query<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM invoices WHERE document_id = $1 AND review_status = 'NEEDS_REVIEW'`,
      [existing.document_id],
    );
    const parentStatus = remRes.rows[0].cnt > 0 ? 'NEEDS_REVIEW' : 'COMPLETED';
    await this.db.query(
      `UPDATE documents SET status = $2, updated_at = now() WHERE id = $1`,
      [existing.document_id, parentStatus],
    );

    return this.getInvoice(id);
  }

  @Get('review-queue')
  async getReviewQueue(@Query('limit') limitRaw?: string) {
    const limit = Math.min(Math.max(Number(limitRaw) || 50, 1), 200);
    const res = await this.db.query(
      `SELECT i.*, d.original_name, d.file_kind,
              (SELECT json_agg(vi.*) FROM validation_issues vi WHERE vi.invoice_id = i.id AND NOT vi.resolved) AS issues
       FROM invoices i
       JOIN documents d ON d.id = i.document_id
       WHERE i.review_status = 'NEEDS_REVIEW'
       ORDER BY i.created_at DESC
       LIMIT $1`,
      [limit],
    );
    return { count: res.rows.length, items: res.rows };
  }
}
