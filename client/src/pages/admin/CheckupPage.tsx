import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, PageHeader, Spinner, formatDateTime } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useUi } from '../../context/UiContext';
import { useFetch } from '../../hooks/useFetch';
import { api, errorMessage } from '../../services/api';

type Issue = { code: string; severity: 'high' | 'medium' | 'low'; message: string; fix: 'auto' | 'refresh' | 'manual'; fixed: boolean };
type Item = { id: string; title: string; slug: string; publishedAt: string; at: string; score: number; fixed: number; issues: Issue[] };
type Settings = { enabled: boolean; perDay: number; autoFix: boolean; time: string; timezone: string };
type View = { settings: Settings; lastRunAt: string | null; lastResult: string; checked: number; total: number; averageScore: number | null; items: Item[] };

const SEVERITY = { high: 'text-red-700 dark:text-red-400', medium: 'text-amber-700 dark:text-amber-400', low: 'text-stone-500' };
const scoreColor = (n: number) => (n >= 85 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : n >= 65 ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300');

// Post Checkups: Autopilot checks published posts again for SEO and
// readability, makes the safe fixes, and lists what is left.
export default function CheckupPage() {
  const { user } = useAuth();
  const { toast } = useUi();
  const view = useFetch(() => api.get<View>('/admin/checkups'), []);
  const [form, setForm] = useState<Settings | null>(null);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (view.data && !form) setForm(view.data.settings);
  }, [view.data, form]);

  if (view.loading && !view.data) return <Spinner />;
  if (view.error || !view.data) return <ErrorState message={view.error || 'Could not load post checkups'} onRetry={view.reload} />;
  const d = view.data;

  const call = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  };

  const runNow = () =>
    call('run', async () => {
      const r = await api.post<View & { message: string }>('/admin/checkups/run', {});
      view.setData(r);
      toast(r.message);
    });

  const checkOne = (id: string) =>
    call(id, async () => {
      const r = await api.post<{ item: Item }>(`/admin/checkups/${id}`, { fix: true });
      view.setData({ ...d, items: d.items.map((x) => (x.id === id ? { ...x, ...r.item } : x)) });
      toast(`Checked: ${r.item.score}/100${r.item.fixed ? `, ${r.item.fixed} fix(es) made` : ''}`);
    });

  const saveSettings = () =>
    call('save', async () => {
      if (!form) return;
      const { timezone: _tz, ...body } = form;
      const r = await api.put<View>('/admin/checkups/settings', body);
      view.setData(r);
      setForm(r.settings);
      toast('Checkup settings saved');
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Post Checkups"
        subtitle="Autopilot checks your published posts again for SEO and readability, fixes what is safe to fix, and lists the rest. Guidelines only: no checkup can promise rankings."
        actions={
          <button type="button" className="btn btn-primary" disabled={busy === 'run'} onClick={runNow}>
            {busy === 'run' ? 'Checking…' : 'Check the next posts now'}
          </button>
        }
      />

      <section className="grid gap-3 sm:grid-cols-3">
        <div className="card p-4">
          <div className="text-xs uppercase tracking-wide text-stone-500">Average score</div>
          <div className="mt-1 text-xl font-semibold">{d.averageScore ?? '–'}{d.averageScore !== null && '/100'}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs uppercase tracking-wide text-stone-500">Posts checked</div>
          <div className="mt-1 text-xl font-semibold">
            {d.checked} of {d.total}
          </div>
        </div>
        <div className="card p-4">
          <div className="text-xs uppercase tracking-wide text-stone-500">Last run</div>
          <div className="mt-1 text-sm">{d.lastRunAt ? `${formatDateTime(d.lastRunAt)}: ${d.lastResult}` : 'Not yet'}</div>
        </div>
      </section>

      {form && (
        <section className="card space-y-3 p-5">
          <h2 className="font-sans text-base font-semibold">Daily checkups (Autopilot)</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled} disabled={!isAdmin} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            Check posts every day
          </label>
          <div className="flex flex-wrap items-end gap-4 text-sm">
            <label>
              <span className="block text-xs text-stone-500">Posts a day</span>
              <input type="number" min={1} max={50} className="input w-24" value={form.perDay} disabled={!isAdmin} onChange={(e) => setForm({ ...form, perDay: Math.max(1, Math.min(50, Number(e.target.value) || 1)) })} />
            </label>
            <label>
              <span className="block text-xs text-stone-500">At ({form.timezone})</span>
              <input type="time" className="input w-32" value={form.time} disabled={!isAdmin} onChange={(e) => setForm({ ...form, time: e.target.value || '03:00' })} />
            </label>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={form.autoFix} disabled={!isAdmin} onChange={(e) => setForm({ ...form, autoFix: e.target.checked })} />
            <span>
              Make safe fixes automatically: search titles cut mid-phrase, weak meta descriptions (replaced with the post's own sentence), stray spaces, excerpts with citation numbers, missing alt text and categories, a missing cover photo, and links to related posts. Facts and wording are never changed; thin or outdated posts are only reported (fix them with{' '}
              <Link to="/admin/refresh" className="text-brand-700 underline">
                Refresh Old Posts
              </Link>
              , where the new version waits for your approval).
            </span>
          </label>
          {isAdmin && (
            <button type="button" className="btn btn-sm" disabled={busy === 'save'} onClick={saveSettings}>
              {busy === 'save' ? 'Saving…' : 'Save'}
            </button>
          )}
        </section>
      )}

      <section className="card overflow-hidden p-0">
        {d.items.length === 0 ? (
          <p className="p-5 text-sm text-stone-500">No posts checked yet. Click "Check the next posts now", or wait for the daily checkup.</p>
        ) : (
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {d.items.map((it) => {
              const left = it.issues.filter((i) => !i.fixed);
              return (
                <li key={it.id} className="p-4">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className={`badge ${scoreColor(it.score)}`}>{it.score}</span>
                    <button type="button" className="flex-1 text-left font-medium hover:text-brand-700" onClick={() => setOpen(open === it.id ? null : it.id)}>
                      {it.title}
                    </button>
                    <span className="text-xs text-stone-500">
                      {left.length} to do{it.fixed ? ` · ${it.fixed} fixed` : ''} · checked {formatDateTime(it.at)}
                    </span>
                    <Link to={`/admin/articles/${it.id}/edit`} className="btn btn-sm">
                      Edit
                    </Link>
                    <button type="button" className="btn btn-sm" disabled={busy === it.id} onClick={() => checkOne(it.id)}>
                      {busy === it.id ? 'Checking…' : 'Check again'}
                    </button>
                  </div>
                  {open === it.id && (
                    <ul className="mt-3 space-y-1 text-sm">
                      {it.issues.length === 0 && <li className="text-emerald-700">No problems found.</li>}
                      {it.issues.map((i) => (
                        <li key={i.code} className={i.fixed ? 'text-emerald-700 dark:text-emerald-400' : SEVERITY[i.severity]}>
                          {i.fixed ? '✓ Fixed: ' : i.fix === 'refresh' ? '↻ Needs a refresh: ' : '• '}
                          {i.message}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
