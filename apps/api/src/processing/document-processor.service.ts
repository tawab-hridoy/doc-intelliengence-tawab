import { Injectable, Logger } from '@nestjs/common';
import * as XLSX from 'xlsx';
import Jimp from 'jimp';
import { createWorker, Worker as TesseractWorker } from 'tesseract.js';
import { appConfig } from '../config/env';
import { FileKind } from './file-security';
import { StorageService } from './storage.service';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const PDFJS = require('pdf-parse/lib/pdf.js/v2.0.550/build/pdf.js');

export interface ProcessedPage {
  pageNo: number;
  sheetName?: string;
  method: 'text' | 'ocr' | 'sheet' | 'failed';
  text: string;
  ocrConfidence?: number;
  error?: string;
  rows?: Record<string, any>[];
}

export interface ProcessedDocumentResult {
  sourceType: 'digital_pdf' | 'scanned_pdf' | 'mixed_pdf' | 'image' | 'spreadsheet' | 'csv';
  pageCount: number;
  pages: ProcessedPage[];
  avgOcrConfidence: number | null;
}

export interface PageRange {
  pageFrom: number;
  pageTo: number;
  text: string;
  sheetName?: string;
  rows?: Record<string, any>[];
}

@Injectable()
export class DocumentProcessorService {
  private readonly logger = new Logger(DocumentProcessorService.name);
  private ocrWorker: TesseractWorker | null = null;
  private ocrInitPromise: Promise<TesseractWorker> | null = null;

  constructor(private readonly storage: StorageService) {}

  async processDocument(
    storageKey: string,
    fileKind: FileKind,
    onProgress?: (pct: number, stage: string) => Promise<void> | void,
  ): Promise<ProcessedDocumentResult> {
    if (appConfig.ocrMode === 'http') {
      try {
        return await this.processViaHttpService(storageKey, fileKind, onProgress);
      } catch (err: any) {
        this.logger.warn(
          `HTTP OCR service unreachable (${err.message}); falling back to local Node pipeline`,
        );
      }
    }

    const buffer = this.storage.readBuffer(storageKey);

    if (fileKind === 'pdf') {
      return this.processPdf(buffer, onProgress);
    }
    if (fileKind === 'png' || fileKind === 'jpeg' || fileKind === 'tiff') {
      return this.processImage(buffer, onProgress);
    }
    if (fileKind === 'xlsx' || fileKind === 'xls' || fileKind === 'csv') {
      return this.processSpreadsheet(buffer, fileKind, onProgress);
    }

    throw new Error(`Unsupported file kind: ${fileKind}`);
  }

