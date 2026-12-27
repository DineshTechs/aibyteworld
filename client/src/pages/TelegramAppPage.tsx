import { useCallback, useEffect, useState, type FormEvent } from 'react';

// Telegram Mini App: the blog's everyday tools inside Telegram. It is opened
// from the bot (the Menu button next to the message box, or /app). Telegram
// signs who opened it (initData); the server checks the signature and lets in
// only the Telegram account linked in the blog admin → Telegram.

type TgWebApp = {
  initData: string;
  colorScheme?: 'light' | 'dark';
  ready: () => void;
  expand: () => void;
  showConfirm?: (message: string, cb: (ok: boolean) => void) => void;
  openLink?: (url: string) => void;
  HapticFeedback?: { notificationOccurred: (type: 'success' | 'error' | 'warning') => void };
};
declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

type Post = { id: string; title: string; excerpt: string; status: string; cover: string; words: number; sources: number; publishedAt: string | null; url: string; adminUrl: string };
type Overview = {
  site: { name: string; url: string };
  me: { name: string; role: string };
  pending: number;
  autopilot: { enabled: boolean; postsPerDay: number; nextRunAt: string | null; nextCategory: string; lastResult: string; timezone: string };
  providers: { writer: string[]; research: string[]; images: string[] };
  stats: { today: { views: number; reads: number }; week: { views: number; reads: number; readRate: number }; top: { title: string; views: number; reads: number } | null };
  running: { id: string; topic: string; status: string; createdAt: string }[];
  ai: { day: UsageTotal; month: UsageTotal; providers: { name: string; calls: number; promptTokens: number; outputTokens: number; costUsd: number | null; freePlan: boolean }[] };
  summary: { time: string; on: boolean; canChange: boolean };
};
type UsageTotal = { calls: number; promptTokens: number; outputTokens: number; searches: number; costUsd: number; unpriced: string[] };

const tokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n));
const usd = (n: number) => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);
const usageText = (u: UsageTotal) =>
  u.calls ? `${u.calls} calls · ${tokens(u.promptTokens)} in / ${tokens(u.outputTokens)} out${u.searches ? ` · ${u.searches} searches` : ''} · ≈${usd(u.costUsd)}${u.unpriced.length ? ' + unpriced' : ''}` : 'No AI calls';
type Tab = 'home' | 'pending' | 'recent' | 'site';

const SDK = 'https://telegram.org/js/telegram-web-app.js';

function loadSdk(): Promise<TgWebApp | null> {
  if (window.Telegram?.WebApp) return Promise.resolve(window.Telegram.WebApp);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = SDK;
    s.async = true;
    s.onload = () => resolve(window.Telegram?.WebApp || null);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
}

