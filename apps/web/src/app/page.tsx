'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';

interface DocRow {
  id: string;
  original_name: string;
  file_kind: string;
  source_type: string | null;
  status: string;
  progress: number;
  page_count: number | null;
  invoice_count: number;
  open_issues: number;
  processing_ms: number | null;
  error: string | null;
  created_at: string;
}

const STATUS_BADGE: Record<string, string> = {
  COMPLETED: 'bg-[#10102e]/10 text-[#10102e] border border-[#10102e]/20',
  NEEDS_REVIEW: 'bg-amber-100/90 text-amber-800 border border-amber-200',
  PROCESSING: 'bg-[#ff3c00]/10 text-[#ff3c00] border border-[#ff3c00]/25',
  QUEUED: 'bg-slate-100 text-slate-700 border border-slate-200',
  FAILED: 'bg-rose-100/90 text-rose-800 border border-rose-200',
};

export default function HomePage() {
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [metrics, setMetrics] = useState<any>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [uploadError, setUploadError] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [showNotes, setShowNotes] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const [docsRes, metricsRes] = await Promise.all([
        fetch(`/api/backend/documents${qs}`),
        fetch('/api/backend/metrics'),
      ]);
      if (docsRes.ok) {
        const d = await docsRes.json();
        setDocs(d.documents || []);
      }
      if (metricsRes.ok) {
        setMetrics(await metricsRes.json());
      }
    } catch {}
  }, [statusFilter]);

  useEffect(() => {
    loadData();
    const timer = setInterval(loadData, 2500);
    return () => clearInterval(timer);
  }, [loadData]);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setUploadMsg('');
    setUploadError(false);
    try {
      const form = new FormData();
      Array.from(fileList).forEach((f) => form.append('files', f));
      const res = await fetch('/api/backend/documents', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Upload failed');
      setUploadMsg(`Queued ${data.uploaded} file(s) for background extraction & validation.`);
      await loadData();
    } catch (err: any) {
      setUploadError(true);
      setUploadMsg(`Error: ${err.message}`);
    } finally {
      setUploading(false);
    }
  }

  async function reprocess(id: string) {
    await fetch(`/api/backend/documents/${id}/reprocess`, { method: 'POST' });
    await loadData();
  }

  const totalDocs = metrics?.totals?.total_documents ?? docs.length;
  const totalPages = metrics?.totals?.total_pages ?? 0;
  const avgMs = metrics?.totals?.avg_ms ?? 0;
  const reviewCount =
    metrics?.invoices_by_review_status?.find((r: any) => r.review_status === 'NEEDS_REVIEW')?.count ?? 0;

  return (
    <div className="space-y-6 animate-fade-up">
      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="glass-card-hover p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Total Documents
            </p>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#10102e]/10 text-[#10102e]">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
              </svg>
            </span>
          </div>
          <p className="mt-2 text-3xl font-bold text-[#10102e]">{totalDocs}</p>
          <p className="mt-1 text-xs text-slate-500">Ingested across all formats</p>
        </div>

        <div className="glass-card-hover p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Pages Processed
            </p>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-100 text-indigo-800">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25H12" />
              </svg>
            </span>
          </div>
          <p className="mt-2 text-3xl font-bold text-[#10102e]">{totalPages}</p>
          <p className="mt-1 text-xs text-slate-500">Digital, OCR &amp; sheets</p>
        </div>

        <div className="glass-card-hover p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Needs Review
            </p>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#ff3c00]/15 text-[#ff3c00]">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
              </svg>
            </span>
          </div>
          <p className="mt-2 text-3xl font-bold text-[#ff3c00]">{reviewCount}</p>
          <p className="mt-1 text-xs text-slate-500">Flagged by validation rules</p>
        </div>

        <div className="glass-card-hover p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Avg Processing
            </p>
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-slate-100 text-[#10102e]">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
              </svg>
            </span>
          </div>
          <p className="mt-2 text-3xl font-bold text-[#10102e]">
            {avgMs} <span className="text-base font-medium text-slate-500">ms</span>
          </p>
          <p className="mt-1 text-xs text-slate-500">End-to-end per document</p>
        </div>
      </div>

      {/* Upload Zone + Pipeline Notes */}
      <div className="grid gap-5 lg:grid-cols-3">
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleFiles(e.dataTransfer.files);
          }}
          className={`glass-card lg:col-span-2 flex flex-col items-center justify-center border-2 border-dashed p-8 text-center transition-all duration-300 ${
            dragActive
              ? 'scale-[1.01] border-[#ff3c00] bg-[#ff3c00]/5 shadow-xl shadow-[#ff3c00]/10'
              : 'border-slate-300 hover:border-[#ff3c00]/60'
          }`}
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-[#ff3c00]/15 to-[#10102e]/10 text-[#ff3c00] shadow-inner">
            <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z" />
            </svg>
          </div>
          <h1 className="mt-3 text-lg font-bold text-[#10102e]">Upload Financial Documents</h1>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            Drag and drop invoices, receipts, multi-page PDFs, or Excel ledgers — processed
            asynchronously with validation and vector indexing.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <label className="btn-primary cursor-pointer">
              <span>{uploading ? 'Uploading...' : 'Select Files'}</span>
              <input
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.xlsx,.xls,.csv"
                className="hidden"
                disabled={uploading}
                onChange={(e) => handleFiles(e.target.files)}
              />
            </label>
            <button
              type="button"
              onClick={() => setShowNotes((v) => !v)}
              className="btn-secondary"
            >
              {showNotes ? 'Hide Notes' : 'Pipeline Notes'}
            </button>
          </div>
          {uploadMsg && (
            <div
              className={`mt-4 rounded-xl px-4 py-2 text-xs font-semibold ${
                uploadError
                  ? 'border border-rose-200 bg-rose-50 text-rose-700'
                  : 'border border-[#ff3c00]/25 bg-[#ff3c00]/10 text-[#10102e]'
              }`}
            >
              {uploadMsg}
            </div>
          )}
        </section>

        <aside className="glass-card flex flex-col justify-between p-5">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#10102e]">Pipeline Architecture</h2>
              <span className="rounded-full bg-[#10102e] px-2.5 py-0.5 text-[10px] font-bold uppercase text-white">
                4 Stages
              </span>
            </div>
            <ol className="mt-3 space-y-2.5 text-xs text-slate-600">
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#10102e] text-[10px] font-bold text-white">1</span>
                <span><strong className="text-[#10102e]">Security &amp; Ingest:</strong> Magic-byte check, SHA-256 deduplication, async queue.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#1a1a2e] text-[10px] font-bold text-white">2</span>
                <span><strong className="text-[#10102e]">Parse &amp; OCR:</strong> Page-by-page PDF text, image preprocessing + OCR, multi-sheet Excel.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#e84d1c] text-[10px] font-bold text-white">3</span>
                <span><strong className="text-[#10102e]">Structured AI + Rules:</strong> Strict JSON extraction; missing fields remain <code className="rounded bg-slate-100 px-1">null</code>.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#ff3c00] text-[10px] font-bold text-white">4</span>
                <span><strong className="text-[#10102e]">Validate &amp; Index:</strong> Math/duplicate rules + pgvector semantic search indexing.</span>
              </li>
            </ol>
          </div>
          {showNotes && (
            <div className="mt-4 rounded-xl border border-[#ff3c00]/25 bg-[#ff3c00]/5 p-3 text-[11px] text-[#232323]">
              <strong className="text-[#ff3c00]">Demo tip:</strong> Try uploading <code className="font-mono">datasets/generated/invoice_1.pdf</code>, <code className="font-mono">invoice_13.pdf</code> (math error), <code className="font-mono">batch_10_invoices.pdf</code>, and <code className="font-mono">corrupt_1.pdf</code> together.
            </div>
          )}
        </aside>
      </div>

      {/* Recent Documents Table */}
      <section className="glass-card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/70 px-5 py-4">
          <div>
            <h2 className="font-bold text-[#10102e]">Recent Documents</h2>
            <p className="text-xs text-slate-500">Live status updates automatically every 2.5 seconds</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white/85 px-3 py-1.5 text-sm text-[#232323] focus:border-[#ff3c00] focus:outline-none"
            >
              <option value="">All Statuses</option>
              <option value="QUEUED">Queued</option>
              <option value="PROCESSING">Processing</option>
              <option value="COMPLETED">Completed</option>
              <option value="NEEDS_REVIEW">Needs Review</option>
              <option value="FAILED">Failed</option>
            </select>
            <button onClick={loadData} className="btn-secondary">
              Refresh
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50/90 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">File</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Progress</th>
                <th className="px-4 py-3">Invoices</th>
                <th className="px-4 py-3">Issues</th>
                <th className="px-4 py-3">Time</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60">
              {docs.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-5 py-10 text-center text-slate-400">
                    No documents uploaded yet. Drop invoices, receipts, or spreadsheets above to begin.
                  </td>
                </tr>
              )}
              {docs.map((doc) => (
                <tr key={doc.id} className="transition-colors hover:bg-[#ff3c00]/[0.03]">
                  <td className="px-5 py-3.5 font-semibold">
                    <Link href={`/documents/${doc.id}`} className="text-[#10102e] hover:text-[#ff3c00] hover:underline">
                      {doc.original_name}
                    </Link>
                    {doc.error && <p className="mt-0.5 text-xs font-normal text-rose-600">{doc.error}</p>}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold uppercase text-slate-600">
                      {doc.file_kind}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        STATUS_BADGE[doc.status] || 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {doc.status}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="h-2 w-24 overflow-hidden rounded-full bg-slate-200/80">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          doc.status === 'PROCESSING' ? 'progress-shimmer' : 'bg-[#ff3c00]'
                        }`}
                        style={{ width: `${Math.min(100, Math.round(doc.progress || 0))}%` }}
                      />
                    </div>
                  </td>
                  <td className="px-4 py-3.5 font-medium">{doc.invoice_count ?? 0}</td>
                  <td className="px-4 py-3.5">
                    {doc.open_issues > 0 ? (
                      <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#ff3c00]/15 px-2 text-xs font-bold text-[#ff3c00]">
                        {doc.open_issues}
                      </span>
                    ) : (
                      <span className="text-slate-400">0</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-slate-500">
                    {doc.processing_ms ? `${doc.processing_ms} ms` : '—'}
                  </td>
                  <td className="px-5 py-3.5 text-right space-x-2">
                    <Link href={`/documents/${doc.id}`} className="btn-secondary text-xs">
                      Inspect
                    </Link>
                    <button onClick={() => reprocess(doc.id)} className="btn-secondary text-xs">
                      Reprocess
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
