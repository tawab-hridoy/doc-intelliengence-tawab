'use client';

import { useState } from 'react';
import Link from 'next/link';

export default function SearchPage() {
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<'hybrid' | 'keyword' | 'semantic'>('hybrid');
  const [supplier, setSupplier] = useState('');
  const [minTotal, setMinTotal] = useState('');
  const [maxTotal, setMaxTotal] = useState('');
  const [results, setResults] = useState<any[]>([]);
  const [searched, setSearched] = useState(false);

  async function runSearch(e: React.FormEvent) {
    e.preventDefault();
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    params.set('mode', mode);
    if (supplier) params.set('supplier', supplier);
    if (minTotal) params.set('min_total', minTotal);
    if (maxTotal) params.set('max_total', maxTotal);

    const res = await fetch(`/api/backend/search?${params.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setResults(data.results || []);
      setSearched(true);
    }
  }

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="glass-card p-5">
        <h1 className="text-xl font-bold text-[#0b2545]">Hybrid Document &amp; Invoice Search</h1>
        <p className="mt-1 text-sm text-slate-500">
          Search across extracted fields and full document text using PostgreSQL full-text and pgvector semantic retrieval.
        </p>
      </div>

      <form onSubmit={runSearch} className="glass-card p-5 space-y-3">
        <div className="flex flex-wrap gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by invoice #, supplier, line item, or meaning..."
            className="flex-1 min-w-[240px] rounded-xl border border-slate-200 bg-white/85 px-3.5 py-2 text-sm focus:border-[#ff3c00] focus:outline-none focus:ring-2 focus:ring-[#ff3c00]/20"
          />
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as any)}
            className="rounded-xl border border-slate-200 bg-white/85 px-3 py-2 text-sm"
          >
            <option value="hybrid">Hybrid (Keyword + Semantic)</option>
            <option value="keyword">Keyword Only</option>
            <option value="semantic">Semantic Vector Only</option>
          </select>
          <button type="submit" className="btn-primary">
            Search
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input
            value={supplier}
            onChange={(e) => setSupplier(e.target.value)}
            placeholder="Filter by supplier"
            className="rounded-xl border border-slate-200 bg-white/80 px-3 py-1.5 text-xs"
          />
          <input
            type="number"
            step="0.01"
            value={minTotal}
            onChange={(e) => setMinTotal(e.target.value)}
            placeholder="Min total amount"
            className="rounded-xl border border-slate-200 bg-white/80 px-3 py-1.5 text-xs"
          />
          <input
            type="number"
            step="0.01"
            value={maxTotal}
            onChange={(e) => setMaxTotal(e.target.value)}
            placeholder="Max total amount"
            className="rounded-xl border border-slate-200 bg-white/80 px-3 py-1.5 text-xs"
          />
        </div>
      </form>

      {searched && (
        <div className="space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Found {results.length} result(s)
          </p>
          {results.map((r) => (
            <div key={r.id} className="glass-card-hover p-4">
              <div className="flex items-center justify-between">
                <Link
                  href={`/documents/${r.document_id}`}
                  className="font-bold text-[#10102e] hover:text-[#ff3c00] hover:underline"
                >
                  {r.invoice_number || '(No #)'} — {r.supplier_name || 'Unknown Supplier'}
                </Link>
                <span className="rounded-full bg-[#ff3c00]/10 px-2.5 py-0.5 text-xs font-bold text-[#ff3c00]">
                  {r.currency || ''} {r.total ?? '—'}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                File: {r.original_name} ({r.file_kind}) · Date:{' '}
                {r.invoice_date ? String(r.invoice_date).slice(0, 10) : '—'}
                {r.relevance_score !== undefined ? ` · Relevance: ${r.relevance_score}` : ''}
              </p>
              {r.snippet && <p className="mt-2 text-xs text-slate-700">{r.snippet}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
