'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Activity, LayoutDashboard, MessageSquare, Package, RefreshCw, Settings2, Truck } from 'lucide-react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export default function OpsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const [authenticated, setAuthenticated] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setAuthenticated(!!sessionStorage.getItem('opsKey'));
    const expire = () => setAuthenticated(false);
    window.addEventListener('ops-unauthorized', expire);
    return () => window.removeEventListener('ops-unauthorized', expire);
  }, []);

  const reviewer = (
    <Link href="/review" className="rounded-lg bg-brand-600 px-4 py-3 text-center font-semibold text-white hover:bg-brand-700">
      Continue as Reviewer
    </Link>
  );

  if (process.env.NEXT_PUBLIC_DEMO_ONLY === 'true') {
    return <main className="grid max-w-sm gap-4 p-8">{reviewer}The live console needs an API connection. <Link className="underline" href="/demo">Try the demo</Link></main>;
  }

  if (!authenticated) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50">
        <form className="mx-4 grid max-w-sm gap-4 rounded-xl border bg-white p-7" onSubmit={async event => {
          event.preventDefault();
          const key = new FormData(event.currentTarget).get('key');
          sessionStorage.setItem('opsKey', String(key).trim());
          try {
            await api.brands();
            setAuthenticated(true);
            setError('');
          } catch {
            sessionStorage.removeItem('opsKey');
            setError('Sign-in failed. Check the operator key and server connection.');
          }
        }}>
          <h1 className="text-xl font-bold">Operations sign-in</h1>
          <p className="text-sm text-slate-600">Explore sample shipments, take over a chat and replay a booking. No key required.</p>
          {reviewer}
          <label htmlFor="operator-key" className="border-t pt-4 text-sm font-semibold">Live operator access</label>
          <input id="operator-key" type="password" name="key" aria-label="Operator key" placeholder="Operator key" required className="rounded border p-3" />
          {error && <p role="alert">{error}</p>}
          <button className="rounded border p-3 font-semibold">Sign in</button>
        </form>
      </main>
    );
  }

  const nav = [
    { href: '/ops', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/ops/shipments', label: 'Shipments', icon: Package },
    { href: '/ops/brands', label: 'Brands', icon: Settings2 },
  ];

  async function syncNow() {
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await api.syncNdr(count => setSyncNote(`Checking courier feed · ${count} events read`));
      window.dispatchEvent(new Event('ndr-synced'));
      setSyncNote(`${res.processed} new NDR${res.processed === 1 ? '' : 's'} processed`);
    } catch (e) {
      setSyncNote(`Sync failed: ${String(e).slice(0, 80)}`);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      {/* sidebar */}
      <aside className="md:fixed md:inset-y-0 md:left-0 z-20 flex md:w-60 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white">
            <Truck size={18} />
          </div>
          <div>
            <p className="text-sm font-bold leading-tight text-slate-900">Dellivery</p>
            <p className="text-[11px] text-slate-500">NDR Rescue Ops</p>
          </div>
        </div>

        <button className="px-5 py-2 text-left text-sm" onClick={() => {
          sessionStorage.removeItem('opsKey');
          setAuthenticated(false);
        }}>Sign out</button>
        <nav className="flex flex-wrap md:block md:flex-1 px-2">
          {nav.map(({ href, label, icon: Icon }) => {
            const active = href === '/ops' ? pathname === '/ops' : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition',
                  active
                    ? 'bg-brand-50 text-brand-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
                )}
              >
                <Icon size={17} />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-slate-100 p-3">
          <button
            onClick={syncNow}
            disabled={syncing}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
            {syncing ? 'Syncing TMS…' : 'Sync NDRs from TMS'}
          </button>
          {syncNote && <p className="mt-1.5 text-center text-[11px] text-slate-500">{syncNote}</p>}
          <Link
            href="/"
            className="mt-2 flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] text-slate-400 hover:text-slate-600"
          >
            <MessageSquare size={12} /> Customer chat demo
          </Link>
        </div>
      </aside>

      <main className="md:ml-60 min-w-0 flex-1 bg-slate-50">{children}</main>
    </div>
  );
}
