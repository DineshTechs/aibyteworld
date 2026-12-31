import { logger } from '../../config/logger.js';
import { Article, Product, ResearchJob } from '../../models/index.js';
import { sanitizeArticleHtml } from '../../utils/content.js';

// The daily problem-solving post features one WiseGuide product. Writers
// don't always follow "link to it", so the server adds the product box with
// the WiseGuide button itself, once, to the post the job wrote.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const WG_LINK = /https:\/\/wiseguide\.shop\/product\/[a-z0-9-]+/i;
export const BOX_MARK = 'data-wg-box';

export function productBoxHtml(p) {
  const img = p.images?.[0];
  return sanitizeArticleHtml(
    [
      '<hr>',
      `<h3>A product that can help: ${esc(p.title)}</h3>`,
      img?.url ? `<figure><img src="${esc(img.url)}" alt="${esc(img.alt || p.title)}"><figcaption>${esc(p.title)}</figcaption></figure>` : '',
      p.shortDescription ? `<p>${esc(p.shortDescription)}</p>` : '',
      `<p><a href="${esc(p.wgUrl)}" rel="sponsored noopener" target="_blank" title="${BOX_MARK}"><strong>See prices and details on WiseGuide →</strong></a></p>`,
      '<p><em>This link goes to WiseGuide, a shopping guide site we are connected with. Check the price and details there before you buy.</em></p>',
      '<hr>',
    ].join(''),
  );
}

/** Puts the box before the sources or FAQ section, or at the end. */
export function withProductBox(content, p) {
  const html = String(content || '');
  if (html.includes(BOX_MARK) || !p?.wgUrl) return html;
  const box = productBoxHtml(p);
  const at = html.search(/<h2[^>]*>\s*(sources|references|frequently asked|faq)/i);
  return at >= 0 ? `${html.slice(0, at)}${box}${html.slice(at)}` : `${html}${box}`;
}

/** The WiseGuide product a job was asked to feature (from its instructions). */
export async function featuredProduct(job) {
  const url = String(job?.input?.instructions || '').match(WG_LINK)?.[0];
  return url ? Product.findOne({ wgUrl: url }) : null;
}

/** Adds the box to the post of one finished job. Returns true when it was added. */
export async function addProductBox(jobId) {
  const job = await ResearchJob.findById(jobId).select('input article').lean();
  if (!job?.article) return false;
  const p = await featuredProduct(job);
  if (!p?.wgUrl) return false;
  const a = await Article.findById(job.article);
  if (!a || String(a.content || '').includes(BOX_MARK)) return false;
  a.content = withProductBox(a.content, p);
  await a.save();
  logger.info({ article: String(a._id), product: p.slug }, 'WiseGuide product box added to the post');
  return true;
}

/** Posts from the last two weeks that feature a product but have no box yet (for example, written before this existed). */
export async function addMissingBoxes(now = new Date()) {
  const jobs = await ResearchJob.find({ 'input.instructions': /wiseguide\.shop\/product\//i, article: { $ne: null }, updatedAt: { $gte: new Date(now.getTime() - 14 * 86400000) } }).select('_id').limit(20).lean();
  let n = 0;
  for (const j of jobs) {
    // eslint-disable-next-line no-await-in-loop
    if (await addProductBox(j._id).catch(() => false)) n += 1;
  }
  return n;
}
