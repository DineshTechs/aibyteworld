import { useEffect, useState } from 'react';
import { ErrorState, PageHeader, Spinner, formatDateTime } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useUi } from '../../context/UiContext';
import { useFetch } from '../../hooks/useFetch';
import { api, errorMessage } from '../../services/api';

type Settings = { enabled: boolean; baseUrl: string; hasKey: boolean; apiKeyHint: string; autoPages: boolean; pagesPerDay: number; dailyPost: { enabled: boolean; time: string; lastResult: string }; trend: { enabled: boolean; time: string; store: 'amazon' | 'flipkart'; lastResult: string } };
type Trend = { id: string; day: string; problem: string; question: string; keyword: string; source: string; status: string; note: string; product: string | null; at: string };
type Item = { id: string; title: string; slug: string; brand: string; wgUrl: string; image: string; pageStatus: string; pageTitle: string; pageError: string; stage: string; startedAt: string | null; questions: string[]; generatedAt: string | null; publishedAt: string | null; lastPostAt: string | null };
type View = { auto: { writtenToday: number; leftToday: number; waiting: number }; settings: Settings; trends: Trend[]; lastSyncAt: string | null; lastResult: string; counts: Record<string, number>; items: Item[] };
type Preview = { item: { id: string; title: string; slug: string; page: { title: string; html: string; questions: { question: string; source: string }[] } } };

const TREND: Record<string, string> = { importing: 'Importing on WiseGuide', waiting_publish: 'Draft on WiseGuide', writing: 'Writing page', page_written: 'Page written', failed: 'Failed' };

