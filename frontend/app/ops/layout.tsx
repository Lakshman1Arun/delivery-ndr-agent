'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Activity, LayoutDashboard, MessageSquare, Package, RefreshCw, Settings2, Truck } from 'lucide-react';
import { ReviewerContext } from '@/lib/ops-role';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

export default function OpsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const [role, setRole] = useState<'operator' | 'reviewer' | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const expire = () => setRole(null);
    window.addEventListener('ops-unauthorized', expire);
    if (sessionStorage.getItem('opsKey')) {
      api.session().then(session => { if (active) setRole(session.role); })
        .catch(() => { if (active) setError('Please sign in again.'); })
        .finally(() => { if (active) setChecking(false); });
    } else setChecking(false);
    return () => { active = false; window.removeEventListener('ops-unauthorized', expire); };
  }, []);

  if (process.env.NEXT_PUBLIC_DEMO_ONLY === 'true') {
    return <main className="grid max-w-sm gap-4 p-8">The live console needs an API connection. <Link className="underline" href="/demo">Try the demo</Link></main>;
  }

  if (!role) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50">
        <form className="mx-4 grid max-w-sm gap-4 rounded-xl border bg-white p-7" onSubmit={async event => {
          event.preventDefault();
          const key = new FormData(event.currentTarget).get('key');
          sessionStorage.setItem('opsKey', String(key).trim());
          setChecking(true);
          try {
            setRole((await api.session()).role);
            setError('');
          } catch {
            sessionStorage.removeItem('opsKey');
            setError('Sign-in failed. Check the access key and server connection.');
          } finally {
            setChecking(false);
          }
        }}>
          <h1 className="text-xl font-bold">Operations sign-in</h1>
          <p className="text-sm text-slate-600">Use the reviewer key from the submission to explore the live dashboard and create a test delivery.</p>
          <label htmlFor="operator-key" className="text-sm font-semibold">Reviewer or operator key</label>
          <input id="operator-key" type="password" name="key" placeholder="Paste your access key" required className="min-w-0 rounded border p-3" />
          {error && <p role="alert">{error}</p>}
          <button disabled={checking} className="rounded bg-brand-600 p-3 font-semibold text-white disabled:opacity-60">{checking ? 'Connecting…' : 'Sign in'}</button>
          <Link href="/demo" className="text-center text-brand-700 underline">Try the guided demo without a key</Link>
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

        {role === 'reviewer' && <p className="mx-4 rounded-lg bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-900">Reviewer · Live sandbox</p>}
        <button className="px-5 py-2 text-left text-sm" onClick={() => {
          sessionStorage.removeItem('opsKey');
          setRole(null);
          setSyncNote(null);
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
          {role === 'operator' && <button
            onClick={syncNow}
            disabled={syncing}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
            {syncing ? 'Syncing TMS…' : 'Sync NDRs from TMS'}
          </button>}
          {syncNote && <p className="mt-1.5 text-center text-[11px] text-slate-500">{syncNote}</p>}
          <Link
            href="/"
            className="mt-2 flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] text-slate-400 hover:text-slate-600"
          >
            <MessageSquare size={12} /> Customer chat demo
          </Link>
        </div>
      </aside>

      <main className="md:ml-60 min-w-0 flex-1 bg-slate-50"><ReviewerContext.Provider value={role === 'reviewer'}>{children}</ReviewerContext.Provider></main>
    </div>
  );
}
