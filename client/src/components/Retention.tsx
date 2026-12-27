import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link } from 'react-router-dom';

// Features that bring readers back and keep them reading, all kept in this
// browser only (nothing is sent to the server): "Save for later", "Continue
// where you left off", an "Up next" suggestion near the end of a post, and
// "Continue reading" on the home page. Browser storage can be missing or full
// (private windows), so every read and write is guarded.

export type ListItem = { slug: string; title: string; image?: string; readingTime?: number; at: number; pct?: number };

const SAVED = 'blogsite_saved';
const PROGRESS = 'blogsite_progress';
const EVENT = 'blogsite-reading-list';

function read(key: string): ListItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.slug === 'string' && typeof x.title === 'string') : [];
  } catch {
    return [];
  }
}
function write(key: string, list: ListItem[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list.slice(0, 60)));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* storage unavailable: the feature just does nothing */
  }
}

export const savedPosts = () => read(SAVED);
export const isSaved = (slug: string) => read(SAVED).some((x) => x.slug === slug);
export function toggleSaved(item: Omit<ListItem, 'at'>): boolean {
  const list = read(SAVED);
  if (list.some((x) => x.slug === item.slug)) {
    write(SAVED, list.filter((x) => x.slug !== item.slug));
    return false;
  }
  write(SAVED, [{ ...item, at: Date.now() }, ...list]);
  return true;
}
export const removeSaved = (slug: string) => write(SAVED, read(SAVED).filter((x) => x.slug !== slug));

/** Posts started but not finished (5–90% read), newest first. */
export const unfinishedPosts = () => read(PROGRESS).filter((x) => (x.pct || 0) >= 5 && (x.pct || 0) < 90 && Date.now() - x.at < 30 * 86400000);
const progressOf = (slug: string) => read(PROGRESS).find((x) => x.slug === slug);

/** Re-renders when the saved list or reading progress changes (also in other tabs). */
export function useReadingList() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(EVENT, bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener(EVENT, bump);
      window.removeEventListener('storage', bump);
    };
  }, []);
  return { saved: savedPosts(), unfinished: unfinishedPosts() };
}

/** How far through the post body the reader is, 0–100. */
function percentThrough(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  const total = rect.height - window.innerHeight * 0.6;
  return total <= 0 ? 100 : Math.min(100, Math.max(0, (-rect.top / total) * 100));
}

export function useScrollPercent(target: RefObject<HTMLElement>) {
  const [pct, setPct] = useState(0);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (target.current) setPct(percentThrough(target.current));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [target]);
  return pct;
}

/**
 * Remembers how far the reader got (saved every few seconds of scrolling) and,
 * when they come back to a post they had not finished, offers to jump there.
 */
