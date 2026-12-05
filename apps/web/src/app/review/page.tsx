'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

export default function ReviewQueuePage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/backend/review-queue')
      .then((r) => r.json())
      .then((d) => setItems(d.items || []))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-5 animate-fade-up">
      <div className="glass-card p-5">
        <h1 className="text-xl font-bold text-[#0b2545]">Manual Review Queue</h1>
        <p className="mt-1 text-sm text-slate-500">
          Invoices flagged for missing fields, calculation mismatches, duplicates, or low OCR confidence.
        </p>
      </div>

      {loading ? (
        <div className="glass-card p-8 text-sm text-slate-500">Loading review queue...</div>
      ) : items.length === 0 ? (
        <div className="glass-card p-10 text-center text-sm font-medium text-emerald-700">
          All clear — no invoices currently require manual review.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="glass-card-hover border-l-4 border-l-amber-500 p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-[#0b2545]">
                    {item.invoice_number || '(No Invoice #)'} —{' '}
                    {item.supplier_name || '(Unknown Supplier)'}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    File: <strong>{item.original_name}</strong> · Total: {item.currency || ''}{' '}
                    {item.total ?? '—'}
                  </p>
                </div>
                <Link href={`/documents/${item.document_id}`} className="btn-primary text-xs">
                  Review &amp; Correct
                </Link>
              </div>
              {Array.isArray(item.issues) && item.issues.length > 0 && (
                <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-rose-700">
                  {item.issues.map((iss: any) => (
                    <li key={iss.id}>
                      <strong>{iss.rule}:</strong> {iss.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