class AppError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function useApi(initData: string) {
  return useCallback(
    async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
      let res: Response;
      try {
        res = await fetch(`/api/tg${path}`, {
          method,
          headers: { 'X-Telegram-Init-Data': initData, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        throw new AppError(0, 'Cannot reach the blog. Check your connection and try again.');
      }
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new AppError(res.status, data?.error || `Something went wrong (${res.status}).`);
      return data as T;
    },
    [initData],
  );
}

const when = (d: string | null, tz?: string) => {
  if (!d) return '–';
  try {
    return new Date(d).toLocaleString('en-GB', { timeZone: tz || undefined, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(d).toLocaleString();
  }
};

const btn = 'rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 active:scale-[0.98] transition';
const primary = `${btn} bg-[var(--tg-theme-button-color,#de5f2b)] text-[var(--tg-theme-button-text-color,#fff)]`;
const secondary = `${btn} bg-[var(--tg-theme-secondary-bg-color,#f1f1f4)] text-[var(--tg-theme-text-color,#111)]`;
const card = 'rounded-xl bg-[var(--tg-theme-section-bg-color,var(--tg-theme-secondary-bg-color,#f4f4f6))] p-3';
const hint = 'text-[var(--tg-theme-hint-color,#888)]';

export default function TelegramAppPage() {
  const [tg, setTg] = useState<TgWebApp | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('home');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [blocked, setBlocked] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const api = useApi(tg?.initData || '');

  useEffect(() => {
    document.title = 'Blog app';
    loadSdk().then((app) => {
      if (app) {
        app.ready();
        app.expand();
      }
      setTg(app);
    });
  }, []);

  const flash = (text: string, ok = true) => {
    setNotice(text);
    tg?.HapticFeedback?.notificationOccurred(ok ? 'success' : 'error');
    window.setTimeout(() => setNotice((n) => (n === text ? '' : n)), 5000);
  };

  const fail = (err: unknown) => {
    const e = err as AppError;
    if (e.status === 401 || e.status === 403) setBlocked(e.message);
    else flash(e.message || 'Something went wrong.', false);
  };

  const loadOverview = useCallback(() => {
    if (!tg?.initData) return;
    api<Overview>('GET', '/overview')
      .then(setOverview)
      .catch(fail);
  }, [api, tg]);

  const loadPosts = useCallback(
    (which: 'pending' | 'recent') => {
      setPosts(null);
      api<{ items: Post[] }>('GET', `/posts?which=${which}`)
        .then((r) => setPosts(r.items))
        .catch((e) => {
          setPosts([]);
          fail(e);
        });
    },
    [api],
  );

  useEffect(() => {
    if (tg?.initData) loadOverview();
  }, [tg, loadOverview]);

  useEffect(() => {
    if (!tg?.initData) return;
    if (tab === 'pending' || tab === 'recent') loadPosts(tab);
    if (tab === 'home') loadOverview();
  }, [tab, tg, loadPosts, loadOverview]);

  const confirm = (message: string) =>
    new Promise<boolean>((resolve) => {
      if (tg?.showConfirm) tg.showConfirm(message, resolve);
      else resolve(window.confirm(message));
    });

  const act = async (post: Post, action: 'publish' | 'reject' | 'photo') => {
    if (action === 'publish' && !(await confirm(`Publish "${post.title}" now?`))) return;
    if (action === 'reject' && !(await confirm(`Move "${post.title}" back to drafts?`))) return;
    setBusy(`${post.id}:${action}`);
    try {
      const r = await api<{ message: string; post: Post | null }>('POST', `/posts/${post.id}/${action}`);
      flash(r.message);
      setPosts((list) => {
        if (!list) return list;
        // Published or rejected posts leave the "waiting" list; a new photo updates the card.
        if (action !== 'photo' && tab === 'pending') return list.filter((p) => p.id !== post.id);
        return list.map((p) => (p.id === post.id && r.post ? r.post : p));
      });
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const toggleAutopilot = async () => {
    if (!overview) return;
    const on = !overview.autopilot.enabled;
    setBusy('autopilot');
    try {
      const r = await api<{ enabled: boolean; nextRunAt: string | null }>('PUT', '/autopilot', { enabled: on });
      setOverview({ ...overview, autopilot: { ...overview.autopilot, enabled: r.enabled, nextRunAt: r.nextRunAt } });
      flash(on ? 'Autopilot is on.' : 'Autopilot is off.');
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const runNow = async () => {
    if (!(await confirm('Start an Autopilot post now?'))) return;
    setBusy('run');
    try {
      const r = await api<{ message: string }>('POST', '/autopilot/run');
      flash(`${r.message}. You'll get a message when it is ready.`);
      loadOverview();
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const saveSummary = async (body: { time?: string; on?: boolean }) => {
    if (!overview) return;
    setBusy('summary');
    try {
      const r = await api<Overview['summary']>('PUT', '/summary', body);
      setOverview({ ...overview, summary: r });
      flash(r.on ? `Daily summary at ${r.time}.` : 'Daily summary is off.');
    } catch (err) {
      fail(err);
    } finally {
      setBusy('');
    }
  };

  const open = (url: string) => {
    if (tg?.openLink) tg.openLink(url);
    else window.open(url, '_blank', 'noopener');
  };

  const shell = 'min-h-screen bg-[var(--tg-theme-bg-color,#fff)] text-[var(--tg-theme-text-color,#111)] text-[15px]';

  if (tg === undefined) return <div className={`${shell} p-6 ${hint}`}>Loading…</div>;
  if (!tg?.initData)
    return (
      <div className={`${shell} p-6 space-y-2`}>
        <h1 className="text-lg font-semibold">Open this from Telegram</h1>
        <p className={hint}>This page is the blog's Telegram app. Open the blog's bot in Telegram and tap the Open app button next to the message box (or send /app).</p>
      </div>
    );
  if (blocked)
    return (
      <div className={`${shell} p-6 space-y-2`}>
        <h1 className="text-lg font-semibold">No access</h1>
        <p className={hint}>{blocked}</p>
      </div>
    );

  return (
    <div className={shell}>
      <header className="px-4 pt-4 pb-2">
        <h1 className="text-lg font-semibold leading-tight">{overview?.site.name || 'Blog'}</h1>
        {overview && <p className={`text-xs ${hint}`}>Signed in as {overview.me.name} ({overview.me.role})</p>}
      </header>

      <nav className="sticky top-0 z-10 flex gap-1 bg-[var(--tg-theme-bg-color,#fff)] px-4 py-2">
        {(
          [
            ['home', 'Home'],
            ['pending', `Waiting${overview?.pending ? ` (${overview.pending})` : ''}`],
            ['recent', 'Recent'],
            ['site', 'Website'],
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`flex-1 ${tab === k ? primary : secondary} px-2`}>
            {label}
          </button>
        ))}
      </nav>

      {notice && <div className="mx-4 mb-2 rounded-lg bg-[var(--tg-theme-secondary-bg-color,#f1f1f4)] px-3 py-2 text-sm">{notice}</div>}

      <main className="space-y-3 px-4 pb-8">
        {tab === 'home' &&
          (overview ? (
            <>
              <section className={card}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">Autopilot {overview.autopilot.enabled ? 'on' : 'off'}</div>
                    <div className={`text-xs ${hint}`}>
                      {overview.autopilot.enabled
                        ? `${overview.autopilot.postsPerDay} posts a day · next ${when(overview.autopilot.nextRunAt, overview.autopilot.timezone)}${overview.autopilot.nextCategory ? ` · ${overview.autopilot.nextCategory}` : ''}`
                        : 'No scheduled posts'}
                    </div>
                  </div>
                  <button type="button" className={overview.autopilot.enabled ? secondary : primary} disabled={busy === 'autopilot'} onClick={toggleAutopilot}>
                    {overview.autopilot.enabled ? 'Turn off' : 'Turn on'}
                  </button>
                </div>
                {overview.autopilot.lastResult && <p className={`mt-2 text-xs ${hint}`}>Last: {overview.autopilot.lastResult}</p>}
                <button type="button" className={`${secondary} mt-3 w-full`} disabled={busy === 'run'} onClick={runNow}>
                  {busy === 'run' ? 'Starting…' : '▶ Start a post now'}
                </button>
              </section>

              <section className={card}>
                <button type="button" className="flex w-full items-center justify-between" onClick={() => setTab('pending')}>
                  <span className="font-semibold">Waiting for approval</span>
                  <span className="text-lg font-semibold">{overview.pending}</span>
                </button>
              </section>

              {overview.running.length > 0 && (
                <section className={card}>
                  <div className="mb-1 font-semibold">Being written</div>
                  <ul className="space-y-1 text-sm">
                    {overview.running.map((j) => (
                      <li key={j.id} className="flex justify-between gap-2">
                        <span className="truncate">{j.topic || 'Article'}</span>
                        <span className={hint}>{j.status}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section className={card}>
                <div className="mb-2 font-semibold">Visitors</div>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <div className={`text-xs ${hint}`}>Today (UTC)</div>
                    {overview.stats.today.views} views · {overview.stats.today.reads} reads
                  </div>
                  <div>
                    <div className={`text-xs ${hint}`}>Last 7 days</div>
                    {overview.stats.week.views} views · {overview.stats.week.reads} reads
                  </div>
                </div>
                <p className={`mt-2 text-xs ${hint}`}>
                  Read rate {Math.round(overview.stats.week.readRate * 100)}%{overview.stats.top ? ` · Top: ${overview.stats.top.title}` : ''}
                </p>
              </section>

              <section className={`${card} text-sm`}>
                <div className="mb-1 font-semibold">AI usage and cost</div>
                <div>
                  <span className={hint}>Last 24 hours:</span> {usageText(overview.ai.day)}
                </div>
                <div>
                  <span className={hint}>Last 30 days:</span> {usageText(overview.ai.month)}
                </div>
                {overview.ai.providers.length > 0 && (
                  <ul className={`mt-2 space-y-0.5 text-xs ${hint}`}>
                    {overview.ai.providers.map((p) => (
                      <li key={p.name}>
                        {p.name}: {p.calls} calls, {tokens(p.promptTokens)} in / {tokens(p.outputTokens)} out · {p.costUsd === null ? 'price not set' : `${usd(p.costUsd)}${p.freePlan ? ' (free plan)' : ''}`}
                      </li>
                    ))}
                  </ul>
                )}
                <p className={`mt-2 text-xs ${hint}`}>Estimate from the prices in the admin → AI Usage. Your provider's billing page has the exact amount.</p>
              </section>

              <section className={`${card} text-sm`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">Daily summary</div>
                    <div className={`text-xs ${hint}`}>{overview.summary.on ? `Every day at ${overview.summary.time} (${overview.autopilot.timezone})` : 'Off'}</div>
                  </div>
                  {overview.summary.canChange && (
                    <button type="button" className={secondary} disabled={busy === 'summary'} onClick={() => saveSummary({ on: !overview.summary.on })}>
                      {overview.summary.on ? 'Turn off' : 'Turn on'}
                    </button>
                  )}
                </div>
                {overview.summary.canChange && (
                  <input
                    type="time"
                    className="mt-2 w-full rounded-lg border border-[var(--tg-theme-hint-color,#ccc)]/40 bg-[var(--tg-theme-bg-color,#fff)] px-3 py-2 text-[var(--tg-theme-text-color,#111)]"
                    defaultValue={overview.summary.time}
                    key={overview.summary.time}
                    disabled={busy === 'summary'}
                    onBlur={(e) => e.target.value && e.target.value !== overview.summary.time && saveSummary({ time: e.target.value })}
                  />
                )}
              </section>

              <section className={`${card} text-sm`}>
                <div className="mb-1 font-semibold">AI providers ready</div>
                <div>
                  <span className={hint}>Writing:</span> {overview.providers.writer.join(', ') || 'none'}
                </div>
                <div>
                  <span className={hint}>Research:</span> {overview.providers.research.join(', ') || 'none'}
                </div>
                <div>
                  <span className={hint}>Photos:</span> {overview.providers.images.join(', ') || 'none'}
                </div>
              </section>

              {overview.site.url && (
                <button type="button" className={`${secondary} w-full`} onClick={() => open(`${overview.site.url}/admin`)}>
                  Open the full admin
                </button>
              )}
            </>
          ) : (
            <p className={hint}>Loading…</p>
          ))}

        {(tab === 'pending' || tab === 'recent') &&
          (posts === null ? (
            <p className={hint}>Loading…</p>
          ) : posts.length === 0 ? (
            <p className={hint}>{tab === 'pending' ? 'Nothing is waiting for approval. 🎉' : 'Nothing has been published yet.'}</p>
          ) : (
            posts.map((p) => (
              <article key={p.id} className={`${card} space-y-2`}>
                {p.cover ? (
                  <img src={p.cover} alt="" className="aspect-[16/9] w-full rounded-lg object-cover" loading="lazy" />
                ) : (
                  <div className={`flex aspect-[16/9] w-full items-center justify-center rounded-lg bg-[var(--tg-theme-bg-color,#fff)] text-sm ${hint}`}>No cover photo</div>
                )}
                <h2 className="font-semibold leading-snug">{p.title}</h2>
                {p.excerpt && <p className={`text-sm ${hint}`}>{p.excerpt}</p>}
                <p className={`text-xs ${hint}`}>
                  {p.words} words · {p.sources} sources{p.publishedAt ? ` · published ${when(p.publishedAt)}` : ''}
                </p>
                <div className="flex flex-wrap gap-2">
                  {tab === 'pending' && (
                    <>
                      <button type="button" className={primary} disabled={Boolean(busy)} onClick={() => act(p, 'publish')}>
                        {busy === `${p.id}:publish` ? 'Publishing…' : '✅ Publish'}
                      </button>
                      <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => act(p, 'reject')}>
                        ↩️ Reject
                      </button>
                    </>
                  )}
                  <button type="button" className={secondary} disabled={Boolean(busy)} onClick={() => act(p, 'photo')}>
                    {busy === `${p.id}:photo` ? 'Finding…' : p.cover ? '🔄 New photo' : '🖼 Find a photo'}
                  </button>
                  {p.url && (
                    <button type="button" className={secondary} onClick={() => open(p.url)}>
                      Read
                    </button>
                  )}
                  {p.adminUrl && (
                    <button type="button" className={secondary} onClick={() => open(p.adminUrl)}>
                      Edit
                    </button>
                  )}
                </div>
              </article>
            ))
          ))}

        {tab === 'site' && <SiteForm api={api} onDone={(m) => flash(m)} onError={fail} />}
      </main>
    </div>
  );
}

function SiteForm({ api, onDone, onError }: { api: ReturnType<typeof useApi>; onDone: (m: string) => void; onError: (e: unknown) => void }) {
  const [url, setUrl] = useState('');
  const [sponsored, setSponsored] = useState(false);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const input = 'w-full rounded-lg border border-[var(--tg-theme-hint-color,#ccc)]/40 bg-[var(--tg-theme-bg-color,#fff)] px-3 py-2 text-sm text-[var(--tg-theme-text-color,#111)]';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      const r = await api<{ message: string }>('POST', '/site', { url: url.trim(), sponsored, notes: notes.trim() });
      onDone(r.message);
      setUrl('');
      setNotes('');
      setSponsored(false);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className={`${card} space-y-3`}>
      <div>
        <div className="font-semibold">Write about a website</div>
        <p className={`text-xs ${hint}`}>The site is read, an article is written about what it offers, and the draft comes to Telegram for approval.</p>
      </div>
      <input className={input} type="text" inputMode="url" placeholder="example.com" value={url} onChange={(e) => setUrl(e.target.value)} required />
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={sponsored} onChange={(e) => setSponsored(e.target.checked)} />
        Sponsored (paid) post
      </label>
      <textarea className={input} rows={3} maxLength={3000} placeholder="Notes for the writer (optional), e.g. focus on the pricing plans" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <button type="submit" className={`${primary} w-full`} disabled={busy || !url.trim()}>
        {busy ? 'Starting…' : 'Start the article'}
      </button>
    </form>
  );
}
