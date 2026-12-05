import { Injectable } from '@nestjs/common';
import { appConfig } from '../config/env';
import { DatabaseService } from '../db/database.service';
import { ExtractedInvoice } from '../extraction/types';
import { round2 } from '../extraction/rules-extractor';

export interface ValidationIssueInput {
  rule: string;
  severity: 'error' | 'warning';
  field?: string;
  message: string;
  details?: Record<string, any>;
}

export interface ValidationOutcome {
  issues: ValidationIssueInput[];
  needsReview: boolean;
}

@Injectable()
export class ValidationService {
  constructor(private readonly db?: DatabaseService) {}

  validateInvoiceSync(
    invoice: ExtractedInvoice,
    opts?: { avgOcrConfidence?: number | null; isDuplicateFile?: boolean },
  ): ValidationOutcome {
    const issues: ValidationIssueInput[] = [];
    const tol = appConfig.amountTolerance;

    // 1. Missing required fields
    const required: Array<[keyof ExtractedInvoice, string]> = [
      ['invoice_number', 'Invoice number is missing'],
      ['invoice_date', 'Invoice date is missing'],
      ['supplier_name', 'Supplier name is missing'],
      ['total', 'Total amount is missing'],
    ];
    for (const [field, message] of required) {
      const val = invoice[field];
      if (val === null || val === undefined || val === '') {
        issues.push({ rule: 'missing_required_field', severity: 'error', field, message });
      }
    }

    if (!invoice.currency) {
      issues.push({
        rule: 'missing_currency',
        severity: 'warning',
        field: 'currency',
        message: 'Currency code not detected',
      });
    }

    // 2. Numeric sanity checks
    if (invoice.subtotal !== null && invoice.subtotal < 0) {
      issues.push({
        rule: 'negative_amount',
        severity: 'error',
        field: 'subtotal',
        message: `Subtotal is negative (${invoice.subtotal})`,
      });
    }
    if (invoice.tax !== null && invoice.tax < 0) {
      issues.push({
        rule: 'negative_amount',
        severity: 'error',
        field: 'tax',
        message: `Tax is negative (${invoice.tax})`,
      });
    }
    if (invoice.total !== null && invoice.total <= 0) {
      issues.push({
        rule: 'invalid_total',
        severity: 'error',
        field: 'total',
        message: `Total amount must be positive (${invoice.total})`,
      });
    }

    // 3. Date validity
    if (invoice.invoice_date) {
      const dt = Date.parse(invoice.invoice_date);
      if (Number.isNaN(dt)) {
        issues.push({
          rule: 'invalid_date',
          severity: 'error',
          field: 'invoice_date',
          message: `Invalid invoice date: ${invoice.invoice_date}`,
        });
      }
    }

    // 4. Line item math: quantity * unit_price == amount
    if (invoice.line_items && invoice.line_items.length > 0) {
      let lineSum = 0;
      let counted = 0;
      invoice.line_items.forEach((item, idx) => {
        if (item.quantity !== null && item.unit_price !== null && item.amount !== null) {
          const expected = round2(item.quantity * item.unit_price);
          if (Math.abs(expected - item.amount) > tol) {
            issues.push({
              rule: 'line_item_math_mismatch',
              severity: 'error',
              field: `line_items[${idx}]`,
              message: `Line item ${idx + 1}: ${item.quantity} × ${item.unit_price} = ${expected}, but amount is ${item.amount}`,
              details: { expected, actual: item.amount, index: idx },
            });
          }
        }
        if (item.amount !== null) {
          lineSum = round2(lineSum + item.amount);
          counted++;
        }
      });

      // 5. Sum(line_items) == subtotal
      if (counted > 0 && invoice.subtotal !== null) {
        if (Math.abs(lineSum - invoice.subtotal) > tol) {
          issues.push({
            rule: 'line_items_subtotal_mismatch',
            severity: 'error',
            field: 'subtotal',
            message: `Sum of line items (${lineSum}) does not match subtotal (${invoice.subtotal})`,
            details: { lineSum, subtotal: invoice.subtotal },
          });
        }
      }
    }

    // 6. Subtotal + tax == total
    if (invoice.subtotal !== null && invoice.total !== null) {
      const taxVal = invoice.tax ?? 0;
      const expectedTotal = round2(invoice.subtotal + taxVal);
      if (Math.abs(expectedTotal - invoice.total) > tol) {
        issues.push({
          rule: 'subtotal_tax_total_mismatch',
          severity: 'error',
          field: 'total',
          message: `Subtotal (${invoice.subtotal}) + Tax (${taxVal}) = ${expectedTotal}, but Total is ${invoice.total}`,
          details: { subtotal: invoice.subtotal, tax: taxVal, expectedTotal, actualTotal: invoice.total },
        });
      }

      // 7. Unusual tax rate
      if (invoice.tax !== null && invoice.subtotal > 0) {
        const rate = invoice.tax / invoice.subtotal;
        if (rate > appConfig.maxTaxRate) {
          issues.push({
            rule: 'unusual_tax_rate',
            severity: 'warning',
            field: 'tax',
            message: `Tax rate (${(rate * 100).toFixed(1)}%) exceeds threshold (${(appConfig.maxTaxRate * 100).toFixed(0)}%)`,
            details: { rate },
          });
        }
      }
    }

    // 8. Low OCR or extraction confidence
    if (
      opts?.avgOcrConfidence !== null &&
      opts?.avgOcrConfidence !== undefined &&
      opts.avgOcrConfidence < appConfig.ocrConfidenceThreshold
    ) {
      issues.push({
        rule: 'low_ocr_confidence',
        severity: 'warning',
        field: 'document',
        message: `Low OCR confidence (${opts.avgOcrConfidence.toFixed(1)}% < ${appConfig.ocrConfidenceThreshold}%)`,
        details: { avgOcrConfidence: opts.avgOcrConfidence },
      });
    }

    for (const [field, score] of Object.entries(invoice.field_confidence || {})) {
      if (typeof score === 'number' && score < appConfig.reviewConfidenceThreshold) {
        issues.push({
          rule: 'low_field_confidence',
          severity: 'warning',
          field,
          message: `Low extraction confidence on "${field}" (${(score * 100).toFixed(0)}%)`,
          details: { confidence: score },
        });
      }
    }

    if (opts?.isDuplicateFile) {
      issues.push({
        rule: 'duplicate_file',
        severity: 'error',
        field: 'document',
        message: 'Identical file (matching SHA-256 hash) was already uploaded',
      });
    }

    const needsReview = issues.some((i) => i.severity === 'error');
    return { issues, needsReview };
  }

