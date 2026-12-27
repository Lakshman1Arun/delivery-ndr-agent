'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Headset, RotateCcw, Truck } from 'lucide-react';

type Case = {
  awb: string;
  reason: string;
  slot: string;
  stage: 'Waiting' | 'Booked' | 'Delivered';
  human: boolean;
  chat: [string, string][];
  ledger: string[];
};

function samples(): Case[] {
  return [
    {
      awb: 'DEMO-401', reason: 'Customer unreachable', slot: 'Tuesday evening', stage: 'Waiting', human: false,
      chat: [['Agent', 'We missed you today. When can we try again?'], ['Customer', 'Tomorrow evening please.']],
      ledger: ['Delivery attempt failed', 'Customer requested Tuesday evening'],
    },
    {
      awb: 'DEMO-402', reason: 'Address incomplete', slot: 'Wednesday morning', stage: 'Waiting', human: false,
      chat: [['Agent', 'Landmark sollunga, please.'], ['Customer', 'Library pakkathula. Wednesday morning anuppunga.']],
      ledger: ['Delivery address incomplete', 'Landmark received · Near the library'],
    },
    {
      awb: 'DEMO-403', reason: 'Customer unavailable', slot: 'Tuesday afternoon', stage: 'Booked', human: false,
      chat: [['Customer', 'Kal dopahar ko bhej do'], ['Agent', 'Tuesday dopahar confirm kar doon?'], ['Customer', 'Haan'], ['Agent', 'Tuesday dopahar ki delivery book ho gayi.']],
      ledger: ['Customer confirmed', 'Courier booking saved · Tuesday afternoon'],
    },
  ];
}

// Model a lost receipt and a retry against the same simulated courier record.
function replay(item: Case) {
  const bookings = new Map<string, string>();
  for (let confirmation = 1; confirmation <= 2; confirmation++) {
    item.chat.push(['Customer', 'Yes, confirm ' + item.slot]);
    if (bookings.has(item.awb)) {
      item.chat.push(['Agent', 'Already booked. Your slot is unchanged.']);
      item.ledger.push('Repeat blocked · reused existing booking');
      continue;
    }
    bookings.set(item.awb, item.slot);
    item.ledger.push('Courier saved the booking · response lost');
    if (bookings.get(item.awb) === item.slot) {
      item.stage = 'Booked';
      item.ledger.push('Read-back verified · ' + item.slot);
      item.chat.push(['Agent', 'Booked for ' + item.slot + '.']);
    }
  }
  item.ledger.push('2 confirmations · ' + bookings.size + ' booking');
}

const primary = 'rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-50';
const secondary = 'inline-flex items-center justify-center gap-2 rounded-lg border bg-white px-3 py-2 font-medium hover:bg-slate-50';

export default function Reviewer() {
  const [cases, setCases] = useState(samples);
  const [selected, select] = useState(0);
  const [draft, setDraft] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const item = cases[selected];
  const waiting = item.stage === 'Waiting';

  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [item]);

  function change(action: (copy: Case) => void) {
    setCases(previous => previous.map((entry, i) => {
      if (i !== selected) return entry;
      const copy = structuredClone(entry);
      action(copy);
      return copy;
    }));
    setDraft('');
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5 p-4 text-sm sm:p-8">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto flex items-center gap-2 text-xl font-bold"><Truck/> NDR Rescue Ops</h1>
        <Link href="/demo" className="text-brand-700 underline">Multilingual demo</Link>
        <button className={secondary} onClick={() => { setCases(samples()); select(0); setDraft(''); }}><RotateCcw size={15}/>Reset</button>
        <Link href="/ops" className={secondary}>Exit review</Link>
      </header>
      <p className="rounded-xl border border-teal-200 bg-teal-50 p-4 text-teal-900">
        <strong>Reviewer mode</strong> · Fictional shipments and simulated courier actions. Changes stay on this page and clear on refresh.
      </p>
      <div className="grid grid-cols-3 gap-2">
        {(['Waiting', 'Booked', 'Delivered'] as const).map(stage => (
          <div key={stage} className="rounded-xl border bg-white p-3 text-slate-600">{stage}
            <p className="text-2xl font-bold text-slate-900">{cases.filter(entry => entry.stage === stage).length}</p>
          </div>
        ))}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_1.7fr_1.2fr]">
        <section className="rounded-xl border bg-white p-4">
          <h2 className="mb-3 font-semibold">Shipments</h2>
          {cases.map((entry, i) => (
            <button key={entry.awb} aria-pressed={i === selected} onClick={() => { select(i); setDraft(''); }}
              className="mb-2 block w-full rounded-lg border p-3 text-left aria-pressed:border-brand-500 aria-pressed:bg-brand-50">
              <strong>{entry.awb}</strong> · {entry.human ? 'Operator' : entry.stage}
              <span className="mt-1 block text-xs text-slate-600">{entry.reason}</span>
            </button>
          ))}
        </section>
        <section className="min-w-0 rounded-xl border bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{item.awb} · Chat</h2>
            {waiting && <button className={secondary} onClick={() => change(c => {
              c.human = !c.human;
              c.ledger.push(c.human ? 'Operator took over · AI paused' : 'Released to AI');
            })}><Headset size={16}/>{item.human ? 'Release to AI' : 'Take over'}</button>}
          </div>
          <div role="log" ref={box} className="max-h-80 space-y-3 overflow-auto rounded-lg bg-slate-100 p-3">
            {item.chat.map(([who, message], i) => (
              <p key={i} className={'rounded-xl p-3 [overflow-wrap:anywhere] ' + (who === 'Customer' ? 'ml-6 bg-teal-100' : 'mr-6 bg-white')}>
                <strong className="block text-xs text-slate-600">{who}</strong>{message}
              </p>
            ))}
          </div>
          {item.human ? <form className="mt-3 grid gap-2" onSubmit={event => {
            event.preventDefault();
            if (draft.trim()) change(c => { c.chat.push(['Operator', draft.trim()]); c.ledger.push('Operator replied'); });
          }}>
            <label htmlFor="reply">AI paused · Send a sample reply, then release to AI.</label>
            <input id="reply" className="min-w-0 rounded-lg border p-3" maxLength={500} value={draft} onChange={e => setDraft(e.target.value)} placeholder="Reply as operator"/>
            <button disabled={!draft.trim()} className={primary}>Send reply</button>
          </form> : waiting ? <div className="mt-4 grid gap-2">
            <p>Requested · {item.slot} IST</p>
            <p className="text-slate-600">Simulate two confirmations and a lost courier response. Watch the booking count.</p>
            <button className={primary} onClick={() => change(replay)}>Run replay</button>
          </div> : <div className="mt-4 grid gap-3">
            <strong className="text-teal-800">{item.stage} · {item.slot} IST</strong>
            {item.stage === 'Booked' && <button className={primary} onClick={() => change(c => {
              c.stage = 'Delivered';
              c.ledger.push('Courier reported delivery · rescue verified');
            })}>Simulate delivery</button>}
          </div>}
        </section>
        <section className="rounded-xl border bg-white p-4">
          <h2 className="font-semibold">Shipment timeline</h2>
          <ol aria-live="polite" className="ml-4 mt-3 list-decimal space-y-3 text-slate-600 marker:text-brand-600">
            {item.ledger.map((event, i) => <li key={i}>{event}</li>)}
          </ol>
        </section>
      </div>
    </main>
  );
}
