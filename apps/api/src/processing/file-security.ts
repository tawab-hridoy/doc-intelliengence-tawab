import * as crypto from 'node:crypto';
import * as path from 'node:path';

export type FileKind = 'pdf' | 'png' | 'jpeg' | 'tiff' | 'xlsx' | 'xls' | 'csv';

export interface DetectedFile {
  kind: FileKind;
  mimeType: string;
  sha256: string;
}

const MIME_BY_KIND: Record<FileKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  tiff: 'image/tiff',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
};

const EXT_TO_KIND: Record<string, FileKind> = {
  '.pdf': 'pdf',
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.tif': 'tiff',
  '.tiff': 'tiff',
  '.xlsx': 'xlsx',
  '.xls': 'xls',
  '.csv': 'csv',
};

export function sanitizeFilename(name: string): string {
  const base = path.basename(name || 'document');
  const cleaned = base.replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  return cleaned.slice(0, 180) || 'document';
}

export function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function detectFileKind(buffer: Buffer, originalName: string): DetectedFile {
  const sha256 = sha256Buffer(buffer);
  const ext = path.extname(originalName || '').toLowerCase();

  if (buffer.length === 0) {
    throw new Error('Uploaded file is empty');
  }

  // Magic-byte detection
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return { kind: 'pdf', mimeType: MIME_BY_KIND.pdf, sha256 };
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { kind: 'png', mimeType: MIME_BY_KIND.png, sha256 };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { kind: 'jpeg', mimeType: MIME_BY_KIND.jpeg, sha256 };
  }
  if (
    buffer.length >= 4 &&
    ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00) ||
      (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a))
  ) {
    return { kind: 'tiff', mimeType: MIME_BY_KIND.tiff, sha256 };
  }
  // ZIP header (XLSX)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04 &&
    ext === '.xlsx'
  ) {
    return { kind: 'xlsx', mimeType: MIME_BY_KIND.xlsx, sha256 };
  }
  // OLE2 Compound Document (XLS)
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    return { kind: 'xls', mimeType: MIME_BY_KIND.xls, sha256 };
  }

  // CSV check (must have .csv extension and look like text, not binary)
  if (ext === '.csv') {
    const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
    let nullBytes = 0;
    for (let i = 0; i < sample.length; i++) {
      if (sample[i] === 0) nullBytes++;
    }
    if (nullBytes === 0) {
      return { kind: 'csv', mimeType: MIME_BY_KIND.csv, sha256 };
    }
  }

  // Allow corrupted files with a supported extension to be ingested so the
  // pipeline can record a structured FAILED status rather than silently dropping them.
  const extKind = EXT_TO_KIND[ext];
  if (extKind) {
    return { kind: extKind, mimeType: MIME_BY_KIND[extKind], sha256 };
  }

  throw new Error(
    `Unsupported file type (${ext || 'unknown'}). Allowed: PDF, JPG, PNG, TIFF, XLSX, XLS, CSV.`,
  );
}
