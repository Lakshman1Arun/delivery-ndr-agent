'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Badge, Card, Input, Select, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import type { ShipmentRow } from '@/lib/types';
import { cn, OUTCOME_LABELS, REASON_LABELS, STATUS_COLORS, timeAgo } from '@/lib/utils';

const REASONS = Object.keys(REASON_LABELS);
const OUTCOMES = Object.keys(OUTCOME_LABELS);
const STATUSES = [
  'AWAITING_CUSTOMER',
  'COLLECTING_INFORMATION',
  'AWAITING_CONFIRMATION',
  'RESOLUTION_PENDING',
  'RESOLVED',
  'RTO_CONFIRMED',
  'HUMAN_TAKEOVER',
  'OPTED_OUT',
  'CLOSED',
];

export default function ShipmentsPage() {
  const [rows, setRows] = useState<ShipmentRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ q: '', status: '', reason: '', language: '', outcome: '' });
  const pageSize = 25;

  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    setRows(null);
    setError(false);
    const timer = setTimeout(async () => {
      try {
        const result = await api.shipments({ ...filters, page, pageSize });
        if (active) {
          setRows(result.rows);
          setTotal(result.total);
        }
      } catch {
        if (active) setError(true);
      }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [filters, page, retry]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="p-4 sm:p-8">
      <div className="mb-5 flex items-end justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Shipments</h1>
          <p className="text-sm text-slate-500">
            {total} shipment{total === 1 ? '' : 's'} with NDR events - customer identifiers are masked.
          </p>
        </div>
      </div>

      {error && <div role="alert" className="mb-4 text-rose-700">
        Could not load shipments. <button onClick={() => setRetry(n => n + 1)} className="underline">Retry</button>
      </div>}
      <Card className="mb-4 flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-56 flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <Input
            className="pl-8"
            placeholder="Search by AWB…"
            value={filters.q}
            onChange={(e) => {
              setPage(1);
              setFilters((f) => ({ ...f, q: e.target.value }));
            }}
          />
        </div>
        <Select
          value={filters.status}
          onChange={(e) => {
            setPage(1);
            setFilters((f) => ({ ...f, status: e.target.value }));
          }}
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.replaceAll('_', ' ')}
            </option>
          ))}
        </Select>
        <Select
          value={filters.reason}
          onChange={(e) => {
            setPage(1);
            setFilters((f) => ({ ...f, reason: e.target.value }));
          }}
        >
          <option value="">All reasons</option>
          {REASONS.map((r) => (
            <option key={r} value={r}>
              {REASON_LABELS[r]}
            </option>
          ))}
        </Select>
        <Select
          value={filters.language}
          onChange={(e) => {
            setPage(1);
            setFilters((f) => ({ ...f, language: e.target.value }));
          }}
        >
          <option value="">All languages</option>
          {['en', 'hi', 'hinglish', 'ta', 'tanglish', 'unknown'].map((l) => (
            <option key={l} value={l}>
              {l === 'unknown' ? 'unknown (not yet detected)' : l}
            </option>
          ))}
        </Select>
        <Select
          value={filters.outcome}
          onChange={(e) => {
            setPage(1);
            setFilters((f) => ({ ...f, outcome: e.target.value }));
          }}
        >
          <option value="">All outcomes</option>
          {OUTCOMES.map((o) => (
            <option key={o} value={o}>
              {OUTCOME_LABELS[o]}
            </option>
          ))}
        </Select>
      </Card>

      <Card className="overflow-hidden">
        <div className="scroll-thin overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/60 text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3 font-medium">AWB</th>
                <th className="px-4 py-3 font-medium">Brand</th>
                <th className="px-4 py-3 font-medium">Customer</th>
                <th className="px-4 py-3 font-medium">NDR reason</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Language</th>
                <th className="px-4 py-3 font-medium">Resolution</th>
                <th className="px-4 py-3 font-medium">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {rows === null && !error && (
                <tr>
                  <td colSpan={8} className="py-12 text-center">
                    <Spinner /> <span className="ml-1 text-sm text-slate-500">Loading…</span>
                  </td>
                </tr>
              )}
              {rows?.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-sm text-slate-500">
                    No shipments match these filters.
                  </td>
                </tr>
              )}
              {rows?.map((r) => (
                <tr key={r.awb} className="border-b border-slate-50 transition hover:bg-brand-50/40">
                  <td className="px-4 py-3">
                    <Link href={`/ops/shipments/${encodeURIComponent(r.awb)}`} className="font-medium text-brand-700 hover:underline">
                      {r.awb}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{r.brand ?? '–'}</td>
                  <td className="px-4 py-3">
                    <span className="text-slate-700">{r.customer}</span>
                    <span className="ml-1.5 text-xs text-slate-400">{r.phone}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {r.ndrReason ? (REASON_LABELS[r.ndrReason] ?? r.ndrReason) : '–'}
                  </td>
                  <td className="px-4 py-3">
                    <Badge className={cn(STATUS_COLORS[r.conversationStatus] ?? 'bg-slate-100')}>
                      {r.conversationStatus.replaceAll('_', ' ').toLowerCase()}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{r.language ?? '–'}</td>
                  <td className="px-4 py-3 text-slate-600">
                    {r.outcome ? (OUTCOME_LABELS[r.outcome] ?? r.outcome) : '–'}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{timeAgo(r.lastActivity)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-50 disabled:opacity-40"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              className="rounded-md border border-slate-200 px-2 py-1 hover:bg-slate-50 disabled:opacity-40"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