export function ResumeReading({ item, target, pct }: { item: Omit<ListItem, 'at' | 'pct'>; target: RefObject<HTMLElement>; pct: number }) {
  const [offer, setOffer] = useState<number | null>(null);

  useEffect(() => {
    const before = progressOf(item.slug)?.pct || 0;
    setOffer(before >= 10 && before < 90 ? before : null);
  }, [item.slug]);

  const itemRef = useRef(item);
  itemRef.current = item;
  useEffect(() => {
    if (pct < 2) return undefined;
    const t = window.setTimeout(() => {
      const it = itemRef.current;
      const prev = progressOf(it.slug)?.pct || 0;
      // The furthest point reached is kept, so scrolling back up does not lose it.
      write(PROGRESS, [{ ...it, at: Date.now(), pct: Math.round(Math.max(prev, pct)) }, ...read(PROGRESS).filter((x) => x.slug !== it.slug)]);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [pct]);

  useEffect(() => {
    if (offer !== null && pct > offer - 5) setOffer(null); // already there
  }, [pct, offer]);

  if (offer === null) return null;
  const jump = () => {
    const el = target.current;
    if (el) {
      const top = el.getBoundingClientRect().top + window.scrollY;
      const total = el.offsetHeight - window.innerHeight * 0.6;
      window.scrollTo({ top: top + (total * offer) / 100, behavior: 'smooth' });
    }
    setOffer(null);
  };
  return (
    <div className="fixed inset-x-3 bottom-3 z-40 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-stone-200 bg-white/95 p-3 text-sm shadow-lg backdrop-blur dark:border-stone-700 dark:bg-stone-900/95" role="status">
      <span className="flex-1">You read {offer}% of this post last time.</span>
      <button type="button" className="btn btn-primary btn-sm" onClick={jump}>
        Continue
      </button>
      <button type="button" className="btn btn-sm" onClick={() => setOffer(null)} aria-label="Dismiss">
        ✕
      </button>
    </div>
  );
}

/** "Up next": a related post, shown once the reader is near the end. */
export function UpNext({ pct, post }: { pct: number; post: { slug: string; title: string; image?: string } | null }) {
  const [closed, setClosed] = useState(false);
  useEffect(() => setClosed(false), [post?.slug]);
  if (!post || closed || pct < 75 || pct >= 99.5) return null;
  return (
    <aside className="fixed bottom-3 right-3 z-40 w-72 rounded-xl border border-stone-200 bg-white p-3 shadow-lg dark:border-stone-700 dark:bg-stone-900" aria-label="Up next">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-brand-700 dark:text-brand-300">Up next</span>
        <button type="button" className="text-stone-400 hover:text-stone-700" onClick={() => setClosed(true)} aria-label="Close">
          ✕
        </button>
      </div>
      <Link to={`/blog/${post.slug}`} className="flex gap-3" onClick={() => window.scrollTo({ top: 0 })}>
        {post.image && <img src={post.image} alt="" className="h-14 w-20 shrink-0 rounded-md object-cover" loading="lazy" />}
        <span className="font-serif text-sm font-semibold leading-snug hover:text-brand-700">{post.title}</span>
      </Link>
    </aside>
  );
}

export function SaveButton({ item, className = '' }: { item: Omit<ListItem, 'at'>; className?: string }) {
  useReadingList();
  const saved = isSaved(item.slug);
  return (
    <button type="button" className={`btn btn-sm ${className}`} aria-pressed={saved} onClick={() => toggleSaved(item)} title={saved ? 'Remove from your saved posts' : 'Save this post to read later (kept in this browser)'}>
      {saved ? '★ Saved' : '☆ Save for later'}
    </button>
  );
}

/** Home page row: posts this reader started but has not finished. */
export function ContinueReading() {
  const { unfinished } = useReadingList();
  if (!unfinished.length) return null;
  return (
    <section className="mb-10" aria-label="Continue reading">
      <h2 className="mb-3 text-lg font-semibold text-stone-900 dark:text-stone-50">Continue reading</h2>
      <div className="flex gap-4 overflow-x-auto pb-2">
        {unfinished.slice(0, 6).map((p) => (
          <Link key={p.slug} to={`/blog/${p.slug}`} className="card flex w-72 shrink-0 gap-3 p-3 transition hover:border-brand-500">
            {p.image && <img src={p.image} alt="" className="h-16 w-20 shrink-0 rounded-md object-cover" loading="lazy" />}
            <span className="min-w-0">
              <span className="line-clamp-2 font-serif text-sm font-semibold">{p.title}</span>
              <span className="mt-1 block h-1 w-full rounded bg-stone-200 dark:bg-stone-700">
                <span className="block h-1 rounded bg-brand-600" style={{ width: `${p.pct}%` }} />
              </span>
              <span className="mt-1 block text-xs text-stone-500">{p.pct}% read</span>
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

// The "Key takeaways" list near the top of a post, shown as a box.
export const TAKEAWAYS_CLASS = 'key-takeaways not-prose my-8 rounded-2xl border border-brand-200 bg-brand-50/60 p-5 dark:border-brand-900 dark:bg-brand-950/40 [&_h2]:mt-0 [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5';
