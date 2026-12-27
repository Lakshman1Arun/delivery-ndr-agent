'use client';

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Circle, RotateCcw, Truck } from 'lucide-react';

const examples = [
  { label: 'Hinglish', request: 'Kal shaam ko bhej do', yes: 'Haan, sahi hai' },
  { label: 'Tamil', request: 'நாளை மாலை அனுப்புங்கள்', yes: 'ஆம் சரி' },
  { label: 'Hindi', request: 'कल शाम को भेज दीजिए', yes: 'हाँ ठीक है' },
  { label: 'English', request: 'Tomorrow evening please', yes: 'Yes, confirm' },
  { label: 'Tanglish', request: 'Naalaikku saayangaalam anuppunga', yes: 'Aama, sari' },
];

export default function Demo() {
  const [language, setLanguage] = useState(0);
  const [step, setStep] = useState(0);
  const [repeat, setRepeat] = useState(0);
  const [stopped, setStopped] = useState(false);
  const [morning, setMorning] = useState(false);
  const sample = examples[language];
  const slot = morning ? 'morning' : 'evening';
  const request = morning ? ['Kal subah bhej do', 'நாளை காலை அனுப்புங்கள்', 'कल सुबह भेज दीजिए', 'Tomorrow morning please', 'Naalaikku kaalaila anuppunga'][language] : sample.request;
  const time = morning ? ['subah', 'காலை', 'सुबह', 'morning', 'kaalaila'] : ['shaam', 'மாலை', 'शाम', 'evening', 'saayangaalam'];
  const [hello, summary, booked, stop] = [
    ['Aaj delivery nahi ho paayi. Dobara kab aayein?', `Mangalvaar ${time[0]} book karein?`, `Mangalvaar ${time[0]} ki delivery book ho gayi.`, 'Ab aur messages nahi aayenge.'],
    ['இன்று உங்களைத் தொடர்புகொள்ள முடியவில்லை. மீண்டும் எப்போது வரலாம்?', `செவ்வாய்க்கிழமை ${time[1]} வரலாமா?`, `செவ்வாய்க்கிழமை ${time[1]} டெலிவரி உறுதி செய்யப்பட்டது.`, 'இனி செய்திகள் அனுப்பப்படாது.'],
    ['आज आपसे संपर्क नहीं हो पाया। दोबारा कब आएँ?', `मंगलवार ${time[2]} की डिलीवरी तय करें?`, `मंगलवार ${time[2]} की डिलीवरी तय हो गई है।`, 'अब आपको संदेश नहीं भेजे जाएँगे।'],
    ['We missed you today. When should we try again?', `Tuesday ${slot}. Can I book this slot?`, `Your Tuesday ${slot} attempt is booked.`, 'Further messages are blocked.'],
    ['Innikku delivery panna mudiyala. Eppo thirumba varalaam?', `Sevvaai kizhamai ${time[4]} book pannalaama?`, `Sevvaai kizhamai ${time[4]} delivery confirm aayiduchu.`, 'Ini message anuppa maattom.'],
  ][language];
  const unchanged = ['Wahi booking hai.', 'ஏற்கெனவே பதிவு செய்துவிட்டோம்.', 'पहले से बुक है।', 'Already booked.', 'Already book aayiduchu.'][language];
  const transcript = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = transcript.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [step, repeat, stopped]);
  const stages = [
    ['Failed delivery', 'The courier could not reach the customer at 10:04.'],
    ['Customer contacted', '10:12 · First message sent in 8 minutes.'],
    ['Customer confirmed', `Tuesday ${slot} · The courier saved the booking but the response timed out.`],
    ['Booking verified', 'Shipment lookup matches the requested slot. Repeating the confirmation reuses the same booking.'],
    ['Delivered', 'The next courier status check reports DELIVERED. Count one verified rescue.'],
  ];
  function reset() {
    setMorning(false);
    setStep(0);
    setRepeat(0);
    setStopped(false);
  }
  return (
    <main className="mx-auto max-w-5xl px-4 py-8 sm:p-10">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold text-brand-700"><ArrowLeft size={16}/> Home</Link>
        <span className="rounded-full border bg-white px-3 py-1 text-xs">Interactive example · fictional data</span>
        <button onClick={reset} className="flex items-center gap-1 text-sm font-medium"><RotateCcw size={15}/> Reset</button>
      </div>
      <h1 className="text-3xl font-bold tracking-tight">Can you save this delivery?</h1>
      <p className="mt-2 mb-6 text-sm text-slate-600">Monday · DEMO-401 · ₹849 cash on delivery. Choose the customer’s replies and watch what the courier records.</p>
      <div className="grid gap-5 md:grid-cols-2">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <h2 className="flex items-center gap-2 bg-teal-900 p-5 font-semibold text-white"><Truck size={20}/> Customer chat</h2>
          <div className="space-y-4 p-5 text-sm" aria-live="polite">
            <label className="flex items-center justify-between">Reply language
              <select value={language} disabled={step > 0 || stopped} onChange={e => setLanguage(Number(e.target.value))} className="rounded-lg border p-2">
                {examples.map((s, i) => <option key={s.label} value={i}>{s.label}</option>)}
              </select>
            </label>
            <div ref={transcript} role="log" aria-label="Customer messages" className="max-h-[46vh] space-y-3 overflow-y-auto">
              <p className="mr-8 rounded-xl bg-slate-100 p-3">{hello}</p>
              {step > 0 && <>
                <p className="ml-8 rounded-xl bg-teal-100 p-3">{request}
                  {language !== 3 && <span className="mt-1 block text-xs text-teal-800">{`Deliver tomorrow ${slot}`}</span>}
                </p>
                <p className="mr-8 rounded-xl bg-slate-100 p-3">{summary}</p>
              </>}
              {step >= 2 && <p className="ml-8 rounded-xl bg-teal-100 p-3">{sample.yes}</p>}
              {step >= 3 && <p className="mr-8 rounded-xl bg-slate-100 p-3">{booked}</p>}
              {Array.from({ length: repeat }, (_, i) => (
                <Fragment key={i}>
                  <p className="ml-8 rounded-xl bg-teal-100 p-3">{sample.yes}</p>
                  <p className="mr-8 rounded-xl bg-slate-100 p-3">{unchanged} {booked}</p>
                </Fragment>
              ))}
              {stopped && <>
                <p className="ml-8 rounded-xl bg-teal-100 p-3">STOP</p>
                <p className="mr-8 rounded-xl bg-slate-100 p-3">{stop}</p>
              </>}
            </div>
            {!stopped &&
              <div className="flex flex-wrap items-center gap-3">
                {step < 4 && <button className="rounded-lg bg-brand-600 px-4 py-3 font-semibold text-white"
                  onClick={() => setStep(step + 1)}>
                  {[request, sample.yes, 'Check the lost response', 'Check final delivery'][step]}
                </button>}
                {step === 3 && <button className="rounded-lg border px-3 py-2" onClick={() => setRepeat(n => n + 1)}>Confirm again</button>}
                {step === 1 && <button className="underline" onClick={() => setMorning(!morning)}>Change to {morning ? 'evening' : 'morning'}</button>}
                <button className="text-rose-700 underline" onClick={() => setStopped(true)}>Send STOP</button>
              </div>}
          </div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="mb-4 font-semibold">Courier timeline</h2>
          <ol className="space-y-4">
            {stages.map(([title, detail], i) => (
              <li key={title} className="flex gap-3">
                {i <= Math.max(1, step) ? <CheckCircle2 size={20} className="shrink-0 text-teal-700"/> : <Circle size={20} className="shrink-0 text-slate-300"/>}
                <div><p className="text-sm font-semibold">{title}</p>
                  {i <= Math.max(1, step) && <p className="text-sm text-slate-600">{detail}</p>}</div>
              </li>
            ))}
          </ol>
          <div role="status" className="mt-6 rounded-xl bg-slate-900 p-4 text-sm text-white">
            {stopped && 'STOP received · Opted out · '}{stopped && step < 2 ? '0 bookings' : step < 2 ? 'Waiting for confirmation' : (1 + repeat) + (repeat ? ' confirmations' : ' confirmation') + ' · 1 booking · ' + (step === 4 ? 1 : 0) + (step === 4 ? ' verified delivery' : ' verified deliveries')}
          </div>
        </section>
      </div>
      <p className="mt-5 text-sm text-slate-600">This guided example runs in your browser. The signed-in dashboard runs the replay against the application ledger and a simulated courier.</p>
    </main>
  );
}
