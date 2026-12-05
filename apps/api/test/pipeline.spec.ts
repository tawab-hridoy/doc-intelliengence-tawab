import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as XLSX from 'xlsx';
import PDFDocument from 'pdfkit';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/db/database.service';
import { detectFileKind } from '../src/processing/file-security';
import { extractInvoiceFromTextRules, extractInvoicesFromSpreadsheetRows } from '../src/extraction/rules-extractor';
import { ValidationService } from '../src/validation/validation.service';
import { appConfig } from '../src/config/env';

function createPdfBuffer(pages: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, compress: false });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    pages.forEach((text, i) => {
      if (i > 0) doc.addPage();
      doc.fontSize(11).text(text);
    });
    doc.end();
  });
}

function createXlsxBuffer(sheets: Record<string, any[]>): Buffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('Unit Tests: File Security, Extraction & Validation', () => {
  test('detectFileKind identifies PDF, PNG, CSV and rejects unsupported types', () => {
    expect(detectFileKind(Buffer.from('%PDF-1.7 test'), 'a.pdf').kind).toBe('pdf');
    expect(detectFileKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'img.png').kind).toBe('png');
    expect(detectFileKind(Buffer.from('invoice_number,total\nINV-1,100'), 'data.csv').kind).toBe('csv');
    expect(() => detectFileKind(Buffer.from('hello'), 'malware.exe')).toThrow(/Unsupported file type/);
  });

  test('rule extractor extracts structured invoice JSON without inventing missing values', () => {
    const sample = `
      Acme Industrial Supplies Ltd
      INVOICE NUMBER: INV-2026-1001
      Invoice Date: 2026-03-15
      Bill To: Northstar Logistics Inc
      Currency: USD
      Widget Alpha | 2 | 150.00 | 300.00
      Widget Beta | 1 | 200.00 | 200.00
      Subtotal: $500.00
      Tax (10%): $50.00
      Total Amount: $550.00
    `;
    const res = extractInvoiceFromTextRules(sample);
    expect(res.invoice_number).toBe('INV-2026-1001');
    expect(res.invoice_date).toBe('2026-03-15');
    expect(res.supplier_name).toContain('Acme Industrial');
    expect(res.customer_name).toContain('Northstar Logistics');
    expect(res.subtotal).toBe(500);
    expect(res.tax).toBe(50);
    expect(res.total).toBe(550);
    expect(res.currency).toBe('USD');
    expect(res.line_items).toHaveLength(2);

    // Sparse text: missing fields MUST remain null (never invented)
    const sparse = extractInvoiceFromTextRules('Receipt for coffee');
    expect(sparse.invoice_number).toBeNull();
    expect(sparse.invoice_date).toBeNull();
    expect(sparse.total).toBeNull();
  });

  test('spreadsheet extractor handles multi-row grouped invoices', () => {
    const rows = [
      { invoice_number: 'INV-900', invoice_date: '2026-02-01', supplier_name: 'Delta Co', customer_name: 'Beta LLC', description: 'Part A', quantity: '2', unit_price: '25.00', amount: '50.00', subtotal: '75.00', tax: '7.50', total: '82.50', currency: 'USD' },
      { invoice_number: 'INV-900', invoice_date: '2026-02-01', supplier_name: 'Delta Co', customer_name: 'Beta LLC', description: 'Part B', quantity: '1', unit_price: '25.00', amount: '25.00', subtotal: '75.00', tax: '7.50', total: '82.50', currency: 'USD' },
    ];
    const invs = extractInvoicesFromSpreadsheetRows(rows, 'Sheet1', 1);
    expect(invs).toHaveLength(1);
    expect(invs[0].line_items).toHaveLength(2);
    expect(invs[0].total).toBe(82.5);
  });

  test('validation catches missing fields, negative values, and math inconsistencies', () => {
    const validator = new ValidationService();
    const bad = validator.validateInvoiceSync({
      invoice_number: null,
      invoice_date: '2026-01-10',
      supplier_name: 'Vendor X',
      customer_name: 'Client Y',
      subtotal: 100,
      tax: 10,
      total: 125, // should be 110!
      currency: 'USD',
      line_items: [{ description: 'Item', quantity: 2, unit_price: 40, amount: 90 }], // 2*40=80 != 90, sum 90 != 100
      field_confidence: {},
      field_sources: {},
      extraction_method: 'rules',
    });
    expect(bad.needsReview).toBe(true);
    const rules = bad.issues.map((i) => i.rule);
    expect(rules).toContain('missing_required_field');
    expect(rules).toContain('line_item_math_mismatch');
    expect(rules).toContain('line_items_subtotal_mismatch');
    expect(rules).toContain('subtotal_tax_total_mismatch');
  });
});

