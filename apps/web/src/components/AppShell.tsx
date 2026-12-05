'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

const NAV_ITEMS = [
  {
    href: '/',
    label: 'Dashboard & Upload',
    desc: 'Ingest & monitor pipeline',
    icon: (
      <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
      </svg>
    ),
  },
  {
    href: '/review',
    label: 'Review Queue',
    desc: 'Flagged & math checks',
    icon: (
      <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
      </svg>
    ),
  },
  {
    href: '/search',
    label: 'Hybrid Search',
    desc: 'Keyword + semantic AI',
    icon: (
      <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
      </svg>
    ),
  },
  {
    href: '/cross-verify',
    label: 'Cross-Verify',
    desc: 'PDF ↔ PDF & PDF ↔ Excel',
    icon: (
      <svg className="h-5 w-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
      </svg>
    ),
  },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [health, setHealth] = useState<any>(null);
  const [reviewCount, setReviewCount] = useState<number>(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const loadStatus = async () => {
      try {
        const [hRes, mRes] = await Promise.all([
          fetch('/api/backend/health'),
          fetch('/api/backend/metrics'),
        ]);
        if (hRes.ok) setHealth(await hRes.json());
        if (mRes.ok) {
          const m = await mRes.json();
          const rc =
            m?.invoices_by_review_status?.find((r: any) => r.review_status === 'NEEDS_REVIEW')
              ?.count ?? 0;
          setReviewCount(rc);
        }
      } catch {}
    };
    loadStatus();
    const t = setInterval(loadStatus, 5000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="relative flex min-h-screen overflow-x-hidden">
      {/* Ambient CareGuide Navy & Orange glass glow orbs */}
      <div className="pointer-events-none fixed -left-20 top-20 h-72 w-72 rounded-full bg-[#ff3c00]/10 blur-3xl animate-float-slow" />
      <div className="pointer-events-none fixed right-10 top-1/3 h-80 w-80 rounded-full bg-[#10102e]/10 blur-3xl animate-float-slow" />

      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-[#10102e]/40 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* CareGuide Midnight Navy Glass Side Panel (Collapsible) */}
      <aside
        className={`glass-sidebar fixed inset-y-0 left-0 z-40 flex flex-col justify-between transition-all duration-300 lg:static lg:translate-x-0 ${
          collapsed ? 'w-20 p-3' : 'w-72 p-5'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="space-y-6">
          {/* Brand Logo + Desktop Collapse Toggle */}
          <div
            className={`flex items-center ${
              collapsed ? 'flex-col gap-3' : 'justify-between gap-2'
            }`}
          >
            <Link
              href="/"
              className="flex items-center gap-3 group min-w-0"
              onClick={() => setMobileOpen(false)}
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#ff3c00] to-[#e84d1c] text-white shadow-lg shadow-[#ff3c00]/30 transition-transform duration-200 group-hover:scale-105">
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
                </svg>
              </div>
              {!collapsed && (
                <div className="truncate">
                  <div className="text-base font-bold tracking-tight text-white">CareGuide AI</div>
                  <div className="text-[11px] font-medium text-[#ff7a4d]">Document Intelligence</div>
                </div>
              )}
            </Link>

            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/10 text-slate-200 transition hover:border-[#ff3c00] hover:bg-[#ff3c00] hover:text-white"
            >
              <svg
                className={`h-4 w-4 transition-transform duration-300 ${collapsed ? 'rotate-180' : ''}`}
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
            </button>
          </div>

          {/* Navigation */}
          <nav className="space-y-1.5">
            {!collapsed && (
              <p className="px-3 text-[10px] font-semibold uppercase tracking-widest text-slate-400">
                Workspace
              </p>
            )}
            {NAV_ITEMS.map((item) => {
              const active =
                item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={collapsed ? item.label : undefined}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center rounded-xl transition-all duration-200 ${
                    collapsed ? 'justify-center p-2.5' : 'justify-between px-3 py-2.5'
                  } ${
                    active
                      ? 'bg-gradient-to-r from-[#ff3c00] to-[#e84d1c] text-white shadow-lg shadow-[#ff3c00]/25'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className={active ? 'text-white' : 'text-[#ff7a4d]'}>{item.icon}</span>
                    {!collapsed && (
                      <div>
                        <div className="text-sm font-semibold leading-tight">{item.label}</div>
                        <div className={`text-[11px] ${active ? 'text-orange-100' : 'text-slate-400'}`}>
                          {item.desc}
                        </div>
                      </div>
                    )}
                  </div>
                  {!collapsed && item.href === '/review' && reviewCount > 0 && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                        active ? 'bg-white/25 text-white' : 'bg-[#ff3c00]/20 text-[#ff7a4d]'
                      }`}
                    >
                      {reviewCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Operational Note */}
          {!collapsed && (
            <div className="rounded-2xl border border-white/10 bg-white/5 p-3.5 text-xs text-slate-200">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <span className="h-2 w-2 rounded-full bg-[#ff3c00]" />
                Audit-Safe Extraction
              </div>
              <p className="mt-1 leading-relaxed text-slate-300">
                Missing or uncertain values stay <code className="rounded bg-white/10 px-1">null</code>. Flagged totals route to the Review Queue with a full audit trail.
              </p>
            </div>
          )}
        </div>

        {/* Live Engine Status Footer */}
        <div className="rounded-2xl border border-white/10 bg-white/5 p-3 text-xs">
          {collapsed ? (
            <div className="flex flex-col items-center gap-1" title="System Online">
              <span className="h-2.5 w-2.5 rounded-full bg-[#ff3c00] animate-pulse" />
              <span className="text-[10px] font-semibold text-slate-300">LIVE</span>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">System Engine</span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ff3c00]/20 px-2 py-0.5 text-[11px] font-semibold text-[#ff9370]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#ff3c00] animate-pulse" />
                  {health ? 'Online' : 'Connecting'}
                </span>
              </div>
              <div className="mt-2.5 space-y-1 text-[11px] text-slate-300">
                <div className="flex justify-between">
                  <span>Database</span>
                  <span className="font-medium text-white">
                    {health ? `${health.db_driver} ${health.pgvector ? '+ pgvector' : ''}` : '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>AI Provider</span>
                  <span className="font-medium uppercase text-[#ff7a4d]">
                    {health?.llm_provider || '—'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>OCR Pipeline</span>
                  <span className="font-medium text-white">{health?.ocr_mode || '—'}</span>
                </div>
              </div>
            </>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200/80 bg-white/75 px-4 py-3 backdrop-blur-xl sm:px-8">
          <div className="flex items-center gap-3">
            {/* Mobile Drawer Toggle */}
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 bg-white p-1.5 text-[#10102e] lg:hidden"
              aria-label="Open menu"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              </svg>
            </button>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#ff3c00]">
                CareGuide BD · BPO &amp; ITeS Operations
              </p>
              <p className="text-sm font-bold text-[#10102e]">
                AI Document Intelligence Platform
              </p>
            </div>
          </div>
          <div className="hidden items-center gap-2 sm:flex">
            <span className="rounded-full border border-slate-200 bg-white/80 px-3 py-1 text-xs font-semibold text-[#10102e]">
              PDF · OCR · Excel · CSV
            </span>
            <span className="rounded-full border border-[#ff3c00]/25 bg-[#ff3c00]/10 px-3 py-1 text-xs font-semibold text-[#ff3c00]">
              Zero-Hallucination Mode
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-8">{children}</main>
      </div>
    </div>
  );
}
