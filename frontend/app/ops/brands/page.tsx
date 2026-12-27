'use client';

import { useContext } from 'react';
import { ReviewerContext } from '@/lib/ops-role';

import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { Badge, Button, Card, CardHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import type { BrandDto } from '@/lib/types';
import { cn } from '@/lib/utils';

const ALL_ACTIONS = ['RESCHEDULE_DELIVERY', 'UPDATE_ADDRESS', 'SWITCH_TO_PREPAID', 'CONFIRM_RTO'];
const ALL_LANGS = ['en', 'hi', 'hinglish', 'ta'];

/** Brand configuration (G2): tone, languages, allowed actions, reminder delay. */
export default function BrandsPage() {
  const reviewer = useContext(ReviewerContext);
  const [brands, setBrands] = useState<BrandDto[] | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api.brands().then(setBrands).catch(() => setBrands([]));
  }, []);

  async function save(brand: BrandDto, changes: Partial<BrandDto>) {
    setSaving(brand.id);
    setNotice(null);
    try {
      const updated = await api.updateBrand(brand.id, changes) as BrandDto;
      setBrands(prev => prev?.map(b => b.id === brand.id ? updated : b) ?? null);
      setNotice(brand.name + ' preferences saved.');
    } catch {
      setNotice('Could not save preferences. Check your connection and try again.');
    } finally {
      setSaving(null);
    }
  }

  function toggle(brand: BrandDto, field: 'allowedActions' | 'languages', value: string) {
    const next = brand[field].includes(value)
      ? brand[field].filter(v => v !== value)
      : [...brand[field], value];
    return save(brand, { [field]: next });
  }

  if (brands === null)
    return (
      <div className="flex h-96 items-center justify-center gap-2 text-slate-500">
        <Spinner /> <span className="text-sm">Loading brands…</span>
      </div>
    );

  return (
    <fieldset disabled={reviewer} className="min-w-0 p-8">
      {reviewer && <p className="text-sm font-semibold text-brand-700">Read-only for reviewers</p>}
      <h1 className="text-xl font-bold text-slate-900">Brand configuration</h1>
      <p className="mb-6 text-sm text-slate-500">
        Reply languages and actions apply on the next turn. Tamil includes Romanized Tamil.
        If the customer’s language is disabled, the assistant uses the previous allowed language,
        then English or the first enabled option. STOP always works.
      </p>
      {notice && (
        <div role="status" className="mb-4 rounded-lg border bg-white px-4 py-2 text-sm text-slate-800">
          {notice}
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        {brands.map((b) => (
          <Card key={b.id}>
            <CardHeader
              title={b.name}
              subtitle="Customer chat policy"
              right={
                saving === b.id ? <Spinner className="h-3.5 w-3.5" /> : <Save size={14} className="text-slate-300" />
              }
            />
            <fieldset disabled={!!saving} className="min-w-0 space-y-4 p-5 disabled:opacity-75">
              <label className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-slate-700">
                Greeting and reminder style
                <select value={b.tone} onChange={e => save(b, { tone: e.target.value })}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1.5">
                  <option value="friendly_professional">Friendly</option>
                  <option value="formal">Formal</option>
                  <option value="concise">Concise</option>
                </select>
              </label>
              <div>
                <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">
                  Allowed actions
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_ACTIONS.map((a) => (
                    <button key={a} onClick={() => toggle(b, 'allowedActions', a)}>
                      <Badge
                        className={cn(
                          'cursor-pointer transition',
                          b.allowedActions.includes(a)
                            ? 'bg-emerald-100 text-emerald-800 ring-1 ring-emerald-300'
                            : 'bg-slate-100 text-slate-400 line-through',
                        )}
                      >
                        {a.replaceAll('_', ' ').toLowerCase()}
                      </Badge>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">
                  Supported languages
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_LANGS.map((l) => (
                    <button key={l} disabled={b.languages.length === 1 && b.languages.includes(l)}
                      aria-pressed={b.languages.includes(l)} onClick={() => toggle(b, 'languages', l)}>
                      <Badge
                        className={cn(
                          'cursor-pointer transition',
                          b.languages.includes(l)
                            ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-200'
                            : 'bg-slate-100 text-slate-400',
                        )}
                      >
                        {({ en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' } as Record<string, string>)[l]}
                      </Badge>
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={b.maxReminders > 0}
                  onChange={e => save(b, { maxReminders: e.target.checked ? 1 : 0 })} />
                Send one reminder if the customer is silent
              </label>
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
                  Reminder delay
                </p>
                <div className="flex gap-1">
                  {[5, 30, 240].map((m) => (
                    <button
                      key={m}
                      disabled={b.maxReminders === 0}
                      onClick={() => save(b, { reminderDelayMinutes: m })}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-xs font-medium transition',
                        b.reminderDelayMinutes === m
                          ? 'bg-slate-800 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200',
                      )}
                    >
                      {m < 60 ? `${m}m` : `${m / 60}h`}
                    </button>
                  ))}
                </div>
              </div>
            </fieldset>
          </Card>
        ))}
      </div>
    </fieldset>
  );
}
