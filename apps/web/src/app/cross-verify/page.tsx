'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function CrossVerifyPage() {
  const [checks, setChecks] = useState<any[]>([]);
  const [running, setRunning] = useState(false);

  async function load() {
    const res = await fetch('/api/backend/cross-verify');
    if (res.ok) {
      const data = await res.json();
      setChecks(data.checks || []);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function runNow() {
    setRunning(true);
    try {
      await fetch('/api/backend/cross-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      await load();
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="glass-card flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h1 className="text-xl font-bold text-[#0b2545]">
            Cross-Verification (PDF ↔ PDF &amp; PDF ↔ Excel)
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Compares matching invoice numbers across PDFs, scanned images, and Excel/CSV ledgers to catch discrepancies.
          </p>
        </div>
        <button onClick={runNow} disabled={running} className="btn-primary">
          {running ? 'Running Verification...' : 'Run Cross-Verification'}
        </button>
      </div>

      <div className="glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50/80 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3">Invoice #</th>
                <th className="px-4 py-3">Pair Type</th>
                <th className="px-4 py-3">Document A</th>
                <th className="px-4 py-3">Document B</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-5 py-3">Differences</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60">
              {checks.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-slate-400">
                    No cross-document invoice matches yet. Upload a PDF and an Excel/CSV with the same invoice number, then click Run.
                  </td>
                </tr>
              )}
              {checks.map((c) => (
                <tr key={c.id} className="hover:bg-[#ff3c00]/[0.03]">
                  <td className="px-5 py-3.5 font-semibold text-[#10102e]">
                    {c.invoice_number || c.match_key}
                  </td>
                  <td className="px-4 py-3.5">
                    <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold uppercase text-slate-600">
                      {c.kind}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <Link href={`/documents/${c.document_a}`} className="text-[#10102e] hover:text-[#ff3c00] hover:underline">
                      {c.document_a_name}
                    </Link>
                  </td>
                  <td className="px-4 py-3.5">
                    <Link href={`/documents/${c.document_b}`} className="text-[#10102e] hover:text-[#ff3c00] hover:underline">
                      {c.document_b_name}
                    </Link>
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        c.status === 'match'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {c.status.toUpperCase()}
                    </span>
                  </td>
                  <td className="px-5 py-3.5 text-xs">
                    {Array.isArray(c.differences) && c.differences.length > 0 ? (
                      <ul className="space-y-0.5 text-rose-700">
                        {c.differences.map((d: any, i: number) => (
                          <li key={i}>
                            <strong>{d.field}:</strong> {String(d.valueA)} vs {String(d.valueB)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="font-medium text-emerald-700">Exact match</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
