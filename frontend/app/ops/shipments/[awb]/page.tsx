'use client';

import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Bot,
  CalendarClock,
  Headset,
  MapPin,
  RefreshCcw,
  Send,
  ShieldAlert,
  UserRound,
} from 'lucide-react';
import { Badge, Button, Card, CardHeader, Input, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import type { ShipmentDetail } from '@/lib/types';
import { clock, cn, OUTCOME_LABELS, REASON_LABELS, STATUS_COLORS, timeAgo } from '@/lib/utils';

/**
 * Shipment detail (M5): info + conversation with human takeover + structured
 * outcome + TMS operations ledger + full event timeline.
 */
export default function ShipmentDetailPage() {
  const params = useParams<{ awb: string }>();
  const awb = params.awb;
  const [data, setData] = useState<ShipmentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [operator, setOperator] = useState('ritu');
  const [editing, setEditing] = useState<string | null>(null);
  const [day, setDay] = useState('');
  const [slot, setSlot] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.shipmentDetail(awb));
      setError(null);
    } catch (e) {
      setError(String(e).slice(0, 160));
    }
  }, [awb]);

  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    const container = chatEndRef.current?.parentElement;
    if (container) container.scrollTop = container.scrollHeight;
  }, [data?.conversations[0]?.messages.length]);

  if (error)
    return (
      <div className="p-8 text-sm text-rose-600">
        Could not load this shipment. {error}
      </div>
    );
  if (!data)
    return (
      <div className="flex h-96 items-center justify-center gap-2 text-slate-500">
        <Spinner /> <span className="text-sm">Loading…</span>
      </div>
    );

  const conv = data.conversations[0];
  const readOnly = data.readOnly;
  const takeover = conv?.status === 'HUMAN_TAKEOVER';
  const protectedCase = data.shipment.optedOut || ['DELIVERED', 'RTO_CONFIRMED', 'RETURNED', 'RTO_DELIVERED'].includes(data.shipment.tmsStatus);

  // Ledger entries are oldest first. A failed correction leaves the previous booking intact.
  const booking = data.shipment.tmsStatus === 'REATTEMPT_SCHEDULED'
    ? [...data.operations].reverse().find(op => op.type === 'SCHEDULE_REATTEMPT' && op.status === 'COMPLETED')
    : undefined;
  const saved = booking?.payload as { date?: string; slot?: string } | undefined;
  const scheduled = typeof saved?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(saved.date)
    && saved.slot && ['morning', 'afternoon', 'evening'].includes(saved.slot)
    ? new Date(saved.date + 'T12:00:00+05:30').toLocaleDateString('en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata',
      }) + ' · ' + saved.slot + ' IST'
    : null;
  const changing = scheduled && editing === booking?.operationId;
  const lastReply = conv?.messages.filter(m => m.role === 'CUSTOMER').at(-1);
  const latestWrite = data.operations.at(-1);
  const awaitingRead = data.operations.some(op => ['IN_PROGRESS', 'VERIFY_PENDING'].includes(op.status));
  const lastCheck = [...data.timeline].reverse().find(t => ['DELIVERY_CHECK', 'DELIVERY_CHECK_FAILED'].includes(t.type));
  const blocked = (action: string) => busy !== null || protectedCase || awaitingRead ||
    (data.shipment.brandConfig != null && !data.shipment.brandConfig.allowedActions.includes(action));
  const intentLabels: Record<string, string> = {
    RESCHEDULE_DELIVERY: 'Requests another delivery slot',
    UPDATE_ADDRESS: 'Requests an address correction',
    PREPAID_PREFERENCE: 'Asks to pay online',
    DENY_ORDER: 'Disputes the order',
    REFUSE_DELIVERY: 'Declines delivery',
    CORRECTION: 'Wants to change the proposal',
    CONFIRM: 'Affirmative reply',
    STOP_OPTOUT: 'Requests no further contact',
  };
  const nextStep = readOnly ? 'Read-only case. Private messages are hidden. Create a test shipment from Dashboard to try the full workflow.' : protectedCase && !data.shipment.optedOut ? 'Final courier status received. Review the timeline.' :
    data.shipment.optedOut ? 'Messaging blocked by customer request.' :
    awaitingRead ? 'Waiting for courier verification. The system will check the original write before any retry.' :
    latestWrite?.status === 'FAILED' ? 'Use Check delivery before retrying. If the courier cannot find the AWB, check which sandbox is active.' :
    conv?.status === 'AWAITING_CONFIRMATION' ? 'Wait for explicit confirmation before changing delivery.' :
    conv?.outcome === 'NO_REPLY_HANDOFF' ? 'One reminder sent. Review the transcript before contacting the customer.' :
    scheduled ? 'Check delivery after the booked slot to verify the courier outcome.' :
    conv?.status === 'RESOLVED' ? 'Review the recorded outcome and courier status in the timeline.' :
    takeover ? 'Reply in the customer’s language or release the conversation.' :
    'Review the request and take over if the customer needs help.';

  async function act(name: string, fn: () => Promise<unknown>, note?: string) {
    setBusy(name);
    setNotice(null);
    try {
      if (['reattempt', 'rto', 'prepaid'].includes(name) && !window.confirm((name === 'reattempt' ? 'Book ' + day + ' ' + slot + ' IST' : name === 'rto' ? 'Confirm return to origin' : 'Send prepaid link') + ' for ' + awb + '?')) return;
      await fn();
      if (name === 'reattempt') setEditing(null);
      await load();
      if (note) setNotice(note);
    } catch (e) {
      setNotice(`Failed: ${String(e).slice(0, 140)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="p-4 sm:p-8">
      {/* header */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 break-all text-xl font-bold text-slate-900">
            {awb}
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
              {data.shipment.tmsStatus}
            </span>
          </h1>
          {scheduled && <p role="status" className="mt-2 flex items-center gap-2 font-semibold text-teal-800">
            <CalendarClock size={17}/> Reattempt booked · {scheduled}
          </p>}
          <p className="mt-0.5 text-sm text-slate-500">
            {data.shipment.brand} · {data.shipment.itemSummary} ·{' '}
            {data.shipment.paymentMode === 'COD'
              ? `COD ₹${data.shipment.codAmount ?? '–'}`
              : data.shipment.paymentMode}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <UserRound size={13} /> operator:
          </label>
          <Input className="w-32" disabled={readOnly || conv?.source === 'REVIEW'} value={conv?.source === 'REVIEW' ? 'Reviewer' : operator} onChange={(e) => setOperator(e.target.value)} />
        </div>
      </div>

      {notice && (
        <div className="mb-4 rounded-lg border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm text-brand-800">
          {notice}
        </div>
      )}

      <section className="mb-5 rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">Handoff brief · {conv?.languageLabel ?? 'Language unknown'}</h2>
          <Button variant="outline" disabled={readOnly || busy !== null}
            onClick={() => act('verify', () => api.verifyDelivery(awb), 'TMS status refreshed. See the shipment header and timeline.')}>
            {busy === 'verify' ? 'Checking…' : 'Check delivery'}
          </Button>
        </div>
        <p className="my-2 text-sm text-slate-600">{conv && (REASON_LABELS[conv.ndrReason] ?? conv.ndrReason)} · {nextStep}</p>
        {conv?.lastIntent && intentLabels[conv.lastIntent] && <p className="mb-2 text-xs font-semibold text-brand-700">
          Detected intent · {intentLabels[conv.lastIntent]}
        </p>}
        {lastReply && <blockquote className="break-words border-l-2 border-brand-500 pl-3 text-sm">
          Latest customer reply · {lastReply.text}
        </blockquote>}
        {!readOnly && conv && conv.source !== 'EVAL' && !data.shipment.optedOut && (
          <div className="mt-3 flex flex-wrap gap-4 text-sm font-semibold text-brand-700">
            {conv.source === 'REVIEW' && conv.status === 'AWAITING_CUSTOMER' && !conv.reminderSentAt && !lastReply &&
              data.voiceEnabled && (
              <button disabled={!!busy} onClick={() => act('call', () => api.testCall(conv.id))}>
                Test no-reply call
              </button>
            )}
            <button disabled={!!busy} onClick={() => act('chat', async () => {
              const url = await api.invite(conv.id);
              location.assign(url);
            })}>Open customer chat</button>
            <button disabled={!!busy} onClick={() => act('invite', async () => {
              await navigator.clipboard.writeText(await api.invite(conv.id));
            }, 'Private delivery link copied. It expires in 24 hours.')}>Copy 24-hour chat link</button>
          </div>
        )}
      </section>
      <div className="grid gap-5 xl:grid-cols-3">
        {/* ------------------------------------------------ left: info + ops */}
        <div className="space-y-5">
          <Card>
            <CardHeader title="Shipment" subtitle="Customer PII is masked" />
            <div className="space-y-2.5 p-5 text-sm">
              <Row label="Customer" value={`${data.shipment.customer} · ${data.shipment.phone}`} />
              <Row
                label="City / PIN"
                value={`${data.shipment.city ?? '–'} · ${data.shipment.pincode ?? '–'}`}
              />
              <Row label="Latest courier check" value={lastCheck
                ? new Date(lastCheck.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST · ' +
                  (lastCheck.type === 'DELIVERY_CHECK_FAILED' ? 'failed' : lastCheck.source === 'courier-webhook' ? 'webhook' : lastCheck.source === 'ops-console' ? 'manual' : 'automatic')
                : 'Awaiting first check'} />
              <Row label="Opted out" value={data.shipment.optedOut ? 'yes - never message again' : 'no'} />
              <Row
                label="Last outcome"
                value={data.shipment.lastOutcome ? OUTCOME_LABELS[data.shipment.lastOutcome] ?? data.shipment.lastOutcome : '–'}
                highlight
              />
              {data.shipment.brandConfig && (
                <>
                  <Row label="Brand tone" value={data.shipment.brandConfig.tone} />
                  <Row label="Languages" value={data.shipment.brandConfig.languages.join(', ')} />
                  <Row label="Reminder delay" value={`${data.shipment.brandConfig.reminderDelayMinutes} min`} />
                </>
              )}
            </div>
          </Card>

          {!readOnly && <Card>
            <CardHeader
              title="Operator TMS actions"
              subtitle={scheduled ? 'Booked · ' + scheduled : 'Choose the date and slot agreed with the customer (IST)'}
            />
            <div className="grid grid-cols-2 gap-2 p-4">
              {scheduled && !changing ? (
                <Button variant="outline" size="sm" disabled={blocked('RESCHEDULE_DELIVERY')}
                  onClick={() => {
                    setDay(saved?.date ?? '');
                    setSlot(saved?.slot ?? '');
                    setEditing(booking?.operationId ?? null);
                  }}>
                  <CalendarClock size={13} /> Change booking
                </Button>
              ) : <>
                <select aria-label="Reattempt date" className="min-w-0 rounded-lg border p-2 text-sm" value={data.availableDates.includes(day) ? day : ''} disabled={blocked('RESCHEDULE_DELIVERY')} onChange={e => setDay(e.target.value)}>
                  <option value="">Choose date</option>
                  {data.availableDates.map(date => <option key={date} value={date}>{new Date(date + 'T12:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</option>)}
                </select>
                <select aria-label="Reattempt slot" className="min-w-0 rounded-lg border p-2 text-sm" value={slot} disabled={blocked('RESCHEDULE_DELIVERY')} onChange={e => setSlot(e.target.value)}>
                  <option value="">Choose slot</option>
                  {['morning', 'afternoon', 'evening'].map(time => <option key={time} value={time}>{time}</option>)}
                </select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={blocked('RESCHEDULE_DELIVERY') || !data.availableDates.includes(day) || !slot || (day === saved?.date && slot === saved?.slot)}
                  onClick={() =>
                    act(
                      'reattempt',
                      () =>
                        api.operatorAction(
                          awb,
                          'SCHEDULE_REATTEMPT',
                          {
                            date: day, slot,
                            note: `operator ${operator} correction`,
                          },
                          operator,
                        ),
                      'Re-attempt scheduled via ledger',
                    )
                  }
                >
                  <CalendarClock size={13} /> {changing ? 'Save new slot' : 'Book reattempt'}
                </Button>
                {changing && <Button variant="outline" size="sm" disabled={!!busy} onClick={() => setEditing(null)}>Cancel change</Button>}
              </>}
              <Button
                variant="outline"
                size="sm"
                disabled={blocked('CONFIRM_RTO')}
                onClick={() =>
                  act('rto', () => api.operatorAction(awb, 'CONFIRM_RTO', { reason: `operator ${operator}` }, operator), 'RTO confirmed')
                }
              >
                <MapPin size={13} /> Confirm RTO
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={blocked('SWITCH_TO_PREPAID')}
                onClick={() =>
                  act(
                    'prepaid',
                    () => api.operatorAction(awb, 'SET_PREPAID', {}, operator),
                    'Payment link sent',
                  )
                }
              >
                Send payment link
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null || !conv || protectedCase}
                onClick={() =>
                  act(
                    'resolve',
                    () => api.resolveConversation(conv.id, operator, 'HUMAN_RESOLVED'),
                    'Marked resolved',
                  )
                }
              >
                <BadgeCheck size={13} /> Mark resolved
              </Button>
            </div>
          </Card>}

          <Card>
            <CardHeader title="TMS operations ledger" subtitle="Idempotent write-backs (no double bookings)" />
            <div className="scroll-thin max-h-72 divide-y divide-slate-50 overflow-y-auto">
              {data.operations.length === 0 && (
                <p className="p-5 text-sm text-slate-500">No TMS writes yet.</p>
              )}
              {data.operations.map((op) => (
                <div key={op.operationId} className="px-5 py-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-700">{op.type.replaceAll('_', ' ')}</span>
                    <Badge
                      className={cn(
                        op.status === 'COMPLETED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : op.status === 'FAILED'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800',
                      )}
                    >
                      {op.status.toLowerCase()}
                    </Badge>
                  </div>
                  <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{op.operationId}</p>
                  <p className="mt-1 text-slate-500">
                    {op.attemptCount} attempt{op.attemptCount === 1 ? '' : 's'}
                    {op.reconciled ? ' · verified by read-back' : ''}
                    {op.lastError ? ` · ${op.lastError.slice(0, 60)}` : ''}
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* --------------------------------------------- middle: conversation */}
        <Card className="flex flex-col xl:max-h-[calc(100vh-6rem)]">
          <CardHeader
            title="Conversation"
            subtitle={conv ? `${conv.languageLabel} · ${REASON_LABELS[conv.ndrReason] ?? conv.ndrReason}` : 'No conversation'}
            right={
              !readOnly && conv && !data.shipment.optedOut &&
              (takeover ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy !== null || protectedCase}
                  onClick={() => act('release', () => api.release(conv.id, operator), 'Returned to automation')}
                >
                  <Bot size={13} /> Release to AI
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy !== null || protectedCase}
                  onClick={() => act('takeover', () => api.takeover(conv.id, operator), 'You are now handling this conversation')}
                >
                  <Headset size={13} /> Take over
                </Button>
              ))
            }
          />
          {conv && (
            <>
              <div className="flex items-center gap-2 border-b border-slate-100 bg-slate-50/70 px-5 py-2 text-xs text-slate-500">
                <Badge className={cn(STATUS_COLORS[conv.status])}>
                  {conv.status.replaceAll('_', ' ').toLowerCase()}
                </Badge>
                {conv.outcome && <span>· {OUTCOME_LABELS[conv.outcome] ?? conv.outcome}</span>}
                {conv.reminderSentAt && <span>· reminder sent {timeAgo(conv.reminderSentAt)}</span>}
                {takeover && (
                  <span className="ml-auto flex items-center gap-1 font-medium text-violet-700">
                    <ShieldAlert size={13} /> {conv.takenOverBy} has the pen
                  </span>
                )}
              </div>
              <div className="scroll-thin flex-1 space-y-2.5 overflow-y-auto bg-slate-50/40 px-4 py-4">
                {conv.messages.map((m) => {
                  const side = m.role === 'CUSTOMER' ? 'justify-end' : 'justify-start';
                  const bubble =
                    m.role === 'CUSTOMER'
                      ? 'bg-wa text-white'
                      : m.role === 'OPERATOR'
                        ? 'bg-violet-100 text-slate-800'
                        : m.role === 'SYSTEM'
                          ? 'bg-slate-200 text-slate-600'
                          : 'bg-white text-slate-800 border border-slate-200';
                  return (
                    <div key={m.id} className={cn('flex', side)}>
                      <div className={cn('max-w-[85%] rounded-xl px-3 py-2 text-sm shadow-sm', bubble)}>
                        {m.role === 'OPERATOR' && (
                          <p className="mb-0.5 text-[10px] font-semibold uppercase text-violet-600">
                            operator
                          </p>
                        )}
                        <p className="whitespace-pre-wrap">{m.text}</p>
                        <p className={cn('mt-1 text-right text-[10px]', m.role === 'CUSTOMER' ? 'text-white/70' : 'text-slate-400')}>
                          {clock(m.createdAt)}
                        </p>
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>
              {readOnly ? null : takeover ? (
                <div className="flex items-center gap-2 border-t border-slate-200 p-3">
                  <Input
                    placeholder="Message the customer as a human agent…"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && draft.trim()) {
                        act('msg', () => api.operatorMessage(conv.id, draft.trim(), operator));
                        setDraft('');
                      }
                    }}
                  />
                  <Button
                    disabled={!draft.trim() || busy !== null}
                    onClick={() => {
                      act('msg', () => api.operatorMessage(conv.id, draft.trim(), operator));
                      setDraft('');
                    }}
                  >
                    <Send size={14} /> Send
                  </Button>
                </div>
              ) : (
                <p className="border-t border-slate-100 px-4 py-2.5 text-center text-[11px] text-slate-400">
                  The AI handles replies. Take over the conversation to type as a human agent.
                </p>
              )}
            </>
          )}
        </Card>

        {/* ----------------------------------------------- right: timeline */}
        <Card className="flex flex-col xl:max-h-[calc(100vh-6rem)]">
          <CardHeader
            title="Shipment timeline"
            subtitle="Every event, newest first"
            right={
              <button onClick={load} className="text-slate-400 transition hover:text-slate-600" aria-label="Refresh">
                <RefreshCcw size={14} />
              </button>
            }
          />
          <div className="scroll-thin flex-1 overflow-y-auto p-4">
            <ol className="relative space-y-4 border-l border-slate-200 pl-5">
              {[...data.timeline].reverse().map((t) => (
                <li key={t.id} className="relative">
                  <span
                    className={cn(
                      'absolute -left-[26px] top-1 h-2.5 w-2.5 rounded-full ring-4',
                      t.type.startsWith('TMS_OPERATION_COMPLETED') || t.type === 'OUTCOME_RECORDED'
                        ? 'bg-emerald-500 ring-emerald-50'
                        : t.type.includes('FAILED')
                          ? 'bg-rose-500 ring-rose-50'
                          : 'bg-slate-300 ring-slate-100',
                    )}
                  />
                  <p className="text-xs font-medium text-slate-700">
                    {t.type.replaceAll('_', ' ').toLowerCase()}
                    <span className="ml-1.5 font-normal text-slate-400">
                      {t.actor.toLowerCase()} · {timeAgo(t.createdAt)}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{t.description}</p>
                </li>
              ))}
              {data.timeline.length === 0 && <li className="text-sm text-slate-500">No events yet.</li>}
            </ol>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Row({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs text-slate-400">{label}</span>
      <span className={cn('text-right text-sm', highlight ? 'font-semibold text-emerald-700' : 'text-slate-700')}>
        {value}
      </span>
    </div>
  );
}
