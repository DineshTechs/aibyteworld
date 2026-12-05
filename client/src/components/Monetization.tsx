import { useEffect, useRef } from 'react';
import { api } from '../services/api';
import type { ArticleAffiliate } from '../types';

// Google AdSense ad unit. The AdSense script itself is in the page head
// (added by the server when AdSense is on); each unit asks it for an ad once.
export function AdUnit({ client, slot, className = '' }: { client: string; slot: string; className?: string }) {
  const ref = useRef<HTMLModElement>(null);
  useEffect(() => {
    if (!ref.current || ref.current.dataset.adsbygoogleStatus) return;
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      /* blocked by an ad blocker, or the script is not loaded: show nothing */
    }
  }, [slot]);
  return (
    <aside aria-label="Advertisement" className={`my-8 ${className}`}>
      <p className="mb-1 text-center text-[11px] uppercase tracking-wider text-stone-400">Advertisement</p>
      <ins ref={ref} className="adsbygoogle" style={{ display: 'block' }} data-ad-client={client} data-ad-slot={slot} data-ad-format="auto" data-full-width-responsive="true" />
    </aside>
  );
}

// Amazon's required statement, shown above posts with affiliate links.
export function AffiliateDisclosure({ text }: { text: string }) {
  return (
    <p className="mb-6 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100" role="note">
      {text}
    </p>
  );
}

// "Recommended on Amazon": products the admin chose for this topic. Prices are
// never shown (Amazon only allows prices fetched live from its API).
export function AffiliateBoxes({ affiliate }: { affiliate: ArticleAffiliate }) {
  if (!affiliate.products.length) return null;
  const click = (id: string) => {
    // Counted for the admin; the link itself goes straight to Amazon.
    void api.post(`/public/affiliate/${id}/click`, {}).catch(() => {});
  };
  return (
    <section aria-labelledby="affiliate-heading" className="mt-10 rounded-2xl border border-stone-200 p-5 dark:border-stone-800">
      <h2 id="affiliate-heading" className="font-sans text-lg font-semibold text-stone-900 dark:text-stone-50">
        {affiliate.heading}
      </h2>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {affiliate.products.map((p) => (
          <li key={p._id} className="flex gap-3 rounded-xl bg-stone-50 p-3 dark:bg-stone-900">
            {p.imageUrl && <img src={p.imageUrl} alt="" loading="lazy" className="h-20 w-20 flex-none rounded-lg object-contain" />}
            <div className="min-w-0">
              <p className="font-medium text-stone-900 dark:text-stone-100">{p.title}</p>
              {p.description && <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{p.description}</p>}
              <a href={p.url} target="_blank" rel="sponsored nofollow noopener noreferrer" onClick={() => click(p._id)} className="btn btn-primary btn-sm mt-2">
                View on Amazon
              </a>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-stone-500">{affiliate.disclosure}</p>
    </section>
  );
}
