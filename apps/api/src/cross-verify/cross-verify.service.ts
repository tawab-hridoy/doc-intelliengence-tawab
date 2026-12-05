import { Injectable } from '@nestjs/common';
import { appConfig } from '../config/env';
import { DatabaseService } from '../db/database.service';

export interface CrossCheckDiff {
  field: string;
  valueA: any;
  valueB: any;
}

@Injectable()
export class CrossVerifyService {
  constructor(private readonly db: DatabaseService) {}

  async runCrossVerification(documentIds?: string[]) {
    let sql = `
      SELECT i.*, d.file_kind, d.original_name
      FROM invoices i
      JOIN documents d ON d.id = i.document_id
    `;
    const params: any[] = [];
    if (documentIds && documentIds.length > 0) {
      sql += ` WHERE i.document_id = ANY($1::uuid[])`;
      params.push(documentIds);
    }
    sql += ' ORDER BY i.created_at DESC LIMIT 500';

    const res = await this.db.query(sql, params);
    const invoices = res.rows;
    const tol = appConfig.amountTolerance;

    // Group by normalized invoice_number
    const byKey = new Map<string, any[]>();
    for (const inv of invoices) {
      const normNo = normalizeInvoiceKey(inv.invoice_number);
      if (!normNo) continue;
      if (!byKey.has(normNo)) byKey.set(normNo, []);
      byKey.get(normNo)!.push(inv);
    }

    const checks: any[] = [];

    for (const [matchKey, group] of byKey.entries()) {
      if (group.length < 2) continue;
      for (let aIdx = 0; aIdx < group.length; aIdx++) {
        for (let bIdx = aIdx + 1; bIdx < group.length; bIdx++) {
          const a = group[aIdx];
          const b = group[bIdx];
          if (a.document_id === b.document_id) continue;

          const [first, second] = a.id < b.id ? [a, b] : [b, a];
          const diffs: CrossCheckDiff[] = [];

          compareString(diffs, 'supplier_name', first.supplier_name, second.supplier_name);
          compareString(diffs, 'customer_name', first.customer_name, second.customer_name);
          compareString(diffs, 'currency', first.currency, second.currency);
          compareDate(diffs, 'invoice_date', first.invoice_date, second.invoice_date);
          compareNumber(diffs, 'subtotal', first.subtotal, second.subtotal, tol);
          compareNumber(diffs, 'tax', first.tax, second.tax, tol);
          compareNumber(diffs, 'total', first.total, second.total, tol);

          const status = diffs.length === 0 ? 'match' : 'mismatch';
          const kind = classifyPairKind(first.file_kind, second.file_kind);
          const matchScore = Number(((7 - diffs.length) / 7).toFixed(2));

          await this.db.query(
            `INSERT INTO cross_checks (invoice_a, invoice_b, document_a, document_b, kind, match_key, match_score, status, differences)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
             ON CONFLICT (invoice_a, invoice_b) DO UPDATE SET
               status = EXCLUDED.status,
               match_score = EXCLUDED.match_score,
               differences = EXCLUDED.differences,
               created_at = now()`,
            [
              first.id,
              second.id,
              first.document_id,
              second.document_id,
              kind,
              matchKey,
              matchScore,
              status,
              JSON.stringify(diffs),
            ],
          );

          checks.push({
            invoice_a: first.id,
            invoice_b: second.id,
            document_a: first.document_id,
            document_b: second.document_id,
            document_a_name: first.original_name,
            document_b_name: second.original_name,
            invoice_number: first.invoice_number,
            kind,
            match_key: matchKey,
            match_score: matchScore,
            status,
            differences: diffs,
          });
        }
      }
    }

    return {
      total_pairs: checks.length,
      matches: checks.filter((c) => c.status === 'match').length,
      mismatches: checks.filter((c) => c.status === 'mismatch').length,
      checks,
    };
  }

  async listCrossChecks() {
    const res = await this.db.query(`
      SELECT cc.*,
             ia.invoice_number,
             da.original_name AS document_a_name,
             db.original_name AS document_b_name
      FROM cross_checks cc
      JOIN invoices ia ON ia.id = cc.invoice_a
      JOIN documents da ON da.id = cc.document_a
      JOIN documents db ON db.id = cc.document_b
      ORDER BY cc.created_at DESC
      LIMIT 200
    `);
    return res.rows;
  }
}

function normalizeInvoiceKey(s: string | null | undefined): string {
  if (!s) return '';
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function classifyPairKind(kindA: string, kindB: string): string {
  const norm = (k: string) =>
    k === 'xlsx' || k === 'xls' || k === 'csv'
      ? 'excel'
      : k === 'png' || k === 'jpeg' || k === 'tiff'
        ? 'image'
        : k;
  return [norm(kindA), norm(kindB)].sort().join('-');
}

function compareString(diffs: CrossCheckDiff[], field: string, a: any, b: any) {
  const sa = (a ?? '').toString().trim().toLowerCase();
  const sb = (b ?? '').toString().trim().toLowerCase();
  if (sa && sb && sa !== sb) {
    diffs.push({ field, valueA: a, valueB: b });
  }
}

function compareDate(diffs: CrossCheckDiff[], field: string, a: any, b: any) {
  const da = a ? new Date(a).toISOString().slice(0, 10) : '';
  const db = b ? new Date(b).toISOString().slice(0, 10) : '';
  if (da && db && da !== db) {
    diffs.push({ field, valueA: da, valueB: db });
  }
}

function compareNumber(diffs: CrossCheckDiff[], field: string, a: any, b: any, tol: number) {
  if (a === null || a === undefined || b === null || b === undefined) return;
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb) && Math.abs(na - nb) > tol) {
    diffs.push({ field, valueA: na, valueB: nb });
  }
}
