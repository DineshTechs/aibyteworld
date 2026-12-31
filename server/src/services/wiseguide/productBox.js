import { logger } from '../../config/logger.js';
import { Article, Product, ResearchJob } from '../../models/index.js';
import { sanitizeArticleHtml } from '../../utils/content.js';
import { headingsWithoutCountry, withoutCountry } from '../../utils/seoText.js';

// The daily problem-solving post features one WiseGuide product. Writers
// don't always follow "link to it", so the server adds the WiseGuide links
// itself, in four places, each once:
//   top     a short note after the first paragraph
//   inline  the first mention of the product in the text becomes a link
//   middle  a short line halfway through the post
//   box     the product box (photo, summary, button) before the sources
// Each link carries a marker in its title, so posts written earlier get the
// places they are missing and nothing is added twice.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const WG_LINK = /https:\/\/wiseguide\.shop\/product\/[a-z0-9-]+/i;
// The titles double as the hover text, and the site's stylesheet styles the links by them.
export const MARKS = {
  top: 'Quick pick: see it on WiseGuide',
  inline: 'See it on WiseGuide',
  middle: 'Check it on WiseGuide',
  box: 'See prices and details on WiseGuide',
  image: 'See this product on WiseGuide',
};
// Markers used by posts written before the links had readable titles.
const OLD = { 'wg-top': MARKS.top, 'wg-inline': MARKS.inline, 'wg-middle': MARKS.middle, 'data-wg-box-image': MARKS.image, 'data-wg-box': MARKS.box };
export const BOX_MARK = MARKS.box;

const link = (p, mark, inner) => `<a href="${esc(p.wgUrl)}" rel="sponsored noopener" target="_blank" title="${mark}">${inner}</a>`;
const has = (html, mark) => html.includes(`title="${mark}"`);

export function productBoxHtml(p) {
  const img = p.images?.[0];
  return [
    '<hr>',
    `<h3>A product that can help: ${esc(p.title)}</h3>`,
    img?.url ? `<figure>${link(p, MARKS.image, `<img src="${esc(img.url)}" alt="${esc(img.alt || p.title)}">`)}<figcaption>${esc(p.title)}</figcaption></figure>` : '',
    p.shortDescription ? `<p>${esc(p.shortDescription)}</p>` : '',
    `<p>${link(p, MARKS.box, '<strong>🛒 See prices on WiseGuide →</strong>')}</p>`,
    '<p><em>These links go to WiseGuide, a shopping guide site we are connected with. Check the price and details there before you buy.</em></p>',
    '<hr>',
  ].join('');
}

const topNote = (p) => `<p><strong>Quick pick:</strong> ${link(p, MARKS.top, esc(p.title))} is one product that can help with this. See its price and details on WiseGuide.</p>`;
const shortName = (p) => p.title.split(/\s+/).slice(0, 3).join(' ');
const middleLine = (p) => `<p>Looking for a ready option? ${link(p, MARKS.middle, `See ${esc(shortName(p))} on WiseGuide`)}</p>`;

/** Names the product could be mentioned by in the text, longest first. */
function names(p) {
  return [p.title, [p.brand, p.model].filter(Boolean).join(' '), p.title.split(/\s+/).slice(0, 4).join(' '), p.brand]
    .map((s) => String(s || '').trim())
    .filter((s, i, all) => s.length >= 4 && all.indexOf(s) === i)
    .sort((a, b) => b.length - a.length);
}

/** Links the first plain mention of the product (not in a heading, link or caption). */
function linkFirstMention(html, p) {
  const parts = html.split(/(<[^>]+>)/);
  let blocked = 0;
  for (const name of names(p)) {
    const re = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    blocked = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (part.startsWith('<')) {
        if (/^<(a|h[1-6]|figcaption|th)\b/i.test(part)) blocked += 1;
        else if (/^<\/(a|h[1-6]|figcaption|th)>/i.test(part)) blocked = Math.max(0, blocked - 1);
        continue;
      }
      if (blocked) continue;
      const m = part.match(re);
      if (m) {
        parts[i] = `${part.slice(0, m.index)}${link(p, MARKS.inline, m[0])}${part.slice(m.index + m[0].length)}`;
        return parts.join('');
      }
    }
  }
  return html;
}

