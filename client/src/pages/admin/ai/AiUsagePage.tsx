import { useState } from 'react';
import { ErrorState, PageHeader, Spinner } from '../../../components/ui';
import { useUi } from '../../../context/UiContext';
import { useFetch } from '../../../hooks/useFetch';
import { api, errorMessage } from '../../../services/api';

type Total = { calls: number; promptTokens: number; outputTokens: number; searches: number; costUsd: number; unpriced: string[] };
type ProviderUsage = { provider: string; name: string; models: string[]; calls: number; promptTokens: number; outputTokens: number; searches: number; costUsd: number | null; priceSet: boolean; freePlan: boolean };
type Price = { key: string; name: string; free: string; searchOnly: boolean; inputPerM: number | null; outputPerM: number | null; perSearch: number | null };
type View = { days: number; total: Total; providers: ProviderUsage[]; prices: Price[] };

const PERIODS = [
  [1, 'Last 24 hours'],
  [7, 'Last 7 days'],
  [30, 'Last 30 days'],
  [90, 'Last 90 days'],
] as const;

const num = (n: number) => n.toLocaleString('en-IN');
const usd = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '< $0.01' : `$${n.toFixed(2)}`);

// AI Usage: tokens in and out, web searches and an estimated cost per provider.
export default function AiUsagePage() {
  const { toast } = useUi();
  const [days, setDays] = useState(7);
  const view = useFetch(() => api.get<View>(`/admin/ai/usage?days=${days}`), [days]);
  const [busy, setBusy] = useState('');

  if (view.loading && !view.data) return <Spinner />;
  if (view.error || !view.data) return <ErrorState message={view.error || 'Could not load AI usage'} onRetry={view.reload} />;
  const { total, providers, prices } = view.data;

  const savePrice = async (key: string, field: 'inputPerM' | 'outputPerM' | 'perSearch', raw: string, before: number | null) => {
    const value = raw.trim() === '' ? null : Number(raw);
    if (value !== null && (!Number.isFinite(value) || value < 0)) return toast('Enter a price of 0 or more, or leave it empty.', 'error');
    if (value === before) return undefined;
    setBusy(key);
    try {
      await api.put(`/admin/ai/providers/${key}/pricing`, { [field]: value });
      toast('Price saved');
      view.reload();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
    return undefined;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI Usage"
        subtitle="Tokens sent to (in) and written by (out) the AI, web searches, and the estimated cost."
        actions={
          <select className="input w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {PERIODS.map(([d, label]) => (
              <option key={d} value={d}>
                {label}
              </option>
            ))}
          </select>
        }
      />

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          ['AI calls', num(total.calls)],
          ['Tokens in', num(total.promptTokens)],
          ['Tokens out', num(total.outputTokens)],
          ['Estimated cost', `${usd(total.costUsd)}${total.unpriced.length ? ' + unpriced' : ''}`],
        ].map(([label, value]) => (
          <div key={label} className="card p-4">
            <div className="text-xs uppercase tracking-wide text-stone-500">{label}</div>
            <div className="mt-1 text-xl font-semibold">{value}</div>
          </div>
        ))}
      </section>
      {total.unpriced.length > 0 && (
        <p className="text-sm text-amber-700 dark:text-amber-400">Not in the cost because no price is set: {total.unpriced.join(', ')}. Enter its prices below.</p>
      )}

      <section className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-stone-500">
            <tr>
              <th className="p-3">Provider</th>
              <th className="p-3 text-right">Calls</th>
              <th className="p-3 text-right">Tokens in</th>
              <th className="p-3 text-right">Tokens out</th>
              <th className="p-3 text-right">Searches</th>
              <th className="p-3 text-right">Cost</th>
            </tr>
          </thead>
          <tbody>
            {providers.length === 0 && (
              <tr>
                <td colSpan={6} className="p-3 text-stone-500">
                  No AI calls in this period. Usage is counted from this version on.
                </td>
              </tr>
            )}
            {providers.map((p) => (
              <tr key={p.provider} className="border-t border-stone-100 dark:border-stone-800">
                <td className="p-3">
                  <div className="font-medium">{p.name}</div>
                  {p.models.length > 0 && <div className="text-xs text-stone-500">{p.models.join(', ')}</div>}
                </td>
                <td className="p-3 text-right">{num(p.calls)}</td>
                <td className="p-3 text-right">{num(p.promptTokens)}</td>
                <td className="p-3 text-right">{num(p.outputTokens)}</td>
                <td className="p-3 text-right">{num(p.searches)}</td>
                <td className="p-3 text-right">{p.costUsd === null ? <span className="text-amber-700">price not set</span> : `${usd(p.costUsd)}${p.freePlan ? ' (free plan)' : ''}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-sans text-base font-semibold">Prices (US dollars)</h2>
        <p className="text-sm text-stone-600 dark:text-stone-300">
          Copy the prices of the model you use from the provider's pricing page. Providers on a free plan count as $0 until you enter prices (for example, if you turned on billing for Gemini). Leave a field empty for "not set". The cost here is an estimate; your provider's billing page has the exact amount.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-stone-500">
              <tr>
                <th className="py-2 pr-3">Provider</th>
                <th className="py-2 pr-3">Per 1M tokens in</th>
                <th className="py-2 pr-3">Per 1M tokens out</th>
                <th className="py-2 pr-3">Per web search</th>
              </tr>
            </thead>
            <tbody>
              {prices.map((p) => (
                <tr key={p.key} className="border-t border-stone-100 dark:border-stone-800">
                  <td className="py-2 pr-3">
                    <div className="font-medium">{p.name}</div>
                    {p.free && <div className="text-xs text-stone-500">{p.free}</div>}
                  </td>
                  {(['inputPerM', 'outputPerM', 'perSearch'] as const).map((f) => (
                    <td key={f} className="py-2 pr-3">
                      {p.searchOnly && f !== 'perSearch' ? (
                        <span className="text-xs text-stone-400">–</span>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          step="any"
                          inputMode="decimal"
                          className="input w-28"
                          placeholder="not set"
                          disabled={busy === p.key}
                          defaultValue={p[f] ?? ''}
                          key={`${p.key}-${f}-${p[f]}`}
                          onBlur={(e) => savePrice(p.key, f, e.target.value, p[f])}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
