'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, Phone, PhoneOff, Volume2 } from 'lucide-react';
import { speakLocal, listenForChoice } from '@/lib/call-speech';
import { api } from '@/lib/api';
import type { AnsweredCall, VoiceLine, VoiceOffer, VoiceSlot } from '@/lib/types';

const labels = {
  en: ['Answer', 'Decline', 'Yes', 'No', 'Morning', 'Afternoon', 'Evening'],
  hi: ['उठाएँ', 'अस्वीकार करें', 'हाँ', 'नहीं', 'सुबह', 'दोपहर', 'शाम'],
  ta: ['ஏற்கவும்', 'நிராகரி', 'ஆம்', 'இல்லை', 'காலை', 'மதியம்', 'மாலை'],
};
const slots = ['morning', 'afternoon', 'evening'] as const;
type Phase = 'ring' | 'connecting' | 'speaking' | 'ready' | 'listening' | 'sending' | 'done';
type Question = { slot: VoiceSlot; confirm: boolean };
type Mode = 'offline' | 'browser';

export function VoiceCall({ id, offer, onActive }: {
  id: string; offer: VoiceOffer | null; onActive: (active: boolean) => void;
}) {
  const [phase, setPhase] = useState<Phase>('ring');
  const [caption, setCaption] = useState('');
  const [note, setNote] = useState('');
  const [level, setLevel] = useState<number | null>(null);
  const [question, setQuestion] = useState<Question>({ slot: 'evening', confirm: false });
  const [browserRetry, setBrowserRetry] = useState(false);
  const [useBrowser, setUseBrowser] = useState(false);
  const call = useRef<AnsweredCall | null>(null);
  const player = useRef<HTMLAudioElement>(null);
  const turn = useRef(0);
  const stop = useRef<(() => void) | null>(null);
  const mode = useRef<Mode>('offline');
  const sending = useRef(false);
  const retries = useRef(0);

  // Invalidate old callbacks before cancelling playback or recognition.
  function silence() {
    turn.current++;
    stop.current?.();
    stop.current = null;
    const audio = player.current;
    if (audio) {
      audio.onended = audio.onerror = null;
      audio.pause();
    }
  }
  useEffect(() => () => silence(), []);
  function end() {
    silence();
    setPhase('done');
    onActive(false);
  }

  function play(src: string, token: number) {
    return new Promise<boolean>(resolve => {
      const audio = player.current;
      if (!audio || token !== turn.current) return resolve(false);
      const timeout = setTimeout(() => finish(false), 15000);
      function finish(ok: boolean) {
        clearTimeout(timeout);
        if (audio && token === turn.current) {
          audio.onended = audio.onerror = null;
          audio.pause();
          stop.current = null;
        }
        resolve(ok);
      }
      stop.current = () => finish(false);
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.src = src;
      audio.play().catch(() => finish(false));
    });
  }

  async function speak(line: VoiceLine, token: number): Promise<boolean> {
    const data = call.current;
    if (!data || token !== turn.current) return false;
    const text = data.lines[line];
    setCaption(text);
    if (data.lang === 'en') {
      const date = new Date(data.date + 'T12:00:00Z');
      const weekday = date.getUTCDay();
      const clips = line === 'evening' ? ['offer-' + weekday, 'day-' + date.getUTCDate()]
        : line.startsWith('confirm_') ? [line.slice(8) + '-' + weekday] : [line];
      let ok = true;
      for (const clip of clips) {
        if (!await play('/speech/en/' + clip + '.mp3', token)) { ok = false; break; }
      }
      if (ok) return true;
    }
    if (token !== turn.current) return false;
    // Keep the microphone off until synthesis has actually finished.
    const local = await new Promise<boolean>(resolve => {
      const cancel = speakLocal(text, data.lang, () => resolve(false), () => resolve(true));
      stop.current = () => { cancel(); resolve(false); };
    });
    if (local || token !== turn.current) return local;
    setNote('Loading backup voice…');
    const clip = await api.callAudio(id, line).catch(() => null);
    if (token !== turn.current) return false;
    setNote('');
    return !!clip?.audio && play('data:audio/wav;base64,' + clip.audio, token);
  }

  async function finish(line: VoiceLine) {
    silence();
    setPhase('sending');
    setNote('');
    const token = turn.current;
    const played = await speak(line, token);
    if (token !== turn.current) return;
    if (played) end();
    else { setNote('Sound unavailable. Returning to chat…'); stop.current = delayEnd(); }
  }

  function delayEnd() {
    const timer = setTimeout(end, 4000);
    return () => clearTimeout(timer);
  }

  async function ask(q: Question, retry = false) {
    silence();
    setQuestion(q);
    setPhase('speaking');
    setNote('');
    setBrowserRetry(false);
    const token = turn.current;
    const line: VoiceLine = q.confirm ? `confirm_${q.slot}` : q.slot;
    const played = await speak(retry ? 'retry' : line, token);
    if (token !== turn.current) return;
    if (!played) {
      setPhase('ready');
      setNote('Sound unavailable. Replay the question or use the choices below.');
      return;
    }
    if (retry && call.current) setCaption(call.current.lines[line]);
    listen(q, mode.current);
  }

  async function listen(q: Question, engine: Mode) {
    silence();
    mode.current = engine;
    setLevel(null);
    setBrowserRetry(false);
    setPhase('listening');
    setNote('Preparing microphone… Allow access if prompted.');
    const token = turn.current;
    const ready = () => {
      if (token === turn.current) setNote('Listening now · Say yes, no or STOP');
    };
    function heard(choice: string) {
      if (token !== turn.current) return;
      if (choice === 'yes' || choice === 'no' || choice === 'stop') return void answer(q, choice);
      if (engine === 'browser' && call.current?.lang === 'en' && choice === 'unavailable') {
        return void listen(q, 'offline');
      }
      if ((choice === 'quiet' || choice === 'unknown') && retries.current++ === 0) return void ask(q, true);
      setPhase('ready');
      setBrowserRetry(engine === 'offline' && call.current?.lang === 'en' &&
        ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window));
      setNote(choice === 'denied' ? 'Allow microphone access, then tap Speak.'
        : choice === 'quiet' ? 'The microphone was quiet. Check mute, then try again.'
        : choice === 'unknown' ? 'I couldn’t tell which answer you gave. Try again or choose below.'
        : 'Voice input unavailable. Try another input option below.');
    }
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) return heard('unavailable');
    if (engine === 'browser') {
      stop.current = listenForChoice(call.current!.lang + '-IN', heard, ready);
      return;
    }
    try {
      const offline = await import('@/lib/offline-commands');
      if (token === turn.current) stop.current = offline.listen(ready, heard, setLevel);
    } catch { heard('unavailable'); }
  }

  async function answer(q: Question, choice: 'yes' | 'no' | 'stop') {
    if (sending.current) return;
    silence();
    retries.current = 0;
    setNote('');
    if (!q.confirm && choice === 'no') {
      if (q.slot === 'afternoon') return finish('declined');
      return ask({ slot: q.slot === 'evening' ? 'morning' : 'afternoon', confirm: false });
    }
    sending.current = true;
    const token = turn.current;
    setPhase('sending');
    setCaption('One moment…');
    try {
      if (choice === 'stop') {
        await api.sendCustomerMessage(id, 'STOP');
        const chat = await api.getConversation(id);
        if (token === turn.current) await finish(chat.status === 'OPTED_OUT' ? 'stopped' : 'uncertain');
        return;
      }
      const action = !q.confirm ? 'propose' : choice === 'yes' ? 'confirm' : 'change';
      const waiting = action === 'confirm' && call.current?.lang === 'en' ? speak('waiting', token) : null;
      const [{ result }] = await Promise.all([api.callChoice(id, action, q.slot), waiting]);
      if (token !== turn.current) return;
      if (result === 'confirm') return ask({ ...q, confirm: true });
      await finish(result);
    } catch {
      if (token === turn.current) await finish('uncertain');
    } finally { sending.current = false; }
  }

  async function connect(action: 'answer' | 'decline') {
    const token = ++turn.current;
    setPhase('connecting');
    onActive(true);
    if (action === 'answer') {
      // Unlock audio on mobile in the tap handler before the network round trip.
      if (player.current) {
        player.current.src = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
        void player.current.play().catch(() => {});
      }
      void import('@/lib/offline-commands').then(m => m.prepare()).catch(() => {});
    }
    try {
      const result = await api.callResponse(id, action);
      if (token !== turn.current) return;
      if (!result.answered || !result.call) return end();
      call.current = result.call;
      mode.current = result.call.lang === 'en' && !useBrowser ? 'offline' : 'browser';
      await ask({ slot: 'evening', confirm: false });
    } catch { if (token === turn.current) end(); }
  }

  const data = call.current ?? offer;
  if (!data || phase === 'done') return null;
  const [pickup, decline, yes, no, ...times] = labels[data.lang];
  const interactive = phase === 'ready' || phase === 'listening' || phase === 'speaking';
  return (
    <section aria-label="Delivery call" className="max-h-[62vh] shrink-0 overflow-y-auto bg-teal-950 p-4 text-center text-sm text-white">
      <audio ref={player} playsInline />
      <p className="flex items-center justify-center gap-2 font-semibold">
        <Phone size={18} className={phase === 'ring' ? 'animate-pulse' : ''}/>
        {phase === 'ring' ? 'Incoming delivery call' : phase === 'connecting' ? 'Connecting…' : 'Delivery assistant'}
      </p>
      {phase === 'ring' ? <>
        <p className="mt-2 text-xs text-teal-100">Answer to enable hands-free replies after each question.
          {data.lang === 'en' ? ' English recognition runs offline by default.' : ' Your browser may process speech online.'}</p>
        {data.lang === 'en' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window) && (
          <label className="mt-2 flex items-center justify-center gap-2 text-xs text-teal-100">
            <input type="checkbox" checked={useBrowser} onChange={e => setUseBrowser(e.target.checked)} />
            Use browser recognition for this call (may send audio online)
          </label>
        )}
        <div className="mt-3 flex justify-center gap-4">
          <button className="rounded-full bg-rose-700 px-5 py-2" onClick={() => connect('decline')}>{decline}</button>
          <button className="rounded-full bg-teal-300 px-5 py-2 font-semibold text-teal-950" onClick={() => connect('answer')}>{pickup}</button>
        </div>
      </> : <>
        <p className="mt-3 text-base text-teal-50">{caption}</p>
        {note && <p role="status" className="mt-2 font-semibold text-amber-200">{note}</p>}
        {interactive && <>
          {phase === 'listening' && level !== null && <div role="meter" aria-label="Microphone level" aria-valuenow={level} className="mx-auto mt-2 h-2 w-48 overflow-hidden rounded bg-teal-800">
            <div className="h-full bg-teal-200 transition-all" style={{ width: level + '%' }}/>
          </div>}
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <button className="inline-flex items-center gap-1 rounded-full border px-3 py-2" onClick={() => ask(question)}><Volume2 size={15}/>Replay</button>
            <button className="inline-flex items-center gap-1 rounded-full bg-teal-300 px-4 py-2 font-bold text-teal-950"
              onClick={() => {
                if (phase === 'listening') { silence(); setPhase('ready'); setNote('Microphone paused.'); }
                else listen(question, mode.current);
              }}><Mic size={15}/>{phase === 'listening' ? 'Pause mic' : 'Speak'}</button>
            <button className="rounded-full border px-3 py-2" onClick={() => answer(question, 'yes')}>{yes}</button>
            <button className="rounded-full border px-3 py-2" onClick={() => answer(question, 'no')}>{no}</button>
          </div>
          {phase === 'ready' && data.lang !== 'en' && <button className="mt-2 underline" onClick={() => listen(question, 'offline')}>Speak English offline</button>}
          {browserRetry && <button className="mt-2 underline" onClick={() => listen(question, 'browser')}>Try browser recognition (may send audio online)</button>}
          {!question.confirm && <div className="mt-3 flex flex-wrap justify-center gap-2">
            {slots.map((slot,i) => <button key={slot} onClick={() => answer({ slot, confirm: false }, 'yes')}
              className="rounded-lg bg-white px-3 py-2 font-semibold text-teal-950">{times[i]}</button>)}
          </div>}
        </>}
        <button onClick={end} className="mt-3 inline-flex items-center gap-2 rounded-full bg-rose-700 px-4 py-2"><PhoneOff size={14}/>End call</button>
      </>}
    </section>
  );
}