/** Adds the WiseGuide links a post does not have yet. */
export function withProductLinks(content, p) {
  const original = String(content || '');
  let html = original;
  if (!p?.wgUrl) return html;
  for (const [old, mark] of Object.entries(OLD)) html = html.split(`title="${old}"`).join(`title="${mark}"`);
  // Earlier posts had a full stop after the middle button.
  html = html.replace(new RegExp(`(title="${MARKS.middle}"[^>]*>[^<]*</a>)\\.`), '$1');
  if (!has(html, MARKS.box)) {
    const box = productBoxHtml(p);
    const at = html.search(/<h2[^>]*>\s*(sources|references|frequently asked|faq)/i);
    html = at >= 0 ? `${html.slice(0, at)}${box}${html.slice(at)}` : `${html}${box}`;
  }
  if (!has(html, MARKS.inline)) html = linkFirstMention(html, p);
  if (!has(html, MARKS.top)) {
    const end = html.indexOf('</p>');
    html = end >= 0 ? `${html.slice(0, end + 4)}${topNote(p)}${html.slice(end + 4)}` : `${topNote(p)}${html}`;
  }
  if (!has(html, MARKS.middle)) {
    // Before a section heading near the middle of the post (not before the box or sources).
    const boxAt = html.indexOf(`title="${MARKS.image}"`) >= 0 || html.indexOf(`title="${MARKS.box}"`) >= 0 ? html.lastIndexOf('<hr', Math.max(html.indexOf(`title="${MARKS.image}"`), html.indexOf(`title="${MARKS.box}"`))) : html.length;
    const heads = [...html.matchAll(/<h2[^>]*>/gi)].map((m) => m.index).filter((i) => i > html.indexOf(`title="${MARKS.top}"`) && i < boxAt);
    if (heads.length >= 2) {
      const at = heads[Math.floor(heads.length / 2)];
      html = `${html.slice(0, at)}${middleLine(p)}${html.slice(at)}`;
    }
  }
  return html === original ? original : sanitizeArticleHtml(html);
}
export const withProductBox = withProductLinks;

/** The WiseGuide product a job was asked to feature (from its instructions). */
export async function featuredProduct(job) {
  const url = String(job?.input?.instructions || '').match(WG_LINK)?.[0];
  return url ? Product.findOne({ wgUrl: url }) : null;
}

/** Adds the missing links to the post of one finished job. Returns true when something was added. */
export async function addProductBox(jobId) {
  const job = await ResearchJob.findById(jobId).select('input article').lean();
  if (!job?.article) return false;
  const p = await featuredProduct(job);
  if (!p?.wgUrl) return false;
  const a = await Article.findById(job.article);
  if (!a) return false;
  let next = withProductLinks(a.content, p);
  // Earlier product posts were aimed at a country; posts are not country based.
  const country = job.input?.country;
  if (country) {
    next = headingsWithoutCountry(next, country);
    const t = withoutCountry(a.title, country);
    const st = a.seo?.title ? withoutCountry(a.seo.title, country) : a.seo?.title;
    const og = a.seo?.ogTitle ? withoutCountry(a.seo.ogTitle, country) : a.seo?.ogTitle;
    if (t !== a.title || st !== a.seo?.title || og !== a.seo?.ogTitle) {
      a.title = t;
      if (a.seo) Object.assign(a.seo, { title: st, ogTitle: og });
      a.markModified('seo');
      a.content = next;
      await a.save();
      return true;
    }
  }
  if (next === a.content) return false;
  a.content = next;
  await a.save();
  logger.info({ article: String(a._id), product: p.slug }, 'WiseGuide product links added to the post');
  return true;
}

/** Posts from the last two weeks that feature a product, so earlier posts get the links they miss. */
export async function addMissingBoxes(now = new Date()) {
  const jobs = await ResearchJob.find({ 'input.instructions': /wiseguide\.shop\/product\//i, article: { $ne: null }, updatedAt: { $gte: new Date(now.getTime() - 14 * 86400000) } }).select('_id').limit(20).lean();
  let n = 0;
  for (const j of jobs) {
    // eslint-disable-next-line no-await-in-loop
    if (await addProductBox(j._id).catch(() => false)) n += 1;
  }
  return n;
}
