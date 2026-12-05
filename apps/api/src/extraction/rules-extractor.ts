import { appConfig } from '../config/env';
import { ExtractedInvoice, ExtractedLineItem } from './types';

const CURRENCY_SYMBOLS: Record<string, string> = {
  '$': 'USD',
  'US$': 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  '৳': 'BDT',
  'C$': 'CAD',
  'A$': 'AUD',
};

const VALID_CURRENCIES = new Set([
  'USD', 'EUR', 'GBP', 'CAD', 'AUD', 'JPY', 'INR', 'BDT', 'CHF', 'CNY', 'SGD', 'AED', 'SAR', 'NZD', 'SEK', 'NOK', 'DKK', 'MXN', 'BRL', 'ZAR',
]);

export function parseNumber(raw: any): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : null;
  const s = String(raw)
    .replace(/[,$\s€£¥₹৳]/g, '')
    .replace(/^\((.+)\)$/, '-$1')
    .trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? round2(n) : null;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function normalizeCurrency(raw: any): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (CURRENCY_SYMBOLS[s]) return CURRENCY_SYMBOLS[s];
  const upper = s.toUpperCase().replace(/[^A-Z]/g, '');
  if (VALID_CURRENCIES.has(upper)) return upper;
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (s.includes(sym)) return code;
  }
  return null;
}

export function normalizeDate(raw: any, order = appConfig.dateOrder): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (m) {
    return validateYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  }

  // DD/MM/YYYY or MM/DD/YYYY
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let a = Number(m[1]);
    let b = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += 2000;
    let month: number;
    let day: number;
    if (a > 12) {
      day = a;
      month = b;
    } else if (b > 12) {
      month = a;
      day = b;
    } else if (order === 'MDY') {
      month = a;
      day = b;
    } else {
      day = a;
      month = b;
    }
    return validateYmd(year, month, day);
  }

  // Month name formats: "Jan 15, 2025" or "15 Jan 2025"
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const d = new Date(parsed);
    return validateYmd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }

  return null;
}

