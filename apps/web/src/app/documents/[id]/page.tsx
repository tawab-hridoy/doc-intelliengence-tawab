'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';

export default function DocumentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<any>(null);
  const [selectedInvIdx, setSelectedInvIdx] = useState(0);
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');

  const load = useCallback(async () => {
    const res = await fetch(`/api/backend/documents/${id}`);
    if (res.ok) {
      const json = await res.json();
      setData(json);
      const inv = json.invoices?.[selectedInvIdx];
      if (inv) {
        setForm({
          invoice_number: inv.invoice_number ?? '',
          invoice_date: inv.invoice_date ? String(inv.invoice_date).slice(0, 10) : '',
          supplier_name: inv.supplier_name ?? '',
          customer_name: inv.customer_name ?? '',
          subtotal: inv.subtotal ?? '',
          tax: inv.tax ?? '',
          total: inv.total ?? '',
          currency: inv.currency ?? '',
        });
      }
    }
  }, [id, selectedInvIdx]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveCorrection(e: React.FormEvent) {
    e.preventDefault();
    const inv = data?.invoices?.[selectedInvIdx];
    if (!inv) return;
    setSaving(true);
    setSaveMsg('');
    try {
      const res = await fetch(`/api/backend/invoices/${inv.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          invoice_number: form.invoice_number || null,
          invoice_date: form.invoice_date || null,
          supplier_name: form.supplier_name || null,
          customer_name: form.customer_name || null,
          subtotal: form.subtotal === '' ? null : Number(form.subtotal),
          tax: form.tax === '' ? null : Number(form.tax),
          total: form.total === '' ? null : Number(form.total),
          currency: form.currency || null,
          corrected_by: 'web-reviewer',
        }),
      });
      if (!res.ok) throw new Error('Failed to save correction');
      setSaveMsg('Corrections saved & re-validated.');
      await load();
    } catch (err: any) {
      setSaveMsg(`Error: ${err.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function reprocess() {
    await fetch(`/api/backend/documents/${id}/reprocess`, { method: 'POST' });
    setTimeout(load, 800);
  }

  if (!data) {
    return <div className="glass-card p-8 text-sm text-slate-500">Loading document inspector...</div>;
  }

  const doc = data.document;
  const inv = data.invoices?.[selectedInvIdx];

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="glass-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <Link href="/" className="text-xs font-semibold text-[#ff3c00] hover:underline">
            &larr; Back to Dashboard
          </Link>
          <h1 className="mt-1 text-xl font-bold text-[#10102e]">{doc.original_name}</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Status: <strong className="text-[#10102e]">{doc.status}</strong> · Type:{' '}
            {doc.file_kind.toUpperCase()} · Pages: {doc.page_count ?? 0} · Processing:{' '}
            {doc.processing_ms ?? 0} ms
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/api/backend/documents/${doc.id}/file`}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary"
          >
            View Original File
          </a>
          <button onClick={reprocess} className="btn-primary">
            Reprocess
          </button>
        </div>
      </div>

      {data.invoices?.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {data.invoices.map((item: any, idx: number) => (
            <button
              key={item.id}
              onClick={() => setSelectedInvIdx(idx)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all ${
                idx === selectedInvIdx
                  ? 'bg-gradient-to-r from-[#ff3c00] to-[#e84d1c] text-white shadow-md'
                  : 'glass-card text-slate-700 hover:border-[#ff3c00]/40'
              }`}
            >
              Invoice #{idx + 1}: {item.invoice_number || 'Unknown'}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="glass-card p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-[#0b2545]">Extracted Invoice Fields</h2>
            {inv && (
              <span className="rounded-full border border-teal-200 bg-teal-50 px-3 py-0.5 text-xs font-semibold text-teal-800">
                {inv.review_status} · {inv.extraction_method}
              </span>
            )}
          </div>

          {inv ? (
            <form onSubmit={saveCorrection} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                {[
                  ['invoice_number', 'Invoice Number'],
                  ['invoice_date', 'Invoice Date (YYYY-MM-DD)'],
                  ['supplier_name', 'Supplier Name'],
                  ['customer_name', 'Customer Name'],
                  ['subtotal', 'Subtotal'],
                  ['tax', 'Tax'],
                  ['total', 'Total'],
                  ['currency', 'Currency (ISO 4217)'],
                ].map(([key, label]) => (
                  <label key={key} className="block text-xs">
                    <span className="font-semibold text-slate-600">{label}</span>
                    <input
                      value={form[key] ?? ''}
                      onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white/80 px-3 py-2 text-sm text-slate-900 transition focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                    />
                  </label>
                ))}
              </div>

              <div className="flex items-center gap-3 pt-1">
                <button type="submit" disabled={saving} className="btn-primary">
                  {saving ? 'Saving...' : 'Save Corrections & Re-Validate'}
                </button>
                {saveMsg && <span className="text-xs font-semibold text-teal-700">{saveMsg}</span>}
              </div>

              {inv.line_items?.length > 0 && (
                <div className="pt-4">
                  <h3 className="text-sm font-bold text-[#0b2545]">
                    Line Items ({inv.line_items.length})
                  </h3>
                  <div className="mt-2 overflow-hidden rounded-xl border border-slate-200/80">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50/90 text-slate-500">
                        <tr>
                          <th className="px-3 py-2">Description</th>
                          <th className="px-3 py-2">Qty</th>
                          <th className="px-3 py-2">Unit Price</th>
                          <th className="px-3 py-2">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 bg-white/60">
                        {inv.line_items.map((li: any) => (
                          <tr key={li.id}>
                            <td className="px-3 py-2">{li.description}</td>
                            <td className="px-3 py-2">{li.quantity}</td>
                            <td className="px-3 py-2">{li.unit_price}</td>
                            <td className="px-3 py-2 font-semibold">{li.amount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </form>
          ) : (
            <p className="mt-4 text-sm text-slate-500">No invoice extracted yet.</p>
          )}
        </section>

        <div className="space-y-6">
          <section className="glass-card p-6">
            <h2 className="font-bold text-[#0b2545]">
              Validation Issues ({inv?.issues?.length ?? 0})
            </h2>
            <div className="mt-3 space-y-2.5">
              {(!inv?.issues || inv.issues.length === 0) && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-sm font-medium text-emerald-800">
                  All financial &amp; completeness validation rules passed.
                </div>
              )}
              {inv?.issues?.map((issue: any) => (
                <div
                  key={issue.id}
                  className={`rounded-xl border p-3.5 text-xs ${
                    issue.severity === 'error'
                      ? 'border-rose-200 bg-rose-50/85 text-rose-900'
                      : 'border-amber-200 bg-amber-50/85 text-amber-900'
                  }`}
                >
                  <div className="font-bold uppercase tracking-wide">
                    {issue.severity} · {issue.rule} {issue.field ? `(${issue.field})` : ''}
                  </div>
                  <p className="mt-1">{issue.message}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="glass-card p-6">
            <h2 className="font-bold text-[#0b2545]">
              Extracted Text / Pages ({data.pages?.length ?? 0})
            </h2>
            <div className="mt-3 max-h-72 space-y-3 overflow-y-auto pr-1">
              {data.pages?.map((p: any) => (
                <div key={p.id} className="rounded-xl border border-slate-200/80 bg-white/70 p-3.5">
                  <div className="text-xs font-semibold text-teal-800">
                    Page {p.page_no} {p.sheet_name ? `(${p.sheet_name})` : ''} · Method: {p.method}
                    {p.ocr_confidence !== null ? ` · OCR conf: ${p.ocr_confidence}%` : ''}
                  </div>
                  <pre className="mt-1.5 whitespace-pre-wrap font-mono text-xs text-slate-700">
                    {p.text || '(empty)'}
                  </pre>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