describe('Integration Tests: REST API, Background Queue, Search & Cross-Verify', () => {
  let app: INestApplication;
  const apiKey = appConfig.apiKeys[0] || 'dev-local-key-change-me';

  beforeAll(async () => {
    // Force zero-external-dep test configuration
    appConfig.databaseUrl = 'memory://';
    appConfig.queueMode = 'inprocess';
    appConfig.ocrMode = 'local';
    appConfig.llmProvider = 'rules';
    appConfig.embedProvider = 'local';

    app = await NestFactory.create(AppModule, { logger: false });
    await app.init();
  });

  afterAll(async () => {
    const db = app.get(DatabaseService);
    await db.close();
    await app.close();
  });

  async function waitForDoc(docId: string) {
    for (let i = 0; i < 40; i++) {
      const res = await request(app.getHttpServer())
        .get(`/api/documents/${docId}`)
        .set('x-api-key', apiKey);
      if (['COMPLETED', 'NEEDS_REVIEW', 'FAILED'].includes(res.body.document?.status)) {
        return res.body;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error('Timed out waiting for document processing');
  }

  test('rejects unauthenticated requests and allows public /api/health', async () => {
    await request(app.getHttpServer()).get('/api/health').expect(200);
    await request(app.getHttpServer()).get('/api/documents').expect(401);
  });

  test('uploads PDF & Excel, extracts, validates, searches, cross-verifies, and handles manual correction', async () => {
    const pdfBuf = await createPdfBuffer([
      [
        'Supplier: Apex Cloud Services',
        'Invoice Number: INV-2026-5001',
        'Invoice Date: 2026-04-10',
        'Customer: Horizon Retail Corp',
        'Currency: USD',
        'Cloud Compute Cluster | 4 | 250.00 | 1000.00',
        'Subtotal: $1000.00',
        'Tax: $80.00',
        'Total: $1080.00',
      ].join('\n'),
    ]);

    const xlsxBuf = createXlsxBuffer({
      Invoices: [
        {
          invoice_number: 'INV-2026-5001',
          invoice_date: '2026-04-10',
          supplier_name: 'Apex Cloud Services',
          customer_name: 'Horizon Retail Corp',
          subtotal: 1000,
          tax: 80,
          total: 1095, // Deliberate mismatch vs PDF (1080) for cross-verify!
          currency: 'USD',
        },
      ],
    });

    // 1. Upload PDF first and verify clean extraction & COMPLETED status
    const uploadPdf = await request(app.getHttpServer())
      .post('/api/documents')
      .set('x-api-key', apiKey)
      .attach('files', pdfBuf, 'apex-invoice.pdf')
      .expect(201);

    expect(uploadPdf.body.uploaded).toBe(1);
    const pdfDocId = uploadPdf.body.documents[0].id;
    const pdfDetail = await waitForDoc(pdfDocId);

    expect(pdfDetail.document.status).toBe('COMPLETED');
    expect(pdfDetail.invoices[0].invoice_number).toBe('INV-2026-5001');
    expect(Number(pdfDetail.invoices[0].total)).toBe(1080);

    // 2. Upload Excel ledger with same invoice # and a deliberate total mismatch (1095 vs 1080)
    const uploadXlsx = await request(app.getHttpServer())
      .post('/api/documents')
      .set('x-api-key', apiKey)
      .attach('files', xlsxBuf, 'ledger.xlsx')
      .expect(201);

    const xlsxDocId = uploadXlsx.body.documents[0].id;
    const xlsxDetail = await waitForDoc(xlsxDocId);

    // Excel had 1000 + 80 != 1095 -> NEEDS_REVIEW
    expect(xlsxDetail.document.status).toBe('NEEDS_REVIEW');

    // Cross-verification PDF <-> Excel catches total mismatch (1080 vs 1095)
    const cvRes = await request(app.getHttpServer())
      .post('/api/cross-verify')
      .set('x-api-key', apiKey)
      .send({ document_ids: [pdfDocId, xlsxDocId] })
      .expect(201);
    expect(cvRes.body.mismatches).toBeGreaterThanOrEqual(1);

    // Manual correction on Excel invoice fixes total to 1080 -> re-validates & records audit log
    const xlsxInvId = xlsxDetail.invoices[0].id;
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/invoices/${xlsxInvId}`)
      .set('x-api-key', apiKey)
      .send({ total: 1080, corrected_by: 'test-auditor', reason: 'Matched PDF invoice' })
      .expect(200);
    expect(Number(patchRes.body.invoice.total)).toBe(1080);
    expect(patchRes.body.corrections.length).toBeGreaterThanOrEqual(1);

    // Hybrid search finds the invoice
    const searchRes = await request(app.getHttpServer())
      .get('/api/search?q=Apex+Cloud&mode=hybrid')
      .set('x-api-key', apiKey)
      .expect(200);
    expect(searchRes.body.count).toBeGreaterThanOrEqual(1);
  });

  test('handles corrupted PDF cleanly as FAILED and supports reprocess endpoint', async () => {
    const corruptBuf = Buffer.from('NOT_A_REAL_PDF_FILE_CONTENT');
    const up = await request(app.getHttpServer())
      .post('/api/documents')
      .set('x-api-key', apiKey)
      .attach('files', corruptBuf, 'corrupt.pdf')
      .expect(201);

    const docId = up.body.documents[0].id;
    const detail = await waitForDoc(docId);
    expect(detail.document.status).toBe('FAILED');
    expect(detail.document.error).toMatch(/Corrupted PDF/i);

    const re = await request(app.getHttpServer())
      .post(`/api/documents/${docId}/reprocess`)
      .set('x-api-key', apiKey)
      .expect(201);
    expect(re.body.status).toBe('QUEUED');
  });
});
