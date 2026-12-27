'use client';

import { useRouter } from 'next/navigation';
import { ReviewerContext } from '@/lib/ops-role';
import { useContext, useEffect, useState } from 'react';
import { AlertTriangle, Clock, Flame, PackageCheck, Percent, Users } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardHeader, Spinner, Stat } from '@/components/ui';
import { RecoveryDesk } from '@/components/desk';
import { api, ApiError } from '@/lib/api';
import type { Metrics } from '@/lib/types';
import { OUTCOME_LABELS, REASON_LABELS } from '@/lib/utils';

const LANG_LABELS: Record<string, string> = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil', tanglish: 'Tanglish', unknown: 'Not yet detected' };

export default function DashboardPage() {
  const reviewer = useContext(ReviewerContext);
  const router = useRouter();
  const [opening, setOpening] = useState(false);
  const [caseError, setCaseError] = useState('');

  async function openCase(createTest: boolean) {
    if (opening) return;
    setOpening(true);
    setCaseError('');
    let step = createTest ? 'create a test shipment' : 'find an untouched shipment';
    let selected = false;
    try {
      if (createTest) {
        const { awb } = await api.reviewerCase();
        router.push('/ops/shipments/' + encodeURIComponent(awb));
        return;
      }
      const { awb } = await api.openCase();
      selected = true;
      step = 'start the customer chat';
      const chat = await api.startChat(awb);
      router.push('/chat/' + chat.conversationId);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : undefined;
      if (status === 404 && !createTest) {
        setCaseError(selected
          ? 'The selected shipment is no longer open in the active sandbox. Retry or choose Create test shipment.'
          : 'No untouched shipment was found in the courier pages checked. Choose Create test shipment for a new AWB.');
      } else if (status === 403) {
        setCaseError('Your key cannot open this case. Use Create test shipment.');
      } else if (status === 429 || (createTest && status === 503)) {
        setCaseError('The sandbox is busy or unavailable. Wait 20 seconds before trying again.');
      } else {
        const reason = status ? 'HTTP ' + status : 'connection interrupted';
        setCaseError(`Could not ${step} (${reason}). Retry after the API wakes or check the courier connection.`);
      }
    } finally {
      setOpening(false);
    }
  }

  const [m, setM] = useState<Metrics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => api.metrics().then(value => {
      setM(value);
      setError(null);
    }).catch(e => setError(String(e).slice(0, 140)));
    void refresh();
    window.addEventListener('ndr-synced', refresh);
    const t = setInterval(refresh, 15000);
    return () => {
      clearInterval(t);
      window.removeEventListener('ndr-synced', refresh);
    };
  }, []);

  if (error)
    return (
      <div className="p-8 text-sm text-rose-600">
        Could not load metrics: {error}
      </div>
    );
  if (!m)
    return (
      <div className="flex h-96 items-center justify-center gap-2 text-slate-500">
        <Spinner /> <span className="text-sm">Loading metrics…</span>
      </div>
    );

  const outcomeData = Object.entries(m.byOutcome).map(([k, v]) => ({
    name: OUTCOME_LABELS[k] ?? k,
    count: v,
  }));
  const reasonData = Object.entries(m.byReason).map(([k, v]) => ({
    name: REASON_LABELS[k] ?? k,
    short: (REASON_LABELS[k] ?? k).split(' ')[0],
    count: v,
  }));

  return (
    <div className="p-4 md:p-8">
      <div className="mb-6 flex flex-wrap gap-2 items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">NDR rescue dashboard</h1>
          <p className="text-sm text-slate-500">{reviewer ? 'Browse existing cases in read-only mode. Create a test shipment to chat, take over and write to the courier sandbox.' : 'Start chat picks an untouched shipment. Create test shipment generates a new AWB and opens its Ops record.'}</p>
        </div>
        <button type="button" disabled={opening} onClick={() => openCase(reviewer)}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
          {opening ? 'Checking courier…' : reviewer ? 'Create test shipment' : 'Start chat for an existing AWB'}
        </button>
        {!reviewer && (
          <button type="button" disabled={opening} onClick={() => openCase(true)}
            className="rounded-lg border border-brand-600 bg-white px-4 py-2 text-sm font-semibold text-brand-700 disabled:opacity-60">
            Create test shipment
          </button>
        )}
        {(m.failedOps > 0 || m.handoffs > 0) && (
          <div className="flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            <AlertTriangle size={14} />
            {m.failedOps} failed TMS write{m.failedOps === 1 ? '' : 's'} · {m.handoffs} waiting for the desk
          </div>
        )}
      </div>

      {caseError && <p role="alert" className="mb-4 text-sm text-rose-700">{caseError}</p>}
      <RecoveryDesk />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Total NDR shipments" value={m.totalNdr} icon={<PackageCheck size={16} />} />
        <Stat label="Shipments contacted" value={m.contacted} sub={`${m.activeConversations} active now`} icon={<Users size={16} />} />
        <Stat
          label="Recovery actions"
          value={m.rescued}
          tone="good"
          sub={m.rescuedPct != null ? `${m.rescuedPct}% of contacted` : undefined}
          icon={<Flame size={16} />}
        />
        <Stat
          label="Recovery share of decisions"
          value={m.rescuedPctOfConcluded != null ? `${m.rescuedPctOfConcluded}%` : '–'}
          tone="good"
          sub={`${m.rescued} interventions / ${m.rto} RTO`}
          icon={<Percent size={16} />}
        />
        <Stat
          label="Median time to resolve"
          value={m.medianMinutesToResolve != null ? `${Math.round(m.medianMinutesToResolve)} min` : '–'}
          sub={m.avgMinutesToResolve != null ? `avg ${Math.round(m.avgMinutesToResolve)} min` : undefined}
          icon={<Clock size={16} />}
        />
        <Stat label="RTO confirmed" value={m.rto} tone="bad" />
        <Stat label="No-reply handoffs" value={m.handoffs} tone="warn" sub="one reminder sent, then to the desk" />
        <Stat label="Opt-outs" value={m.optedOut} sub="STOP honoured" />
      </div>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Outcomes" subtitle="Resolution mix across all conversations" />
          <div className="h-64 p-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={outcomeData} margin={{ top: 4, right: 8, left: -18, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} interval={0} angle={-14} height={40} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="count" fill="#4f6bff" radius={[4, 4, 0, 0]} maxBarSize={38} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="NDR reasons" subtitle="Why deliveries failed" />
            <div className="h-40 p-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={reasonData} layout="vertical" margin={{ left: 30, right: 8, top: 4, bottom: 4 }}>
                  <XAxis type="number" hide />
                  <YAxis type="category" dataKey="short" tick={{ fontSize: 11 }} width={70} />
                  <Tooltip contentStyle={{ borderRadius: 8, fontSize: 12 }} />
                  <Bar dataKey="count" fill="#94a3b8" radius={[0, 4, 4, 0]} maxBarSize={16} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card>
            <CardHeader title="Customer languages" subtitle="Detected from replies" />
            <div className="space-y-1.5 p-4">
              {Object.entries(m.byLanguage).map(([lang, count]) => (
                <div key={lang} className="flex items-center justify-between text-sm">
                  <span className="text-slate-600">{LANG_LABELS[lang] ?? lang}</span>
                  <span className="font-medium tabular-nums text-slate-800">{count}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
