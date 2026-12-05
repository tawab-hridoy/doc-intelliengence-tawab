import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { EmbeddingsService, cosineSimilarity } from './embeddings.service';

export interface SearchQuery {
  q?: string;
  mode?: 'keyword' | 'semantic' | 'hybrid';
  supplier?: string;
  status?: string;
  fileKind?: string;
  dateFrom?: string;
  dateTo?: string;
  minTotal?: number;
  maxTotal?: number;
  limit?: number;
}

@Injectable()
export class SearchService {
  constructor(
    private readonly db: DatabaseService,
    private readonly embeddings: EmbeddingsService,
  ) {}

  async indexDocumentChunks(
    documentId: string,
    chunks: Array<{ invoiceId?: string | null; pageNo?: number | null; kind: 'page' | 'invoice_summary'; content: string }>,
  ): Promise<void> {
    await this.db.query('DELETE FROM text_chunks WHERE document_id = $1', [documentId]);

    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (!c.content.trim()) continue;
      const vec = await this.embeddings.embed(c.content);
      const pgVecStr = `[${vec.join(',')}]`;

      if (this.db.isPgVectorEnabled) {
        await this.db.query(
          `INSERT INTO text_chunks (document_id, invoice_id, page_no, chunk_index, kind, content, embedding_arr, embedding)
           VALUES ($1, $2, $3, $4, $5, $6, $7::real[], $8::vector)`,
          [documentId, c.invoiceId ?? null, c.pageNo ?? null, i, c.kind, c.content, vec, pgVecStr],
        );
      } else {
        await this.db.query(
          `INSERT INTO text_chunks (document_id, invoice_id, page_no, chunk_index, kind, content, embedding_arr)
           VALUES ($1, $2, $3, $4, $5, $6, $7::real[])`,
          [documentId, c.invoiceId ?? null, c.pageNo ?? null, i, c.kind, c.content, vec],
        );
      }
    }
  }

  async search(params: SearchQuery) {
    const mode = params.mode || 'hybrid';
    const limit = Math.min(Math.max(params.limit || 25, 1), 100);
    const q = (params.q || '').trim();

    // Base structured filters on invoices + documents
    const where: string[] = [];
    const values: any[] = [];
    const push = (val: any) => {
      values.push(val);
      return `$${values.length}`;
    };

    if (params.supplier) {
      where.push(`lower(coalesce(i.supplier_name, '')) LIKE lower(${push(`%${params.supplier}%`)})`);
    }
    if (params.status) {
      where.push(`(d.status = ${push(params.status)} OR i.review_status = ${push(params.status)})`);
    }
    if (params.fileKind) {
      where.push(`d.file_kind = ${push(params.fileKind)}`);
    }
    if (params.dateFrom) {
      where.push(`i.invoice_date >= ${push(params.dateFrom)}::date`);
    }
    if (params.dateTo) {
      where.push(`i.invoice_date <= ${push(params.dateTo)}::date`);
    }
    if (params.minTotal !== undefined && Number.isFinite(params.minTotal)) {
      where.push(`i.total >= ${push(params.minTotal)}`);
    }
    if (params.maxTotal !== undefined && Number.isFinite(params.maxTotal)) {
      where.push(`i.total <= ${push(params.maxTotal)}`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    if (!q) {
      const res = await this.db.query(
        `SELECT i.*, d.original_name, d.file_kind, d.status AS document_status
         FROM invoices i
         JOIN documents d ON d.id = i.document_id
         ${whereSql}
         ORDER BY i.created_at DESC
         LIMIT ${push(limit)}`,
        values,
      );
      return { mode, query: q, count: res.rows.length, results: res.rows };
    }

    const scoreMap = new Map<string, { score: number; snippet: string; row: any }>();

    // Keyword search
    if (mode === 'keyword' || mode === 'hybrid') {
      const kwValues = [...values];
      const pQ = `$${kwValues.length + 1}`;
      const pLike = `$${kwValues.length + 2}`;
      const pLim = `$${kwValues.length + 3}`;
      kwValues.push(q, `%${q}%`, limit);

      const kwWhere = where.length > 0 ? `${whereSql} AND` : 'WHERE';
      const kwRes = await this.db.query(
        `SELECT DISTINCT ON (i.id)
           i.*, d.original_name, d.file_kind, d.status AS document_status,
           coalesce(ts_rank(tc.tsv, plainto_tsquery('english', ${pQ})), 0) +
           coalesce(ts_rank(i.search_tsv, plainto_tsquery('simple', ${pQ})), 0) +
           CASE WHEN i.invoice_number ILIKE ${pLike} OR i.supplier_name ILIKE ${pLike} OR i.customer_name ILIKE ${pLike} THEN 0.5 ELSE 0 END AS kw_score,
           left(coalesce(tc.content, ''), 260) AS snippet
         FROM invoices i
         JOIN documents d ON d.id = i.document_id
         LEFT JOIN text_chunks tc ON tc.document_id = d.id AND (tc.invoice_id IS NULL OR tc.invoice_id = i.id)
         ${kwWhere} (
           tc.tsv @@ plainto_tsquery('english', ${pQ})
           OR i.search_tsv @@ plainto_tsquery('simple', ${pQ})
           OR i.invoice_number ILIKE ${pLike}
           OR i.supplier_name ILIKE ${pLike}
           OR i.customer_name ILIKE ${pLike}
           OR d.original_name ILIKE ${pLike}
         )
         ORDER BY i.id, kw_score DESC
         LIMIT ${pLim}`,
        kwValues,
      );

      for (const r of kwRes.rows) {
        scoreMap.set(r.id, {
          score: Number(r.kw_score || 0.5),
          snippet: r.snippet || '',
          row: r,
        });
      }
    }

    // Semantic search
    if (mode === 'semantic' || mode === 'hybrid') {
      const queryVec = await this.embeddings.embed(q);

      if (this.db.isPgVectorEnabled) {
        const semValues = [...values];
        const pVec = `$${semValues.length + 1}`;
        const pLim = `$${semValues.length + 2}`;
        semValues.push(`[${queryVec.join(',')}]`, limit);
        const semWhere = where.length > 0 ? `${whereSql} AND tc.embedding IS NOT NULL` : 'WHERE tc.embedding IS NOT NULL';

        const semRes = await this.db.query(
          `SELECT
             i.*, d.original_name, d.file_kind, d.status AS document_status,
             1 - (tc.embedding <=> ${pVec}::vector) AS sem_score,
             left(tc.content, 260) AS snippet
           FROM text_chunks tc
           JOIN documents d ON d.id = tc.document_id
           JOIN invoices i ON i.document_id = d.id AND (tc.invoice_id IS NULL OR tc.invoice_id = i.id)
           ${semWhere}
           ORDER BY tc.embedding <=> ${pVec}::vector ASC
           LIMIT ${pLim}`,
          semValues,
        );

        for (const r of semRes.rows) {
          const semScore = Number(r.sem_score || 0);
          const existing = scoreMap.get(r.id);
          if (existing) {
            existing.score += semScore;
          } else {
            scoreMap.set(r.id, { score: semScore, snippet: r.snippet || '', row: r });
          }
        }
      } else {
        const semWhere = where.length > 0 ? `${whereSql} AND tc.embedding_arr IS NOT NULL` : 'WHERE tc.embedding_arr IS NOT NULL';
        const rows = await this.db.query(
          `SELECT i.*, d.original_name, d.file_kind, d.status AS document_status,
                  tc.embedding_arr, left(tc.content, 260) AS snippet
           FROM text_chunks tc
           JOIN documents d ON d.id = tc.document_id
           JOIN invoices i ON i.document_id = d.id AND (tc.invoice_id IS NULL OR tc.invoice_id = i.id)
           ${semWhere}
           LIMIT 500`,
          values,
        );
        for (const r of rows.rows) {
          if (!Array.isArray(r.embedding_arr)) continue;
          const semScore = cosineSimilarity(queryVec, r.embedding_arr);
          delete r.embedding_arr;
          const existing = scoreMap.get(r.id);
          if (existing) existing.score += semScore;
          else scoreMap.set(r.id, { score: semScore, snippet: r.snippet || '', row: r });
        }
      }
    }

    const ranked = [...scoreMap.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => ({
        ...entry.row,
        relevance_score: Number(entry.score.toFixed(4)),
        snippet: entry.snippet,
      }));

    return { mode, query: q, count: ranked.length, results: ranked };
  }
}