  async validateInvoice(
    invoice: ExtractedInvoice,
    opts?: {
      excludeInvoiceId?: string;
      avgOcrConfidence?: number | null;
      isDuplicateFile?: boolean;
    },
  ): Promise<ValidationOutcome> {
    const base = this.validateInvoiceSync(invoice, opts);

    // 9. Duplicate invoice check in DB (same supplier + invoice_number)
    if (this.db && invoice.invoice_number) {
      const params: any[] = [invoice.invoice_number.trim()];
      let sql = `SELECT id, document_id, supplier_name FROM invoices WHERE upper(invoice_number) = upper($1)`;
      if (invoice.supplier_name) {
        params.push(invoice.supplier_name.trim());
        sql += ` AND lower(coalesce(supplier_name, '')) = lower($${params.length})`;
      }
      if (opts?.excludeInvoiceId) {
        params.push(opts.excludeInvoiceId);
        sql += ` AND id <> $${params.length}`;
      }
      sql += ' LIMIT 1';

      const dup = await this.db.query(sql, params);
      if (dup.rows.length > 0) {
        base.issues.push({
          rule: 'duplicate_invoice',
          severity: 'error',
          field: 'invoice_number',
          message: `Duplicate invoice number "${invoice.invoice_number}" for supplier "${invoice.supplier_name || 'unknown'}"`,
          details: { existingInvoiceId: dup.rows[0].id, existingDocumentId: dup.rows[0].document_id },
        });
        base.needsReview = true;
      }
    }

    return base;
  }
}
