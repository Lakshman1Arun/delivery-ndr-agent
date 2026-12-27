'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, Phone, PhoneOff, Volume2 } from 'lucide-react';
import { speakLocal, listenForChoice } from '@/lib/call-speech';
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
  const [listening, setListening] = useState(false);
  const [level, setLevel] = useState<number | null>(null);
  const [offerBrowser, setOfferBrowser] = useState(false);
  const stopSpeech = useRef<(() => void) | null>(null);
  const stopMic = useRef<(() => void) | null>(null);
  const playback = useRef(0);
  const clip = useRef<ReturnType<typeof api.callAudio> | null>(null);

  function silence() {
    playback.current++;
    stopSpeech.current?.();
    stopSpeech.current = null;
    stopMic.current?.();
    stopMic.current = null;
    player.current?.pause();
  }
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; silence(); };
  }, []);

  const call = current ?? offer;
  if (!call) return null;
  if (phase === 'done') return note ? (
    <p role="status" className="bg-teal-950 px-4 py-2 text-center text-sm text-white">{note}</p>
  ) : null;
  const [answer, decline, ...options] = labels[call.lang];
  const locale = call.lang + '-IN';
  const evening = call.date + ' ' + options[2];

  async function speak(data: VoiceOffer) {
    silence();
    setListening(false);
    setNote('');
    const turn = playback.current;
    const audio = player.current;
    if (!audio) return;
    audio.src = '/speech/' + data.lang + '.mp3';
    try {
      await audio.play();
      return;
    } catch (err) {
      if (turn !== playback.current) return;
      if ((err as Error).name === 'NotAllowedError') {
        setNote('Tap Listen to enable sound.');
        return;
      }
    }
    stopSpeech.current = speakLocal(data.script, data.lang, async () => {
      if (turn !== playback.current) return;
      setNote('Loading backup voice…');
      const result = await (clip.current ??= api.callAudio(id)).catch(() => null);
      if (turn !== playback.current || !player.current) return;
      if (!result?.audio) {
        clip.current = null;
        setNote('Audio unavailable. You can still speak or choose a time.');
        return;
      }
      setNote('');
      player.current.src = 'data:audio/wav;base64,' + result.audio;
      player.current.play().catch(() => {
        if (turn === playback.current) setNote('Tap the speaker to play audio.');
      });
    });
  }

  async function listen(mode: 'offline' | 'browser') {
    silence();
    setNote('');
    setLevel(null);
    setOfferBrowser(false);
    setListening(!listening);
    if (listening) return;
    const turn = playback.current;
    function respondToSpeech(choice: string) {
      if (turn !== playback.current) return;
      setListening(false);
      if (choice === 'stop') return finish('STOP');
      if (choice === 'yes') return finish(evening);
      if (choice === 'no') return finish(undefined, 'Heard “No”. Your delivery is unchanged.');
      if (choice === 'denied') return setNote('Allow microphone access in the site settings, then tap Speak again.');
      if (choice === 'missing') return setNote('No microphone found. Connect one and try again.');
      if (mode === 'offline' && call?.lang === 'en' &&
          ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)) setOfferBrowser(true);
      if (choice === 'quiet') return setNote('The microphone was quiet. Check mute or move closer, then tap Speak.');
      if (choice === 'unknown') return setNote('I couldn’t tell which answer you gave. Tap Speak to retry or choose below.');
      setNote(mode === 'browser'
        ? 'Browser recognition unavailable. Try offline English or choose below.'
        : 'Offline recognition unavailable. Choose below.');
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setListening(false);
      return setNote('Open this page using HTTPS or localhost to enable your microphone.');
    }
    if (mode === 'browser') {
      setNote('Preparing microphone… Allow access if prompted.');
      stopMic.current = listenForChoice(locale, respondToSpeech, () => setNote('Listening now. Say yes, no, or STOP.'));
      return;
    }
    try {
      setNote('Preparing microphone… Allow access if prompted.');
      const offline = await import('@/lib/offline-commands');
      if (turn !== playback.current) return;
      stopMic.current = offline.listen(() => {
        setLevel(0);
        setNote('Listening now. Say yes, no or STOP.');
      }, respondToSpeech, setLevel);
    } catch { respondToSpeech('unavailable'); }
  }

  async function respond(action: 'answer' | 'decline', data: VoiceOffer) {
    setCurrent(data);
    setPhase('loading');
    if (action === 'answer' && player.current) {
      player.current.src = '/speech/' + data.lang + '.mp3';
      player.current.load();
    }
    try {
      await api.callResponse(id, action);
      if (!active.current) return;
      if (action === 'decline') { setPhase('done'); return; }
      setPhase('active');
      void import('@/lib/offline-commands').then(m => m.prepare()).catch(() => {});
      speak(data);
    } catch {
      if (active.current) { setCurrent(null); setPhase('ring'); setNote('Call unavailable. Check the chat.'); }
    }
  }

  function finish(text?: string, message = '') {
    silence();
    setNote(message);
    setPhase('done');
    if (text) send(text);
  }

  return (
    <section aria-label="Delivery call" className="max-h-[54vh] shrink-0 overflow-y-auto bg-teal-950 p-4 text-center text-sm text-white">
      <audio ref={player} preload="auto" />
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
          <button onClick={() => listen(call.lang === 'en' ? 'offline' : 'browser')} aria-pressed={listening} className="inline-flex items-center gap-1 rounded-full bg-teal-300 px-4 py-2 font-bold text-teal-950">
            <Mic size={15}/>{listening ? 'Cancel mic' : { en: 'Speak', hi: 'बोलें', ta: 'பேசவும்' }[call.lang]}
          </button>
          <button onClick={() => finish(evening)} className="rounded-full border px-3 py-2">{{ en: 'Yes', hi: 'हाँ', ta: 'ஆம்' }[call.lang]}</button>
          <button onClick={() => finish()} className="rounded-full border px-3 py-2">{{ en: 'No', hi: 'नहीं', ta: 'இல்லை' }[call.lang]}</button>
        </div>
        {listening && level !== null && (
          <div role="meter" aria-label="Microphone level" aria-valuenow={level} className="mx-auto mt-2 h-2 w-48 overflow-hidden rounded bg-teal-800">
            <div className="h-full bg-teal-200 transition-all" style={{ width: level + '%' }} />
          </div>
        )}
        {call.lang !== 'en' && !listening && <button className="mt-2 underline" onClick={() => listen('offline')}>Speak English offline</button>}
        {note && <p role="status" className="mt-2 text-sm font-semibold text-amber-200">{note}</p>}
        {offerBrowser && <button className="mt-2 underline" onClick={() => listen('browser')}>Try browser recognition (may send audio online)</button>}
        <p className="mt-2 text-xs text-teal-100">{call.lang === 'en' ? 'Speak uses offline English by default.' : 'Your browser may use online recognition for Hindi or Tamil.'} Say only yes, no or STOP.</p>
        <div className="mt-2 flex flex-wrap justify-center gap-2">
          {options.slice(0,3).map((slot,i) => <button key={slot} onClick={() => finish(call.date + ' ' + slot)}
            className="rounded-lg bg-white px-3 py-2 font-semibold text-teal-950">{i+1} · {slot}</button>)}
        </div>
        <button onClick={() => finish()} className="mt-2 inline-flex items-center gap-2 rounded-full bg-rose-700 px-4 py-2"><PhoneOff size={14}/>{options[3]}</button>
      </>}
      {phase !== 'active' && note && <p role="status" className="mt-2 text-xs">{note}</p>}
    </section>
  );
}