  private async processViaHttpService(
    storageKey: string,
    fileKind: FileKind,
    onProgress?: (pct: number, stage: string) => Promise<void> | void,
  ): Promise<ProcessedDocumentResult> {
    await onProgress?.(10, 'ocr_http_service');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.ocrTimeoutMs);
    try {
      const resp = await fetch(`${appConfig.ocrServiceUrl}/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storage_key: storageKey,
          file_kind: fileKind,
          batch_size: appConfig.ocrPageBatch,
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`OCR HTTP ${resp.status}: ${text.slice(0, 200)}`);
      }
      const data: any = await resp.json();
      await onProgress?.(60, 'ocr_complete');
      return {
        sourceType: data.source_type,
        pageCount: data.page_count,
        avgOcrConfidence: data.avg_ocr_confidence ?? null,
        pages: (data.pages || []).map((p: any) => ({
          pageNo: p.page_no,
          sheetName: p.sheet_name ?? undefined,
          method: p.method,
          text: p.text || '',
          ocrConfidence: p.ocr_confidence ?? undefined,
          error: p.error ?? undefined,
          rows: p.rows ?? undefined,
        })),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async processPdf(
    buffer: Buffer,
    onProgress?: (pct: number, stage: string) => Promise<void> | void,
  ): Promise<ProcessedDocumentResult> {
    if (buffer.length < 5 || buffer.subarray(0, 4).toString('ascii') !== '%PDF') {
      throw new Error('Corrupted PDF: missing %PDF file header');
    }

    await onProgress?.(10, 'parsing_pdf');
    const pages: ProcessedPage[] = [];
    let pdfDoc: any = null;

    try {
      const loadingTask = PDFJS.getDocument({
        data: new Uint8Array(buffer),
        useSystemFonts: true,
      });
      pdfDoc = await loadingTask.promise;
      const numPages: number = pdfDoc.numPages || 0;

      if (numPages === 0) {
        throw new Error('Corrupted or empty PDF: 0 pages extracted');
      }

      for (let pageNo = 1; pageNo <= numPages; pageNo++) {
        try {
          const pageData = await pdfDoc.getPage(pageNo);
          const textContent = await pageData.getTextContent({
            normalizeWhitespace: true,
            disableCombineTextItems: false,
          });
          let lastY: number | null = null;
          let text = '';
          for (const item of textContent.items) {
            const y = item.transform?.[5];
            if (lastY !== null && y !== undefined && Math.abs(lastY - y) > 4) {
              text += '\n';
            } else if (text.length > 0 && !text.endsWith('\n') && !text.endsWith(' ')) {
              text += ' ';
            }
            text += item.str;
            lastY = y ?? lastY;
          }
          const trimmed = text.trim();
          pages.push({
            pageNo,
            method: trimmed.length >= 15 ? 'text' : 'ocr',
            text: trimmed,
            ocrConfidence: trimmed.length >= 15 ? 100 : 0,
          });
          if (pageNo % appConfig.ocrPageBatch === 0 || pageNo === numPages) {
            await onProgress?.(
              Math.min(55, 10 + Math.round((pageNo / numPages) * 45)),
              'parsing_pdf',
            );
          }
        } catch (pageErr: any) {
          pages.push({
            pageNo,
            method: 'failed',
            text: '',
            error: `Page ${pageNo} failed: ${pageErr.message}`,
          });
        }
      }

      const textPages = pages.filter((p) => p.method === 'text').length;
      const ocrPages = pages.filter((p) => p.method === 'ocr').length;
      let sourceType: ProcessedDocumentResult['sourceType'] = 'digital_pdf';
      if (textPages === 0 && ocrPages > 0) sourceType = 'scanned_pdf';
      else if (textPages > 0 && ocrPages > 0) sourceType = 'mixed_pdf';

      const confs = pages
        .map((p) => p.ocrConfidence)
        .filter((c): c is number => typeof c === 'number');
      const avgOcrConfidence =
        confs.length > 0 ? confs.reduce((a, b) => a + b, 0) / confs.length : null;

      await onProgress?.(60, 'pdf_parsed');
      return {
        sourceType,
        pageCount: pages.length,
        pages,
        avgOcrConfidence,
      };
    } catch (err: any) {
      throw new Error(`Corrupted or unreadable PDF: ${err.message}`);
    } finally {
      if (pdfDoc) {
        try {
          await pdfDoc.destroy();
        } catch {}
      }
    }
  }

  async processImage(
    buffer: Buffer,
    onProgress?: (pct: number, stage: string) => Promise<void> | void,
  ): Promise<ProcessedDocumentResult> {
    await onProgress?.(15, 'preprocessing_image');
    let preprocessed: Buffer;
    try {
      const img = await Jimp.read(buffer);
      // Upscale low-resolution scans for better OCR accuracy
      if (img.bitmap.width < 1200) {
        const scale = Math.min(2.5, 1400 / Math.max(1, img.bitmap.width));
        img.scale(scale);
      }
      img.greyscale().normalize().contrast(0.25);
      preprocessed = await img.getBufferAsync(Jimp.MIME_PNG);
    } catch (err: any) {
      throw new Error(`Corrupted or unsupported image: ${err.message}`);
    }

    await onProgress?.(30, 'running_ocr');
    try {
      const worker = await this.getOcrWorker();
      const result = await worker.recognize(preprocessed);
      const text = (result.data.text || '').trim();
      const confidence = Number.isFinite(result.data.confidence)
        ? Math.round(result.data.confidence * 100) / 100
        : 0;

      await onProgress?.(60, 'ocr_complete');
      return {
        sourceType: 'image',
        pageCount: 1,
        avgOcrConfidence: confidence,
        pages: [
          {
            pageNo: 1,
            method: 'ocr',
            text,
            ocrConfidence: confidence,
          },
        ],
      };
    } catch (err: any) {
      throw new Error(`OCR failed: ${err.message}`);
    }
  }

  async processSpreadsheet(
    buffer: Buffer,
    fileKind: 'xlsx' | 'xls' | 'csv',
    onProgress?: (pct: number, stage: string) => Promise<void> | void,
  ): Promise<ProcessedDocumentResult> {
    await onProgress?.(15, 'parsing_spreadsheet');

    if (fileKind === 'xlsx') {
      if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
        throw new Error('Corrupted XLSX: invalid ZIP header');
      }
    }
    if (fileKind === 'xls') {
      if (buffer.length < 8 || buffer[0] !== 0xd0 || buffer[1] !== 0xcf) {
        throw new Error('Corrupted XLS: invalid OLE2 header');
      }
    }

    try {
      const workbook =
        fileKind === 'csv'
          ? XLSX.read(buffer.toString('utf8'), { type: 'string', raw: true })
          : XLSX.read(buffer, { type: 'buffer', raw: false });

      if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
        throw new Error('Spreadsheet contains no sheets');
      }

      const pages: ProcessedPage[] = [];
      for (let i = 0; i < workbook.SheetNames.length; i++) {
        const sheetName = workbook.SheetNames[i];
        const sheet = workbook.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, {
          defval: '',
          raw: false,
        });
        const csvText = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim();
        pages.push({
          pageNo: i + 1,
          sheetName,
          method: 'sheet',
          text: csvText,
          ocrConfidence: 100,
          rows,
        });
      }

      await onProgress?.(60, 'spreadsheet_parsed');
      return {
        sourceType: fileKind === 'csv' ? 'csv' : 'spreadsheet',
        pageCount: pages.length,
        avgOcrConfidence: 100,
        pages,
      };
    } catch (err: any) {
      throw new Error(`Corrupted or unreadable spreadsheet: ${err.message}`);
    }
  }

  /**
   * Splits a multi-page PDF into logical invoice segments so a 1,000-page PDF
   * with hundreds of invoices produces one structured record per invoice.
   */
  segmentPagesIntoInvoices(pages: ProcessedPage[]): PageRange[] {
    if (pages.length === 0) return [];

    // Spreadsheets are handled per sheet
    if (pages[0].method === 'sheet') {
      return pages
        .filter((p) => p.text.trim().length > 0)
        .map((p) => ({
          pageFrom: p.pageNo,
          pageTo: p.pageNo,
          text: p.text,
          sheetName: p.sheetName,
          rows: p.rows,
        }));
    }

    const invoiceHeaderRe = /\b(?:TAX\s+INVOICE|COMMERCIAL\s+INVOICE|INVOICE\s*(?:NO|NUMBER|#|:))/i;
    const segments: PageRange[] = [];
    let currentStart = pages[0].pageNo;
    let currentTexts: string[] = [];

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const text = page.text || '';
      const startsNewInvoice =
        i > 0 && invoiceHeaderRe.test(text.slice(0, 600)) && currentTexts.length > 0;

      if (startsNewInvoice) {
        segments.push({
          pageFrom: currentStart,
          pageTo: pages[i - 1].pageNo,
          text: currentTexts.join('\n\n--- PAGE BREAK ---\n\n'),
        });
        currentStart = page.pageNo;
        currentTexts = [text];
      } else {
        currentTexts.push(text);
      }
    }

    if (currentTexts.length > 0) {
      segments.push({
        pageFrom: currentStart,
        pageTo: pages[pages.length - 1].pageNo,
        text: currentTexts.join('\n\n--- PAGE BREAK ---\n\n'),
      });
    }

    return segments;
  }

  private async getOcrWorker(): Promise<TesseractWorker> {
    if (this.ocrWorker) return this.ocrWorker;
    if (!this.ocrInitPromise) {
      this.ocrInitPromise = createWorker(appConfig.ocrLang);
    }
    this.ocrWorker = await this.ocrInitPromise;
    return this.ocrWorker;
  }

  async shutdown(): Promise<void> {
    if (this.ocrWorker) {
      await this.ocrWorker.terminate();
      this.ocrWorker = null;
      this.ocrInitPromise = null;
    }
  }
}
