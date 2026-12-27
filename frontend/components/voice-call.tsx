'use client';

import { useEffect, useRef, useState } from 'react';
import { Phone, PhoneOff, Volume2 } from 'lucide-react';
import { api } from '@/lib/api';
import type { VoiceOffer } from '@/lib/types';

const labels = {
  en: ['Answer', 'Decline', 'Morning', 'Afternoon', 'Evening', 'Back to chat', 'Listen'],
  hi: ['उठाएँ', 'अस्वीकार करें', 'सुबह', 'दोपहर', 'शाम', 'चैट पर लौटें', 'सुनें'],
  ta: ['ஏற்கவும்', 'நிராகரி', 'காலை', 'மதியம்', 'மாலை', 'உரையாடலுக்குத் திரும்பு', 'கேளுங்கள்'],
};

export function VoiceCall({ id, offer, send }: {
  id: string; offer: VoiceOffer | null; send: (text: string) => void;
}) {
  const [current, setCurrent] = useState<VoiceOffer | null>(null);
  const [phase, setPhase] = useState<'ring' | 'loading' | 'active' | 'done'>('ring');
  const [note, setNote] = useState('');
  const player = useRef<HTMLAudioElement>(null);
  const active = useRef(false);
  const clip = useRef<string | null>(null);

  function silence() {
    player.current?.pause();
    window.speechSynthesis?.cancel();
  }
  useEffect(() => {
    active.current = true;
    const audio = player.current;
    return () => { active.current = false; audio?.pause(); window.speechSynthesis?.cancel(); };
  }, []);

  const call = current ?? offer;
  if (!call || phase === 'done') return null;
  const [answer, decline, ...options] = labels[call.lang];
  const locale = call.lang + '-IN';
  function speak(data: VoiceOffer) {
    silence();
    if (clip.current && player.current) {
      player.current.src = 'data:audio/wav;base64,' + clip.current;
      player.current.play().catch(() => setNote('Tap the speaker to play audio.'));
      return;
    }
    if (!window.speechSynthesis) { setNote('Audio unavailable. Use the options below.'); return; }
    const speech = new SpeechSynthesisUtterance(data.script);
    speech.lang = locale;
    speech.onerror = () => { if (active.current) setNote('Audio unavailable. Use the options below.'); };
    window.speechSynthesis.speak(speech);
  }

  async function respond(action: 'answer' | 'decline', data: VoiceOffer) {
    setCurrent(data);
    setPhase('loading');
    try {
      const result = await api.callResponse(id, action);
      if (!active.current) return;
      if (action === 'decline') { setPhase('done'); return; }
      clip.current = result.audio;
      setPhase('active');
      speak(data);
    } catch {
      if (active.current) { setCurrent(null); setPhase('ring'); setNote('Call unavailable. Check the chat.'); }
    }
  }

  function finish(text?: string) {
    silence();
    setPhase('done');
    if (text) send(text);
  }

  return (
    <section aria-label="Delivery call" className="max-h-[54vh] shrink-0 overflow-y-auto bg-teal-950 p-4 text-center text-sm text-white">
      <audio ref={player} />
      <p role="status" className="flex items-center justify-center gap-2 font-semibold">
        <Phone size={18} className={phase === 'ring' ? 'animate-pulse' : ''}/>
        {phase === 'ring' ? 'Incoming delivery call' : phase === 'loading' ? 'Connecting…' : 'Delivery desk · Voice'}
      </p>
      {phase === 'ring' && <div className="mt-3 flex justify-center gap-4">
        <button className="rounded-full bg-rose-700 px-5 py-2" onClick={() => respond('decline', call)}>{decline}</button>
        <button className="rounded-full bg-teal-300 px-5 py-2 font-semibold text-teal-950" onClick={() => respond('answer', call)}>{answer}</button>
      </div>}
      {phase === 'active' && <>
        <p className="mt-2 text-teal-50">{call.script}</p>
        <button onClick={() => speak(call)} className="inline-flex items-center gap-2 p-2 text-teal-200"><Volume2 size={15}/>{options[4]}</button>
        <p className="font-semibold">{new Date(call.date + 'T12:00:00+05:30').toLocaleDateString(locale, {
          weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata',
        })} · IST</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {options.slice(0,3).map((slot,i) => <button key={slot} onClick={() => finish(call.date + ' ' + slot)}
            className="rounded-lg bg-white px-3 py-2 font-semibold text-teal-950">{i+1} · {slot}</button>)}
        </div>
        <button onClick={() => finish()} className="mt-2 inline-flex items-center gap-2 rounded-full bg-rose-700 px-4 py-2"><PhoneOff size={14}/>{options[3]}</button>
      </>}
      {note && <p className="mt-2 text-xs">{note}</p>}
    </section>
  );
}
