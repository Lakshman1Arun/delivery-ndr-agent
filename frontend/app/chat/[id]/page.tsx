'use client';

import { use, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { Check, CheckCheck, Lock, Send } from 'lucide-react';
import { api } from '@/lib/api';
import { VoiceCall } from '@/components/voice-call';
import type { VoiceOffer, ChatMessage } from '@/lib/types';
import { clock, cn, REASON_LABELS } from '@/lib/utils';

/**
 * Simulated WhatsApp-style customer channel (M3). The customer is the phone
 * user: their messages are green bubbles on the right; the agent replies on
 * the left. All replies come from the live backend - nothing is hardcoded.
 */
export default function ChatPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [inCall, setInCall] = useState(false);
  const [offer, setOffer] = useState<VoiceOffer | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState('');
  const [language, setLanguage] = useState<string | null>(null);
  const [reason, setReason] = useState<string>('');
  const [brand, setBrand] = useState<string>('');
  const [confirmLabel, changeLabel] = ({
    hi: ['पुष्टि करें', 'बदलें'], hinglish: ['Confirm karein', 'Badlein'],
    ta: ['உறுதிசெய்', 'மாற்று'], tanglish: ['Confirm pannunga', 'Maathunga'],
  } as Record<string, [string, string]>)[language ?? 'en'] ?? ['Confirm', 'Change'];
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (sending || inCall) return;
    const access = new URLSearchParams(location.hash.slice(1)).get('access');
    if (access) {
      sessionStorage.setItem('chat:' + id, access);
      history.replaceState(history.state, '', location.pathname);
    }
    let active = true;
    const refresh = () => api
      .getConversation(id)
      .then((c) => {
        if (!active) return;
        setMessages(previous => previous.at(-1)?.id === c.messages.at(-1)?.id ? previous : c.messages);
        setLoadError(null);
        setStatus(c.status);
        setOffer(c.voice ?? null);
        setLanguage(c.language);
        setReason(c.ndrReason ?? '');
        setBrand(c.brand ?? '');
      })
      .catch((e) => {
        if (active) setLoadError(String(e).includes('401')
          ? 'This chat needs a valid delivery link. Request a new one from the delivery team.'
          : 'Refreshing your conversation. Please wait before sending again.');
      });
    void refresh();
    const timer = setInterval(refresh, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, sending, inCall]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  async function send(override?: string) {
    const text = override ?? input.trim();
    if (!text || sending) return;
    if (!override) setInput('');
    setMessages((m) => [
      ...m,
      { id: `local-${Date.now()}`, role: 'CUSTOMER', text, createdAt: new Date().toISOString() },
    ]);
    setSending(true);
    try {
      const res = await api.sendCustomerMessage(id, text);
      setMessages((m) => [...m, ...(res.messages as ChatMessage[])]);
      // Polling resumes after send and retries the read independently.
      setStatus('');
    } catch {
      setLoadError('Checking whether your message arrived. Please wait before sending again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-200 p-4">
      <div className="flex h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        {/* header */}
        <div className="flex items-center gap-3 bg-wa-dark px-4 py-3 text-white">
          <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-sm font-bold">
            {brand ? brand[0] : 'D'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{brand || 'Dellivery'} delivery assistant</p>
            <p className="text-[11px] text-white/70">
              {status === 'RESOLVED' ? 'Request completed' :
                status === 'OPTED_OUT' ? 'Messaging stopped' :
                status === 'HUMAN_TAKEOVER'
                ? 'With the delivery desk. Replies may take longer.'
                : status === 'AWAITING_CONFIRMATION' ? 'Waiting for your approval' : 'Online'}
            </p>
          </div>
          <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-medium">
            {reason ? (REASON_LABELS[reason] ?? reason) : 'NDR'}
          </span>
        </div>

        {(inCall || (status === 'AWAITING_CUSTOMER' && !sending && !loadError)) &&
          <VoiceCall key={id} id={id} offer={offer} onActive={setInCall} />}
        {/* messages */}
        <div
          className="scroll-thin flex-1 space-y-2 overflow-y-auto px-3 py-4"
          style={{ backgroundColor: 'var(--color-wa-chat)' }}
        >
          <div className="mx-auto mb-3 w-fit rounded-lg bg-amber-100/90 px-3 py-1.5 text-center text-[11px] text-amber-900 shadow-sm">
            Simulated customer channel - replies are generated by the Dellivery AI agent.
          </div>
          {messages.map((m) => {
            const mine = m.role === 'CUSTOMER';
            if (m.role === 'SYSTEM') {
              return (
                <div key={m.id} className="mx-auto w-fit rounded-lg bg-rose-100 px-3 py-1.5 text-center text-[11px] text-rose-800">
                  {m.text}
                </div>
              );
            }
            return (
              <div key={m.id} className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
                <div
                  className={cn(
                    'max-w-[80%] rounded-2xl px-3 py-2 text-sm leading-snug shadow-sm',
                    mine
                      ? 'rounded-br-md bg-wa text-white'
                      : m.role === 'OPERATOR'
                        ? 'rounded-bl-md bg-violet-100 text-slate-800'
                        : 'rounded-bl-md bg-white text-slate-800',
                  )}
                >
                  {m.role === 'OPERATOR' && (
                    <p className="mb-0.5 text-[10px] font-semibold uppercase text-violet-600">
                      human agent
                    </p>
                  )}
                  <p className="whitespace-pre-wrap">{m.text}</p>
                  <p
                    className={cn(
                      'mt-1 flex items-center justify-end gap-1 text-[10px]',
                      mine ? 'text-white/70' : 'text-slate-400',
                    )}
                  >
                    {clock(m.createdAt)}
                    {mine && <CheckCheck size={12} className="text-white/80" />}
                  </p>
                </div>
              </div>
            );
          })}
          {sending && (
            <div className="flex justify-start">
              <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-md bg-white px-4 py-3 shadow-sm">
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
                <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
              </div>
            </div>
          )}
          <div ref={bottomRef} />
          {loadError && (
            <div className="mx-auto w-fit rounded-lg bg-rose-100 px-3 py-1.5 text-xs text-rose-800">
              {loadError}
            </div>
          )}
        </div>

        {/* composer */}
        {!inCall && <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-slate-50 px-3 py-2.5">
          {['OPTED_OUT', 'RESOLVED', 'RTO_CONFIRMED', 'CLOSED', 'ABUSIVE'].includes(status) ? (
            <div className="flex w-full items-center justify-center gap-1.5 py-1.5 text-xs text-slate-500">
              {status !== 'OPTED_OUT' && (
                <button disabled={sending || !!loadError} className="font-semibold underline" onClick={() => send('STOP')}>Opt out (STOP)</button>
              )}
              <Lock size={13} /> Conversation closed ({status.replace(/_/g, ' ').toLowerCase()})
            </div>
          ) : (
            <>
              {status === 'AWAITING_CONFIRMATION' && !input.trim() && (
                <div className="flex w-full gap-2 pb-1">
                  <button
                    disabled={sending || !!loadError}
                    onClick={() => send('yes')}
                    className="flex-1 rounded-full bg-wa px-4 py-2 text-sm font-semibold text-white shadow transition hover:bg-wa-dark disabled:opacity-50"
                  >
                    {confirmLabel}
                  </button>
                  <button
                    disabled={sending || !!loadError}
                    onClick={() => send('no')}
                    className="flex-1 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    {changeLabel}
                  </button>
                </div>
              )}
              <input
                className="min-w-0 flex-1 rounded-full border border-slate-200 bg-white px-4 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-wa"
                aria-label="Customer message"
                placeholder="Type as the customer - any language"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && send()}
                disabled={sending || !!loadError}
              />
              <button
                className="flex h-10 w-10 items-center justify-center rounded-full bg-wa text-white shadow transition hover:bg-wa-dark disabled:opacity-50"
                onClick={() => send()}
                disabled={sending || !!loadError || !input.trim()}
                aria-label="Send"
              >
                <Send size={17} />
              </button>
            </>
          )}
        </div>}
      </div>
      {language && (
        <span className="fixed bottom-2 right-3 rounded bg-slate-800/70 px-2 py-0.5 text-[10px] text-white">
          detected: {language}
        </span>
      )}
    </main>
  );
}
