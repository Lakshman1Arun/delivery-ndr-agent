'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, RotateCcw } from 'lucide-react';
import { api } from '@/lib/api';
import { REASON_LABELS } from '@/lib/utils';
import type { Desk, Replay } from '@/lib/types';

export function RecoveryDesk() {
  const [desk, setDesk] = useState<Desk>();
  const [error, setError] = useState('');
  const [report, setReport] = useState<Replay>();
  const [running, setRunning] = useState(false);

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const value = await api.desk();
        if (active) {
          setDesk(value);
          setError('');
        }
      } catch {
        if (active) setError('Queue unavailable. Retrying in 30 seconds.');
      }
    }
    void refresh();
    window.addEventListener('ndr-synced', refresh);
    const timer = setInterval(refresh, 30000);
    return () => {
      active = false;
      window.removeEventListener('ndr-synced', refresh);
      clearInterval(timer);
    };
  }, []);

  async function replay() {
    setRunning(true);
    setReport(undefined);
    try {
      setReport(await api.replay());
    } catch {
      setError('Replay failed. Check the backend logs.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="mb-6 grid gap-4 xl:grid-cols-3">
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white xl:col-span-2">
        <div className="flex items-center justify-between p-5">
          <h2 className="font-bold">Priority queue</h2>
          {desk && <span className="text-xs text-slate-500">{desk.cases} cases · {desk.overdue} overdue for contact</span>}
        </div>
        {error && <p role="alert" className="px-5 pb-4 text-sm text-rose-700">{error}</p>}
        {desk?.queue.map(row => (
          <Link key={row.awb} href={'/ops/shipments/' + encodeURIComponent(row.awb)}
            className="flex items-center gap-3 border-t border-slate-100 px-5 py-3 text-sm hover:bg-brand-50">
            <span className={row.priority === 0 ? 'font-semibold text-rose-700' : 'text-slate-500'}>
              {Math.max(0, row.minutes)}m
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{row.awb} · {row.brand}</p>
              <p className="text-xs text-slate-500">{REASON_LABELS[row.reason] ?? row.reason}</p>
            </div>
            <span className="max-w-36 text-right text-xs font-semibold text-brand-700">{row.action}</span>
            <ArrowUpRight size={15} />
          </Link>
        ))}
        {desk?.cases === 0 && <p className="px-5 pb-5 text-sm text-slate-600">Queue clear. Use Sync NDRs to import open attempts.</p>}
        <p className="border-t border-slate-100 p-4 text-xs text-slate-500">Age since the latest failed attempt. Write errors and missed 30-minute contact deadlines come first.</p>
      </div>
      <div className="space-y-4">
        <div className="rounded-2xl bg-slate-900 p-5 text-white">
          <h2 className="flex items-center gap-2 font-semibold"><CheckCircle2 size={17} className="text-teal-300" /> Verified deliveries</h2>
          <p className="my-3 text-4xl font-bold">{desk?.delivered ?? '…'}</p>
          <p className="text-sm text-slate-200">{desk?.pending ?? '–'} awaiting delivery · {desk?.returned ?? '–'} returning</p>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-white/20 pt-3 text-xs text-slate-200">
            <div><dt>Reattempts booked</dt><dd className="text-xl font-bold text-white">{desk?.scheduled ?? '–'}</dd></div>
            <div><dt>Writes recovered by read-back</dt><dd className="text-xl font-bold text-white">{desk?.recoveredWrites ?? '–'}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-slate-300">{desk?.checkedAt ? 'Latest courier check · ' + new Date(desk.checkedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : 'No courier checks recorded yet'}</p>
          <p className="mt-2 text-xs leading-5 text-slate-300">{desk?.withinTarget ?? '–'} first messages within 30 min. The courier feed checks pending bookings every six hours when sync is on. Use Check delivery for an immediate update.</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="font-semibold">Lost response test</h2>
          <p className="my-2 text-sm text-slate-600">Simulate a lost booking receipt and a second confirmation. Uses a test courier and rolls back the test records.</p>
          <button disabled={running} onClick={replay} className="flex items-center gap-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white">
            <RotateCcw size={14}/>{running ? 'Checking…' : 'Run replay'}
          </button>
          {report && <div role="status" className="mt-3 text-sm">
            <b>2 confirmations · {report.writes} TMS writes</b>
            <p>Read-back {report.reconciled ? 'verified' : 'failed'} · repeat {report.deduped ? 'blocked' : 'unverified'}</p>
            {report.booking && <p>{report.booking.date} · {report.booking.slot}</p>}
          </div>}
        </div>
      </div>
      {!!desk?.recurring.length && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 xl:col-span-3">
          <h2 className="font-semibold">Repeat failure patterns</h2>
          <p className="my-2 text-xs text-slate-500">Top brand and reason pairs across latest attempts. Check these first with the brand.</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {desk.recurring.map(item => <div className="rounded-xl bg-slate-50 p-3 text-sm" key={JSON.stringify([item.brand, item.reason])}>
              <p className="font-semibold">{item.brand} · {item.count} shipments</p>
              <p>{REASON_LABELS[item.reason] ?? item.reason}</p>
              <p className="text-xs text-slate-600">{item.delivered} verified deliveries</p>
            </div>)}
          </div>
        </div>
      )}
    </section>
  );
}
