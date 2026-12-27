'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { MessageCircle, LayoutDashboard, Package, ArrowRight } from 'lucide-react';
import { Button, Card, Input } from '@/components/ui';
import { api } from '@/lib/api';

export default function Home() {
  const router = useRouter();
  const preview = process.env.NEXT_PUBLIC_DEMO_ONLY === 'true';
  const [awb, setAwb] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openChat() {
    if (busy || !awb.trim()) return;
    setBusy(true);
    setError(null);
    try {
      if (awb.includes('/chat/')) {
        const link = new URL(awb.trim(), window.location.origin);
        if (link.origin !== location.origin || !/^\/chat\/[a-zA-Z0-9_-]+$/.test(link.pathname) || !link.hash.startsWith('#access=')) {
          setError('Paste the complete link from your delivery team.');
          return;
        }
        window.location.assign(link.href);
        return;
      }
      if (!sessionStorage.getItem('opsKey')) {
        setError('Ask the delivery team for your private chat link.');
        return;
      }
      const conv = await api.startChat(awb.trim());
      router.push(`/chat/${conv.conversationId}`);
    } catch (e) {
      setError(
        String(e).includes('404')
          ? 'Check the tracking number in your order confirmation or ask the delivery team for a fresh link.'
          : 'Courier lookup is temporarily unavailable. Please try again in a moment.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center px-6 py-12">
      <div className="mb-10 text-center">
        <div className="mb-3 inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
          <span className="h-1.5 w-1.5 rounded-full bg-brand-500" /> Dellivery - NDR rescue pilot
        </div>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900">
          Give a failed delivery a second chance
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-slate-600">
          Reschedule a delivery, correct an address or switch to online payment. Track each courier update through to delivery.
        </p>
        <Link href="/demo" className="mt-6 inline-flex items-center gap-2 rounded-xl bg-brand-600 px-6 py-3 font-semibold text-white shadow-sm hover:bg-brand-700">
          Try the 60-second demo <ArrowRight size={17}/>
        </Link>
        <p className="mt-2 text-xs text-slate-500">Sample shipment · No sign-in required</p>
      </div>

      {!preview && <div className="grid w-full gap-5 md:grid-cols-2">
        <Card className="flex flex-col p-6">
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-wa/15 text-wa-dark">
            <MessageCircle size={20} />
          </div>
          <h2 className="text-lg font-semibold">Customer chat</h2>
          <p className="mt-1 mb-4 flex-1 text-sm text-slate-600">
            Paste the private link from your delivery team. Signed-in operators can also enter a tracking number (AWB).
          </p>
          <div className="flex gap-2">
            <Input
              aria-label="Delivery link or tracking number"
              placeholder="Paste delivery link"
              value={awb}
              onChange={(e) => setAwb(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && awb.trim() && openChat()}
            />
            <Button onClick={openChat} disabled={busy || !awb.trim()}>
              {busy ? 'Opening…' : 'Chat'} <ArrowRight size={15} />
            </Button>
          </div>
          {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
        </Card>

        <a href="/ops" className="group">
          <Card className="flex h-full flex-col p-6 transition group-hover:border-brand-300">
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
              <LayoutDashboard size={20} />
            </div>
            <h2 className="text-lg font-semibold">Ops console</h2>
            <p className="mt-1 flex-1 text-sm text-slate-600">
              Live list of every NDR conversation, metrics, human takeover, per-shipment
              timelines and TMS write-back status. Built for the 40-person NDR desk.
            </p>
            <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600">
              Open console <ArrowRight size={15} className="transition group-hover:translate-x-0.5" />
            </span>
          </Card>
        </a>
      </div>}
      <p className="mt-8 flex items-center gap-2 text-xs text-slate-600">
        <Package size={14} /> {preview ? 'Demo mode · Runs entirely in this browser' : 'Sandbox pilot · Use test shipments only'}
      </p>
    </main>
  );
}