function validateYmd(y: number, m: number, d: number): string | null {
  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function cleanFieldText(s: string | undefined | null): string | null {
  if (!s) return null;
  const v = s.replace(/\s+/g, ' ').trim();
  return v.length > 0 ? v : null;
}

/**
 * Deterministic rule-based extractor for invoice text.
 * Never invents missing fields; returns null when not found.
 */
export function extractInvoiceFromTextRules(text: string): ExtractedInvoice {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const conf: Record<string, number> = {};
  const sources: Record<string, 'rules'> = {};

  // Invoice Number
  let invoiceNumber: string | null = null;
  const invPatterns = [
    /(?:invoice\s*(?:number|no\.?|#)|inv\s*(?:no\.?|#))\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-/]{2,30})/i,
    /\b(INV[-/]\d{4}[-/]\d{2,6}|INV[-/]?\d{4,10})\b/i,
  ];
  for (const re of invPatterns) {
    const m = text.match(re);
    if (m?.[1]) {
      invoiceNumber = cleanFieldText(m[1]);
      conf.invoice_number = 0.9;
      sources.invoice_number = 'rules';
      break;
    }
  }

  // Invoice Date
  let invoiceDate: string | null = null;
  const datePatterns = [
    /(?:invoice\s*date|date\s*of\s*issue|issue\s*date|dated?)\s*[:\-]?\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i,
  ];
  for (const re of datePatterns) {
    const m = text.match(re);
    if (m?.[1]) {
      invoiceDate = normalizeDate(m[1]);
      if (invoiceDate) {
        conf.invoice_date = 0.88;
        sources.invoice_date = 'rules';
        break;
      }
    }
  }

  // Supplier Name
  let supplierName: string | null = null;
  const supMatch = text.match(
    /(?:supplier|vendor|from|billed\s*by|seller)\s*[:\-]\s*([^\n]{2,100})/i,
  );
  if (supMatch?.[1]) {
    supplierName = cleanFieldText(supMatch[1]);
    conf.supplier_name = 0.88;
    sources.supplier_name = 'rules';
  } else if (lines.length > 0 && !/^(?:tax\s+)?invoice\b/i.test(lines[0])) {
    // Often the top line of an invoice is the supplier company name
    supplierName = cleanFieldText(lines[0]);
    conf.supplier_name = 0.65;
    sources.supplier_name = 'rules';
  }

  // Customer Name
  let customerName: string | null = null;
  const custMatch = text.match(
    /(?:bill\s*to|billed\s*to|customer|client|sold\s*to|buyer)\s*[:\-]\s*([^\n]{2,100})/i,
  );
  if (custMatch?.[1]) {
    customerName = cleanFieldText(custMatch[1]);
    conf.customer_name = 0.88;
    sources.customer_name = 'rules';
  }

  // Currency
  let currency: string | null = null;
  const currExplicit = text.match(/\bcurrency\s*[:\-]?\s*([A-Z]{3})\b/i);
  if (currExplicit?.[1]) {
    currency = normalizeCurrency(currExplicit[1]);
  }
  if (!currency) {
    const codeMatch = text.match(/\b(USD|EUR|GBP|CAD|AUD|JPY|INR|BDT|CHF|SGD|AED)\b/);
    if (codeMatch?.[1]) currency = codeMatch[1];
  }
  if (!currency) {
    const symMatch = text.match(/([€£¥₹৳\$])\s*\d[\d,]*(?:\.\d{2})?/);
    if (symMatch?.[1]) currency = normalizeCurrency(symMatch[1]);
  }
  if (currency) {
    conf.currency = 0.85;
    sources.currency = 'rules';
  }

  // Amounts: Subtotal, Tax, Total
  const subtotal = extractLabeledAmount(text, [
    /\bsub\s*-?\s*total\s*[:\-]?\s*(?:[A-Z]{3}|[€£¥₹৳\$])?\s*([\-\(\)\d,]+\.\d{2}|\d[\d,]*)/i,
  ]);
  if (subtotal !== null) {
    conf.subtotal = 0.9;
    sources.subtotal = 'rules';
  }

  const tax = extractLabeledAmount(text, [
    /\b(?:sales\s*tax|vat|gst|tax)(?:\s*\(\s*\d+(?:\.\d+)?%\s*\))?\s*[:\-]?\s*(?:[A-Z]{3}|[€£¥₹৳\$])?\s*([\-\(\)\d,]+\.\d{2}|\d[\d,]*)/i,
  ]);
  if (tax !== null) {
    conf.tax = 0.88;
    sources.tax = 'rules';
  }

  const total = extractLabeledAmount(text, [
    /\b(?:grand\s*total|total\s*amount|amount\s*due|balance\s*due|invoice\s*total|total)\s*[:\-]?\s*(?:[A-Z]{3}|[€£¥₹৳\$])?\s*([\-\(\)\d,]+\.\d{2}|\d[\d,]*)/i,
  ]);
  if (total !== null) {
    conf.total = 0.9;
    sources.total = 'rules';
  }

  // Line items: detect structured rows like "Description | Qty | Unit Price | Amount"
  const lineItems = extractLineItemsFromText(lines);
  if (lineItems.length > 0) {
    conf.line_items = 0.8;
    sources.line_items = 'rules';
  }

  return {
    invoice_number: invoiceNumber,
    invoice_date: invoiceDate,
    supplier_name: supplierName,
    customer_name: customerName,
    subtotal,
    tax,
    total,
    currency,
    line_items: lineItems,
    field_confidence: conf,
    field_sources: sources,
    extraction_method: 'rules',
  };
}

function extractLabeledAmount(text: string, patterns: RegExp[]): number | null {
  for (const re of patterns) {
    const matches = [...text.matchAll(new RegExp(re.source, re.flags + (re.flags.includes('g') ? '' : 'g')))];
    if (matches.length > 0) {
      // Prefer the last match (totals usually appear at the bottom of the invoice)
      const val = parseNumber(matches[matches.length - 1][1]);
      if (val !== null) return val;
    }
  }
  return null;
}

function extractLineItemsFromText(lines: string[]): ExtractedLineItem[] {
  const items: ExtractedLineItem[] = [];
  const skipRe = /^(?:sub\s*-?\s*total|tax|vat|gst|grand\s*total|total|amount\s*due|balance|invoice|date|supplier|customer|bill\s*to|description\s+qty)/i;

  for (const line of lines) {
    if (skipRe.test(line)) continue;

    // Pattern 1: Pipe-delimited "Widget Pro | 2 | 50.00 | 100.00"
    if (line.includes('|')) {
      const parts = line.split('|').map((p) => p.trim());
      if (parts.length >= 4) {
        const qty = parseNumber(parts[1]);
        const unitPrice = parseNumber(parts[2]);
        const amount = parseNumber(parts[3]);
        if (parts[0] && qty !== null && unitPrice !== null && amount !== null) {
          items.push({ description: parts[0], quantity: qty, unit_price: unitPrice, amount });
          continue;
        }
      }
    }

    // Pattern 2: "Description   2   $50.00   $100.00" or "Description   2 x 50.00 = 100.00"
    const m = line.match(
      /^(.{3,90}?)\s+(\d+(?:\.\d+)?)\s*(?:x|@|\s)\s*(?:[A-Z]{3}|[€£¥₹৳\$])?\s*([\d,]+\.\d{2})\s*(?:=|\s)\s*(?:[A-Z]{3}|[€£¥₹৳\$])?\s*([\d,]+\.\d{2})$/i,
    );
    if (m) {
      items.push({
        description: cleanFieldText(m[1]),
        quantity: parseNumber(m[2]),
        unit_price: parseNumber(m[3]),
        amount: parseNumber(m[4]),
      });
    }
  }
  return items;
}

/**
 * Extracts one or more structured invoices from parsed spreadsheet rows (XLSX, XLS, CSV).
 * Supports both summary sheets (1 row = 1 invoice) and line-item sheets (grouped by invoice_number).
 */
export function extractInvoicesFromSpreadsheetRows(
  rows: Record<string, any>[],
  sheetName?: string,
  pageNo?: number,
): ExtractedInvoice[] {
  if (!rows || rows.length === 0) return [];

  const getCol = (row: Record<string, any>, aliases: string[]): any => {
    const keys = Object.keys(row);
    for (const alias of aliases) {
      const found = keys.find(
        (k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === alias,
      );
      if (found && row[found] !== '' && row[found] !== undefined && row[found] !== null) {
        return row[found];
      }
    }
    return null;
  };

  const groups = new Map<string, { rows: Record<string, any>[]; indices: number[] }>();

  rows.forEach((row, idx) => {
    const invNo = cleanFieldText(
      String(
        getCol(row, ['invoicenumber', 'invoiceno', 'invno', 'invnumber', 'invoiceid', 'invoice']) ??
          '',
      ),
    );
    const key = invNo ? `inv:${invNo.toUpperCase()}` : `row:${idx}`;
    if (!groups.has(key)) groups.set(key, { rows: [], indices: [] });
    groups.get(key)!.rows.push(row);
    groups.get(key)!.indices.push(idx + 2); // 1-based header + data row
  });

  const results: ExtractedInvoice[] = [];

  for (const [, group] of groups.entries()) {
    const first = group.rows[0];
    const invoiceNumber = cleanFieldText(
      String(
        getCol(first, ['invoicenumber', 'invoiceno', 'invno', 'invnumber', 'invoiceid', 'invoice']) ??
          '',
      ),
    );
    const invoiceDate = normalizeDate(
      getCol(first, ['invoicedate', 'date', 'issuedate', 'billingdate']),
    );
    const supplierName = cleanFieldText(
      String(getCol(first, ['suppliername', 'supplier', 'vendor', 'vendorname', 'seller']) ?? ''),
    );
    const customerName = cleanFieldText(
      String(getCol(first, ['customername', 'customer', 'client', 'buyer', 'billto']) ?? ''),
    );
    const currency = normalizeCurrency(getCol(first, ['currency', 'curr', 'ccy']));

    let subtotal = parseNumber(getCol(first, ['subtotal', 'netamount', 'net']));
    let tax = parseNumber(getCol(first, ['tax', 'vat', 'gst', 'taxamount']));
    let total = parseNumber(
      getCol(first, ['total', 'totalamount', 'grandtotal', 'amountdue', 'invoicetotal']),
    );

    const lineItems: ExtractedLineItem[] = [];
    for (const r of group.rows) {
      const desc = cleanFieldText(
        String(getCol(r, ['description', 'item', 'itemdescription', 'product', 'service']) ?? ''),
      );
      const qty = parseNumber(getCol(r, ['quantity', 'qty', 'units']));
      const unitPrice = parseNumber(getCol(r, ['unitprice', 'price', 'rate']));
      const amount = parseNumber(getCol(r, ['amount', 'lineamount', 'linetotal']));
      if (desc || qty !== null || unitPrice !== null || amount !== null) {
        lineItems.push({
          description: desc,
          quantity: qty,
          unit_price: unitPrice,
          amount,
        });
      }
    }

    // Skip completely empty rows
    if (!invoiceNumber && !supplierName && total === null && lineItems.length === 0) {
      continue;
    }

    const conf: Record<string, number> = {};
    const sources: Record<string, 'sheet'> = {};
    const mark = (k: string, v: any) => {
      if (v !== null && v !== undefined) {
        conf[k] = 0.98;
        sources[k] = 'sheet';
      }
    };
    mark('invoice_number', invoiceNumber);
    mark('invoice_date', invoiceDate);
    mark('supplier_name', supplierName);
    mark('customer_name', customerName);
    mark('subtotal', subtotal);
    mark('tax', tax);
    mark('total', total);
    mark('currency', currency);
    if (lineItems.length > 0) mark('line_items', lineItems);

    results.push({
      invoice_number: invoiceNumber,
      invoice_date: invoiceDate,
      supplier_name: supplierName,
      customer_name: customerName,
      subtotal,
      tax,
      total,
      currency,
      line_items: lineItems,
      field_confidence: conf,
      field_sources: sources,
      extraction_method: 'sheet',
      page_from: pageNo,
      page_to: pageNo,
      sheet_name: sheetName,
      source_rows: `${group.indices[0]}-${group.indices[group.indices.length - 1]}`,
    });
  }

  return results;
}
