import { AffiliateProduct, Monetization } from '../models/index.js';

// Amazon Associates links and product boxes, and Google AdSense settings.

// Amazon stores (amazon.in, amazon.com, amazon.co.uk...). Short links
// (amzn.to, amzn.in, a.co) already carry the tag they were made with.
const AMAZON_HOST = /(?:^|\.)amazon\.(?:in|com|co\.uk|de|fr|it|es|ca|com\.au|co\.jp|ae|sa|sg|nl|se|pl|com\.be|com\.br|com\.mx|com\.tr|eg)$/i;
const AMAZON_SHORT = /^(?:amzn\.to|amzn\.in|amzn\.eu|a\.co)$/i;
export const TAG_RE = /^[a-z0-9][a-z0-9-]{1,38}-\d{2}$/i; // e.g. dineshgola025-21
export const ADSENSE_CLIENT_RE = /^ca-pub-\d{10,20}$/;
export const AD_SLOT_RE = /^\d{6,16}$/;

export function isAmazonUrl(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return AMAZON_HOST.test(h) || AMAZON_SHORT.test(h);
  } catch {
    return false;
  }
}

/** The link with your tracking tag (replacing any other tag). Short links are left as they are. */
export function tagAmazonUrl(u, tag) {
  let x;
  try {
    x = new URL(u);
  } catch {
    return u;
  }
  if (!tag || !AMAZON_HOST.test(x.hostname)) return u;
  x.protocol = 'https:';
  x.searchParams.set('tag', tag);
  return x.toString();
}

const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Amazon links in a post get your tag, open in a new tab and are marked
 * rel="sponsored nofollow" (Google's rule for paid and affiliate links).
 * Returns { html, count }.
 */
export function tagAffiliateLinks(html, tag) {
  let count = 0;
  const out = String(html || '').replace(/<a\b([^>]*)>/gi, (whole, attrs) => {
    const m = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    const href = m ? m[1].replace(/&amp;/g, '&') : '';
    if (!href || !isAmazonUrl(href)) return whole;
    count += 1;
    return `<a href="${escAttr(tagAmazonUrl(href, tag))}" target="_blank" rel="sponsored nofollow noopener noreferrer">`;
  });
  return { html: out, count };
}

const words = (s) => String(s || '').toLowerCase();

/**
 * Up to 3 active products for a post: those in its categories, or whose
 * keywords appear in its title, focus keyword or tags. Best matches first.
 */
export async function productsFor(article, tag, limit = 3) {
  const cats = (article.categories || []).map((c) => String(c._id || c));
  const text = words([article.title, article.seo?.focusKeyword, ...(article.tags || []).map((t) => t.name || '')].join(' '));
  const items = await AffiliateProduct.find({ active: true }).sort({ updatedAt: -1 }).limit(200).lean();
  return items
    .map((p) => {
      const inCat = (p.categories || []).some((c) => cats.includes(String(c)));
      const kw = (p.keywords || []).filter((k) => k && new RegExp(`\\b${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text)).length;
      return { p, score: kw * 2 + (inCat ? 1 : 0) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ p }) => ({ _id: p._id, title: p.title, description: p.description, imageUrl: p.imageUrl, url: tagAmazonUrl(p.url, tag) }));
}

/** What the public site needs (no counts or private data). */
export async function publicMonetization() {
  const m = await Monetization.getSingleton();
  const amazonOn = Boolean(m.amazon?.enabled && TAG_RE.test(m.amazon?.tag || ''));
  const adsOn = Boolean(m.adsense?.enabled && ADSENSE_CLIENT_RE.test(m.adsense?.client || ''));
  return {
    amazon: amazonOn ? { enabled: true, disclosure: m.amazon.disclosure, boxHeading: m.amazon.boxHeading } : { enabled: false },
    adsense: adsOn
      ? { enabled: true, client: m.adsense.client, inArticleSlot: m.adsense.inArticleSlot || '', inArticleAfter: m.adsense.inArticleAfter || 3, endSlot: m.adsense.endSlot || '' }
      : { enabled: false },
  };
}

/**
 * Affiliate parts of a post page: Amazon links tagged, matching product
 * boxes, and whether the Amazon disclosure must be shown.
 */
export async function monetizeArticle(article) {
  const m = await Monetization.getSingleton();
  if (!m.amazon?.enabled || !TAG_RE.test(m.amazon?.tag || '')) return { content: article.content, affiliate: null };
  const tagged = m.amazon.autoTag ? tagAffiliateLinks(article.content, m.amazon.tag) : { html: article.content, count: 0 };
  const products = m.amazon.productBoxes ? await productsFor(article, m.amazon.tag) : [];
  const hasLinks = tagged.count > 0 || /href=["'][^"']*(?:amazon\.|amzn\.)/i.test(article.content || '');
  if (!hasLinks && !products.length) return { content: tagged.html, affiliate: null };
  return { content: tagged.html, affiliate: { disclosure: m.amazon.disclosure, heading: m.amazon.boxHeading, products } };
}

/** ads.txt for AdSense (empty when AdSense is off). */
export async function adsTxt() {
  const m = await Monetization.getSingleton();
  if (!m.adsense?.enabled || !ADSENSE_CLIENT_RE.test(m.adsense?.client || '')) return '';
  return `google.com, ${m.adsense.client.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`;
}