const STATUS: Record<string, [string, string]> = {
  none: ['No page yet', 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300'],
  writing: ['Writing…', 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'],
  pending_approval: ['Waiting for approval', 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'],
  published: ['Published', 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'],
  rejected: ['Rejected', 'bg-stone-100 text-stone-600 dark:bg-stone-800 dark:text-stone-400'],
  failed: ['Failed', 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'],
};

// WiseGuide: products from wiseguide.shop, their problem-solving pages and
// the daily problem-solving post.
export default function WiseGuidePage() {
  const { user } = useAuth();
  const { toast } = useUi();
  const view = useFetch(() => api.get<View>('/admin/wiseguide'), []);
  const [form, setForm] = useState<Settings | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState('');
  const [preview, setPreview] = useState<Preview['item'] | null>(null);
  const isAdmin = user?.role === 'admin';

  useEffect(() => {
    if (view.data && !form) setForm(view.data.settings);
  }, [view.data, form]);

  // While a page is being written or a product imported, check every 5 seconds.
  const busyNow = Boolean(view.data?.items.some((i) => i.pageStatus === 'writing') || view.data?.trends.some((t) => ['importing', 'writing'].includes(t.status)));
  const { reload } = view;
  useEffect(() => {
    if (!busyNow) return undefined;
    const t = setInterval(reload, 5000);
    return () => clearInterval(t);
  }, [busyNow, reload]);

  if (view.loading && !view.data) return <Spinner />;
  if (view.error || !view.data) return <ErrorState message={view.error || 'Could not load WiseGuide'} onRetry={view.reload} />;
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

  const save = () =>
    call('save', async () => {
      if (!form) return;
      const { hasKey: _h, apiKeyHint: _k, ...rest } = form;
      const r = await api.put<View>('/admin/wiseguide', { ...rest, dailyPost: { enabled: form.dailyPost.enabled, time: form.dailyPost.time }, trend: { enabled: form.trend.enabled, time: form.trend.time, store: form.trend.store }, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
      view.setData(r);
      setForm(r.settings);
      setApiKey('');
      toast('WiseGuide settings saved');
    });
  const test = () =>
    call('test', async () => {
      const r = await api.post<{ ok: boolean; message: string }>('/admin/wiseguide/test', {});
      toast(r.message, r.ok ? 'success' : 'error');
    });
  const sync = (full: boolean) =>
    call('sync', async () => {
      const r = await api.post<View & { message: string }>('/admin/wiseguide/sync', { full });
      view.setData(r);
      toast(r.message);
    });
  const write = (id: string) =>
    call(id, async () => {
      const r = await api.post<{ message: string }>(`/admin/wiseguide/products/${id}/write`, {});
      toast(r.message);
      view.setData({ ...d, items: d.items.map((x) => (x.id === id ? { ...x, pageStatus: 'writing', pageError: '' } : x)) });
    });
  const decide = (id: string, approve: boolean) =>
    call(id, async () => {
      const r = await api.post<View & { message: string }>(`/admin/wiseguide/products/${id}/decide`, { approve });
      view.setData(r);
      setPreview(null);
      toast(r.message);
    });
  const open = (id: string) =>
    call(id, async () => {
      const r = await api.get<Preview>(`/admin/wiseguide/products/${id}`);
      setPreview(r.item);
    });
  const trendNow = () =>
    call('trend', async () => {
      const r = await api.post<View & { message: string }>('/admin/wiseguide/trend', {});
      view.setData(r);
      toast(r.message);
    });
  const dailyNow = () =>
    call('daily', async () => {
      const r = await api.post<{ message: string }>('/admin/wiseguide/daily-post', {});
      toast(`${r.message} It will wait for your approval.`);
    });

  return (
    <div className="space-y-6">
      <PageHeader
        title="WiseGuide products"
        subtitle="Products from wiseguide.shop get a page about the problems they solve, answering questions people search for. Pages use only the product's own details and wait for your approval."
        actions={
          <button type="button" className="btn btn-primary" disabled={busy === 'sync' || !d.settings.hasKey} onClick={() => sync(false)}>
            {busy === 'sync' ? 'Syncing…' : 'Sync products now'}
          </button>
        }
      />

      {(!d.settings.hasKey || !d.settings.enabled || d.items.length === 0) && (
        <section className="card space-y-2 p-5 text-sm">
          <h2 className="font-sans text-base font-semibold">Get started</h2>
          <ol className="space-y-1">
            <li>{d.settings.hasKey ? '✅' : '1.'} Paste your WiseGuide API key below and click Save.</li>
            <li>{d.settings.enabled ? '✅' : '2.'} Tick "Connected" and Save.</li>
            <li>{d.items.length ? '✅' : '3.'} Click "Sync products now". Then pages are written for your products (or click "Write page" on one).</li>
          </ol>
        </section>
      )}

      {d.items
        .filter((i) => i.pageStatus === 'writing')
        .map((i) => (
          <section key={i.id} className="card flex items-center gap-3 border-sky-200 bg-sky-50 p-4 text-sm dark:border-sky-900 dark:bg-sky-950/40" role="status">
            <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-sky-600 border-t-transparent" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-medium">Writing the page for {i.title}</div>
              <div className="text-stone-600 dark:text-stone-400">
                {i.stage || 'Starting…'}
                {i.startedAt && ` · ${Math.max(0, Math.round((Date.now() - new Date(i.startedAt).getTime()) / 1000))} s so far (usually 1 to 3 minutes)`}
              </div>
            </div>
          </section>
        ))}

      {d.settings.hasKey && d.items.length > 0 && (
        <p className="text-sm text-stone-600 dark:text-stone-400">
          {d.settings.autoPages
            ? d.auto.waiting === 0
              ? 'Every product has a page or is waiting for you.'
              : d.auto.leftToday > 0
                ? `Automatic pages: ${d.auto.writtenToday} written in the last 24 hours; the next one starts within a minute (${d.auto.waiting} products still without a page).`
                : `Automatic pages: today's ${d.settings.pagesPerDay} are written; ${d.auto.waiting} products wait for the next days. Click "Write page" to write one now.`
            : 'Automatic pages are off: click "Write page" on a product.'}
          {' '}Finished pages appear under "Waiting for approval" and in Telegram.
        </p>
      )}

      <section className="grid gap-3 sm:grid-cols-4">
        {(['published', 'pending_approval', 'none', 'failed'] as const).map((k) => (
          <div key={k} className="card p-4">
            <div className="text-xs uppercase tracking-wide text-stone-500">{STATUS[k][0]}</div>
            <div className="mt-1 text-xl font-semibold">{d.counts[k] || 0}</div>
          </div>
        ))}
      </section>
      <p className="text-sm text-stone-500">Last sync: {d.lastSyncAt ? `${formatDateTime(d.lastSyncAt)}: ${d.lastResult}` : 'not yet'}</p>

      {form && (
        <section className="card space-y-4 p-5">
          <h2 className="font-sans text-base font-semibold">Connection</h2>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Create a read-only key in WiseGuide → Admin → Product API and paste it here. It is stored encrypted and only used by this server.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.enabled} disabled={!isAdmin} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
            Connected (sync every hour)
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="block text-xs text-stone-500">API address</span>
              <input className="input" value={form.baseUrl} disabled={!isAdmin} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} />
            </label>
            <label className="text-sm">
              <span className="block text-xs text-stone-500">API key {form.hasKey ? `(saved, ends …${form.apiKeyHint}; paste a new one to replace it)` : '(not saved yet)'}</span>
              <input className="input" type="password" autoComplete="off" placeholder="pk_…" value={apiKey} disabled={!isAdmin} onChange={(e) => setApiKey(e.target.value)} />
            </label>
          </div>
          <h2 className="pt-2 font-sans text-base font-semibold">Product pages</h2>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.autoPages} disabled={!isAdmin} onChange={(e) => setForm({ ...form, autoPages: e.target.checked })} />
            Write pages automatically, up to
            <input type="number" min={0} max={20} className="input w-20" value={form.pagesPerDay} disabled={!isAdmin} onChange={(e) => setForm({ ...form, pagesPerDay: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })} />
            a day
          </label>
          <h2 className="pt-2 font-sans text-base font-semibold">Daily problem-solving post</h2>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <input type="checkbox" checked={form.dailyPost.enabled} disabled={!isAdmin} onChange={(e) => setForm({ ...form, dailyPost: { ...form.dailyPost, enabled: e.target.checked } })} />
            Every day at
            <input type="time" className="input w-32" value={form.dailyPost.time} disabled={!isAdmin} onChange={(e) => setForm({ ...form, dailyPost: { ...form.dailyPost, time: e.target.value || '17:00' } })} />
            (Autopilot's time zone), write a post answering a real search question, featuring one product. It waits for approval like every AI post.
          </label>
          {form.dailyPost.lastResult && <p className="text-xs text-stone-500">Last: {form.dailyPost.lastResult}</p>}
          <h2 className="pt-2 font-sans text-base font-semibold">Daily trending problem → new product</h2>
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <input type="checkbox" checked={form.trend.enabled} disabled={!isAdmin} onChange={(e) => setForm({ ...form, trend: { ...form.trend, enabled: e.target.checked } })} />
            Every day at
            <input type="time" className="input w-32" value={form.trend.time} disabled={!isAdmin} onChange={(e) => setForm({ ...form, trend: { ...form.trend, time: e.target.value || '10:00' } })} />
            find a problem people are searching about this week, ask WiseGuide to import a product from
            <select className="input w-32" value={form.trend.store} disabled={!isAdmin} onChange={(e) => setForm({ ...form, trend: { ...form.trend, store: e.target.value as 'amazon' | 'flipkart' } })}>
              <option value="amazon">Amazon</option>
              <option value="flipkart">Flipkart</option>
            </select>
            that solves it, and write its page here once WiseGuide has published it (the page waits for your approval).
          </label>
          <p className="text-xs text-stone-500">Needs a WiseGuide key made with "Can ask you to import new products". Whether WiseGuide publishes the import or keeps it as a draft follows WiseGuide's Publishing settings.</p>
          {form.trend.lastResult && <p className="text-xs text-stone-500">Last: {form.trend.lastResult}</p>}
          <div className="flex flex-wrap gap-2">
            {isAdmin && (
              <button type="button" className="btn btn-sm btn-primary" disabled={busy === 'save'} onClick={save}>
                {busy === 'save' ? 'Saving…' : 'Save'}
              </button>
            )}
            {isAdmin && (
              <button type="button" className="btn btn-sm" disabled={busy === 'test' || !d.settings.hasKey} onClick={test}>
                {busy === 'test' ? 'Testing…' : 'Test connection'}
              </button>
            )}
            {isAdmin && (
              <button type="button" className="btn btn-sm" disabled={busy === 'sync' || !d.settings.hasKey} onClick={() => sync(true)}>
                Full sync
              </button>
            )}
            {isAdmin && (
              <button type="button" className="btn btn-sm" disabled={busy === 'trend' || !d.settings.hasKey} onClick={trendNow}>
                {busy === 'trend' ? 'Searching… (up to 2 minutes)' : 'Find a trending problem now'}
              </button>
            )}
            <button type="button" className="btn btn-sm" disabled={busy === 'daily' || d.items.length === 0} onClick={dailyNow}>
              {busy === 'daily' ? 'Starting…' : "Write today's post now"}
            </button>
          </div>
        </section>
      )}

      {d.trends.length > 0 && (
        <section className="card overflow-hidden p-0">
          <h2 className="border-b border-stone-100 p-4 font-sans text-base font-semibold dark:border-stone-800">Trending problems</h2>
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {d.trends.map((t) => (
              <li key={t.id} className="p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">{TREND[t.status] || t.status}</span>
                  <span className="font-medium">{t.question}</span>
                  <span className="text-xs text-stone-500">
                    {t.day} · searched the store for "{t.keyword}"
                  </span>
                </div>
                <div className="mt-1 text-xs text-stone-500">
                  {t.problem}
                  {/^https?:\/\//.test(t.source) && (
                    <>
                      {' · '}
                      <a href={t.source} target="_blank" rel="noopener noreferrer" className="underline">
                        source
                      </a>
                    </>
                  )}
                  {t.note && ` · ${t.note}`}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card overflow-hidden p-0">
        {d.items.length === 0 ? (
          <p className="p-5 text-sm text-stone-500">No products yet. Save your API key, then click "Sync products now".</p>
        ) : (
          <ul className="divide-y divide-stone-100 dark:divide-stone-800">
            {d.items.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 p-4">
                {p.image ? <img src={p.image} alt="" className="h-12 w-12 rounded bg-white object-contain" /> : <div className="h-12 w-12 rounded bg-stone-100 dark:bg-stone-800" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.pageTitle || p.title}</div>
                  <div className="text-xs text-stone-500">
                    <span className={`badge ${STATUS[p.pageStatus]?.[1] || ''}`}>{STATUS[p.pageStatus]?.[0] || p.pageStatus}</span>
                    {p.pageError && <span className="ml-2 text-red-700 dark:text-red-400">{p.pageError}</span>}
                    {p.pageStatus === 'writing' && p.stage && <span className="ml-2">{p.stage}</span>}
                    {p.lastPostAt && <span className="ml-2">Featured in a post {formatDateTime(p.lastPostAt)}</span>}
                  </div>
                </div>
                {p.pageStatus === 'published' && (
                  <a href={`/products/${p.slug}`} target="_blank" rel="noopener" className="btn btn-sm">
                    View
                  </a>
                )}
                {['pending_approval', 'published', 'rejected'].includes(p.pageStatus) && (
                  <button type="button" className="btn btn-sm" disabled={busy === p.id} onClick={() => open(p.id)}>
                    Preview
                  </button>
                )}
                {p.pageStatus === 'pending_approval' && (
                  <>
                    <button type="button" className="btn btn-sm btn-primary" disabled={busy === p.id} onClick={() => decide(p.id, true)}>
                      Publish
                    </button>
                    <button type="button" className="btn btn-sm" disabled={busy === p.id} onClick={() => decide(p.id, false)}>
                      Reject
                    </button>
                  </>
                )}
                {p.pageStatus !== 'writing' && (
                  <button type="button" className="btn btn-sm" disabled={busy === p.id} onClick={() => write(p.id)}>
                    {p.pageStatus === 'none' ? 'Write page' : 'Write again'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {preview && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4" onClick={() => setPreview(null)}>
          <div className="card my-8 w-full max-w-3xl space-y-4 p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4">
              <h2 className="text-2xl font-semibold">{preview.page.title}</h2>
              <button type="button" className="btn btn-sm" onClick={() => setPreview(null)}>
                Close
              </button>
            </div>
            <p className="text-xs text-stone-500">
              Questions from search: {preview.page.questions.filter((q) => q.source).length} of {preview.page.questions.length} match a Google suggestion word for word; the rest were tidied or written from the product.
            </p>
            {/* The page HTML is built and sanitized by the server. */}
            <div className="prose max-w-none dark:prose-invert" dangerouslySetInnerHTML={{ __html: preview.page.html }} />
            {/* Buttons for a waiting page */}
            {d.items.find((x) => x.id === preview.id)?.pageStatus === 'pending_approval' && (
              <div className="flex gap-2">
                <button type="button" className="btn btn-primary" disabled={busy === preview.id} onClick={() => decide(preview.id, true)}>
                  Publish
                </button>
                <button type="button" className="btn" disabled={busy === preview.id} onClick={() => decide(preview.id, false)}>
                  Reject
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
