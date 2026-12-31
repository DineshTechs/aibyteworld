import { logger } from '../../config/logger.js';
import { Article, SiteSettings } from '../../models/index.js';
import { excerptFrom, htmlToText, sanitizeArticleHtml, withoutCitationMarks } from '../../utils/content.js';
import { descriptionFromText, headingsWithoutCountry, looksCut, repairTitle, smartDescription, smartTitle, tidySpacing, withoutCountry } from '../../utils/seoText.js';
import { extractFaq, readability } from '../../utils/writingQuality.js';
import { logActivity } from '../activityService.js';
import { guessCategories } from '../categories.js';
import { replaceArticleCover, SpinError } from '../images/coverSpin.js';
import { photoMatch } from '../images/imageService.js';
import { afterUpdate } from '../publishHooks.js';
import { countInternalLinks, linkNewContent } from './internalLinks.js';

// Post checkups: Autopilot looks at published posts again, a few a day, and
// checks their SEO and readability. Safe, mechanical fixes are made at once
// when "fix automatically" is on: search titles cut mid-phrase, missing or
// weak meta descriptions (taken from the post's own sentences), stray spaces
// before punctuation, excerpts with citation numbers, missing alt text,
// missing categories, a missing cover photo and too few internal links.
// Nothing is invented and the facts are never changed. Problems that need
// rewriting (a thin or out-of-date post) are only reported, with Refresh Old
// Posts as the way to fix them, where the new version waits for approval.
// These are guidelines; no checkup can promise rankings.

const SPIN_CODES = ['cover_missing', 'cover_licence', 'cover_off_topic']; // fixed by finding a new cover
const SEVERITY_COST = { high: 15, medium: 7, low: 3 };
const DAY = 86400000;
const YEAR_RE = /\b(20[12]\d)\b/g;

// Stray spaces before punctuation in the text between tags (not in code).
export function tidyHtmlSpacing(html) {
  return String(html || '')
    .split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/i)
    .map((part, i) => (i % 2 ? part : part.replace(/([^\s>])[ \t]+([.,;:!?])(?=[\s<]|$)/g, '$1$2')))
    .join('');
}

// Images in the post body without alt text get the nearest heading (or the title).
export function fillMissingAlt(html, title) {
  let heading = title;
  let count = 0;
  const out = String(html || '').replace(/<h[23][^>]*>([\s\S]*?)<\/h[23]>|<img\b[^>]*>/gi, (tag, h) => {
    if (h !== undefined) {
      heading = htmlToText(h) || heading;
      return tag;
    }
    if (/\salt="[^"]+"/i.test(tag)) return tag;
    count += 1;
    const alt = String(heading).replace(/"/g, '').slice(0, 125);
    return /\salt=""/i.test(tag) ? tag.replace(/\salt=""/i, ` alt="${alt}"`) : tag.replace(/<img\b/i, `<img alt="${alt}"`);
  });
  return { html: out, count };
}

// What the saved photo credit says: its title (in quotes), licence, and
// whether it came from an open library (Flickr, Wikimedia Commons...).
export function coverInfo(img) {
  const text = htmlToText(img?.credit || '');
  const title = (text.match(/"([^"]{3,200})"/) || [])[1] || '';
  const licence = (text.match(/\b(CC[\s-]?BY[\w\s.-]*?\d\.\d|CC0|Public domain)\b/i) || [])[1] || '';
  return {
    title,
    licence,
    open: /flickr\.com|wikimedia\.org|wikipedia\.org|openverse|stocksnap|rawpixel/i.test(img?.credit || '') || /\bCC\b|CC0|CC BY/.test(text),
    noDerivatives: /\bnd\b|by-nd|NoDerivs/i.test(`${licence} ${img?.credit || ''}`),
  };
}

/**
 * Checks one post. Returns { score, issues, fixes } where fixes are the
 * changes that can be made safely without rewriting ($set fields), and each
 * issue says whether it is fixed automatically ("auto"), needs a refresh
 * ("refresh") or the editor ("manual").
 */
export function auditPost(a, { now = new Date(), country = '' } = {}) {
  const issues = [];
  const set = {};
  const add = (code, severity, message, fix = 'manual') => issues.push({ code, severity, message, fix });
  const text = htmlToText(a.content || '');
  const words = text ? text.split(/\s+/).length : 0;
  const kw = String(a.seo?.focusKeyword || '').trim();
  const kwl = kw.toLowerCase();

  // The site's country belongs in the content, not in the title or headings.
  if (country) {
    const changes = {};
    const t = withoutCountry(a.title, country);
    if (t !== a.title) changes.title = t;
    for (const k of ['title', 'ogTitle']) {
      const v = a.seo?.[k];
      const w = v ? withoutCountry(v, country) : v;
      if (w !== v) changes[`seo.${k}`] = w;
    }
    const html = headingsWithoutCountry(a.content, country);
    if (html !== a.content) changes.content = html;
    if (Object.keys(changes).length) {
      Object.assign(set, changes);
      add('country_heading', 'medium', `"${country}" was taken out of the ${['title', 'search title', 'headings'].filter((_, i) => [changes.title, changes['seo.title'] || changes['seo.ogTitle'], changes.content][i]).join(', ')}.`, 'auto');
    }
  }

  // Search title
  const seoTitle = set['seo.title'] || a.seo?.title || '';
  if (!seoTitle) {
    set['seo.title'] = smartTitle(set.title || a.title, 60);
    add('seo_title_missing', 'high', 'No search title; one was made from the post title.', 'auto');
  } else {
    const repaired = repairTitle(seoTitle, [a.seo?.ogTitle, a.title]);
    if (repaired.cut || seoTitle.length > 65) {
      const better = repaired.cut ? repaired.fix : smartTitle(seoTitle, 60);
      if (better && better !== seoTitle && !looksCut(better)) {
        set['seo.title'] = better;
        add('seo_title_cut', 'high', `The search title "${seoTitle}" was cut mid-phrase or too long; now "${better}".`, 'auto');
      } else add('seo_title_cut', 'medium', `The search title "${seoTitle}" looks cut off. Write a complete title of up to 60 characters.`);
    }
  }
  const finalTitle = set['seo.title'] || seoTitle;
  if (kw && !finalTitle.toLowerCase().includes(kwl) && !a.title.toLowerCase().includes(kwl)) add('keyword_title', 'low', `The focus keyword "${kw}" is not in the title.`);
  if (a.seo?.ogTitle && looksCut(a.seo.ogTitle, [a.title])) {
    set['seo.ogTitle'] = smartTitle(a.title, 70);
    add('og_title_cut', 'low', 'The social title was cut mid-phrase; fixed.', 'auto');
  }

  // Meta description
  const desc = a.seo?.description || '';
  const descOk = desc.length >= 110 && desc.length <= 160 && (!kw || desc.toLowerCase().includes(kwl));
  if (!descOk) {
    // Sentences from the paragraphs only (headings would run into them), without citation numbers.
    const paraText = withoutCitationMarks((String(a.content || '').match(/<p[^>]*>[\s\S]*?<\/p>/gi) || []).map(htmlToText).join(' '));
    const fromText = descriptionFromText(paraText, kw, 155);
    const candidate = fromText && fromText.length >= 50 ? fromText : !desc ? smartDescription(withoutCitationMarks(a.excerpt) || paraText, 155) : '';
    const why = !desc ? 'missing' : desc.length < 110 ? `short (${desc.length} characters)` : desc.length > 160 ? `long (${desc.length} characters)` : `without the focus keyword "${kw}"`;
    if (candidate && candidate !== desc) {
      set['seo.description'] = candidate;
      add('meta_description', 'medium', `The meta description was ${why}; replaced with the post's own sentence${fromText ? ' that names the focus keyword' : ''}.`, 'auto');
    } else add('meta_description', desc ? 'low' : 'medium', `The meta description is ${why}. Write 120–160 characters that name "${kw || 'the topic'}".`);
  }

  // Text: stray spaces before punctuation, FAQ, excerpt
  const base = set.content || a.content;
  const tidy = tidyHtmlSpacing(base);
  const alt = fillMissingAlt(tidy, a.title);
  if (alt.html !== base) {
    set.content = sanitizeArticleHtml(alt.html);
    if (tidy !== base) add('spacing', 'low', 'Stray spaces before punctuation (left by removed citation numbers) were removed.', 'auto');
    if (alt.count) add('image_alt', 'medium', `${alt.count} image(s) had no alt text; the nearest heading was used.`, 'auto');
  }
  const faq = extractFaq(set.content || a.content);
  const faqNow = (a.seo?.faq || []).map((f) => `${f.question}|${f.answer}`).join('\n');
  if (faq.length && faq.map((f) => `${f.question}|${f.answer}`).join('\n') !== faqNow) {
    set['seo.faq'] = faq;
    add('faq_spacing', 'low', 'The FAQ answers for search results were tidied.', 'auto');
  }
  if (!a.excerpt || /\[\d+/.test(a.excerpt)) {
    set.excerpt = excerptFrom(a.excerpt ? withoutCitationMarks(a.excerpt) : text);
    add('excerpt', 'low', a.excerpt ? 'The excerpt had citation numbers; removed.' : 'No excerpt; one was made from the opening.', 'auto');
  }

  // Images
  const cover = coverInfo(a.featuredImage);
  if (!a.featuredImage?.url) add('cover_missing', 'high', 'No cover photo (needed for Google Discover and social shares).', 'auto');
  else if (cover.noDerivatives) add('cover_licence', 'high', `The cover photo's licence (${cover.licence}) does not allow changes, but photos are resized and cropped. A new photo is found.`, 'auto');
  else if (cover.open && cover.title && photoMatch({ open: true, alt: '', keywords: '', credit: { title: cover.title } }, `${kw || a.title}`) === 0 && photoMatch({ open: true, alt: '', keywords: '', credit: { title: cover.title } }, a.title) === 0) {
    add('cover_off_topic', 'medium', `The cover photo ("${cover.title.slice(0, 80)}") does not seem to match the post. A better one is searched for; the current one stays if none is found.`, 'auto');
  }
  else if (!a.featuredImage.alt) {
    set['featuredImage.alt'] = String(a.title).slice(0, 125);
    add('cover_alt', 'medium', 'The cover photo had no alt text; the title was used.', 'auto');
  }
  const inlineImages = (String(a.content || '').match(/<img\b/gi) || []).length;
  if (words >= 900 && inlineImages === 0) add('no_inline_images', 'low', `${words} words and no picture in the text. A photo or two between sections helps readers keep going.`);

  // Structure and reading
  const h2 = (String(a.content || '').match(/<h2\b/gi) || []).length;
  if (h2 < 2) add('headings', 'medium', `Only ${h2} section heading(s). Readers and search engines use H2 headings to scan the post.`);
  if (kw) {
    const first = htmlToText((String(a.content || '').match(/<p[^>]*>[\s\S]*?<\/p>/i) || [''])[0]).toLowerCase();
    if (!first.includes(kwl) && !text.slice(0, 600).toLowerCase().includes(kwl)) add('keyword_intro', 'low', `The focus keyword "${kw}" does not appear in the opening.`);
  }
  const r = readability(a.content || '');
  if (r.avgSentenceLength > 24) add('long_sentences', 'low', `Sentences average ${r.avgSentenceLength} words; under 20 reads more easily.`);
  if (words < 700) add('thin', 'high', `Only ${words} words. A refresh can expand it with new research.`, 'refresh');
  const links = countInternalLinks(a.content || '');
  if (links < 3) add('internal_links', 'medium', `${links} link(s) to other posts on the site. Links to related posts keep readers on the site.`, 'auto');
  if (!a.categories?.length) add('category', 'medium', 'No category.', 'auto');

  // Freshness
  const since = new Date(a.refreshedAt || a.publishedAt || now);
  const ageDays = Math.floor((now - since) / DAY);
  const years = [...new Set((`${a.title} ${text.slice(0, 1500)}`.match(YEAR_RE) || []).map(Number))];
  const thisYear = now.getUTCFullYear();
  if (ageDays > 180) add('stale', 'medium', `${a.refreshedAt ? 'Last updated' : 'Published'} ${Math.round(ageDays / 30)} months ago. A refresh brings the facts up to date.`, 'refresh');
  else if (years.length && Math.max(...years) < thisYear && /\b(20[12]\d)\b/.test(a.title)) add('old_year', 'medium', `The title names ${Math.max(...years)}. A refresh can update it for ${thisYear}.`, 'refresh');
  if (!/<h2[^>]*>\s*(frequently asked questions|faqs?)\b/i.test(a.content || '') && words >= 600) add('no_faq', 'low', 'No "Frequently asked questions" section (it can appear in search results).');

  return { issues, fixes: set, words, links };
}

export const scoreOf = (issues, fixedCodes = new Set()) => Math.max(0, 100 - issues.filter((i) => !fixedCodes.has(i.code)).reduce((sum, i) => sum + SEVERITY_COST[i.severity], 0));

/**
 * Checks a post and, with autoFix, makes the safe fixes. Writes only if
 * nobody changed the post meanwhile. Returns the saved checkup.
 */
export async function checkupPost(articleId, { autoFix = true, user = null, now = new Date() } = {}) {
  const a = await Article.findById(articleId).lean();
  if (!a) return null;
  const country = (await SiteSettings.getSingleton()).autopilot?.country || '';
  const { issues, fixes } = auditPost(a, { now, country });
  const fixed = [];
  const notes = [];
  if (autoFix) {
    const set = { ...fixes };
    // Internal links to related posts, from the site's own posts.
    if (issues.some((i) => i.code === 'internal_links')) {
      try {
        const { html, added } = await linkNewContent(set.content || a.content, { excludeIds: [a._id], language: a.language || 'en', categories: a.categories || [], tags: a.tags || [] });
        if (added.length) {
          set.content = sanitizeArticleHtml(html);
          notes.push(`${added.length} link(s) to related posts`);
        } else issues.find((i) => i.code === 'internal_links').fix = 'manual';
      } catch (err) {
        logger.warn({ err: err.message }, 'Checkup: internal links failed');
      }
    }
    if (issues.some((i) => i.code === 'category')) {
      const cats = await guessCategories({ title: a.title, keyword: a.seo?.focusKeyword || '', text: htmlToText(a.content).slice(0, 3000) });
      if (cats.length) set.categories = cats;
    }
    if (Object.keys(set).length) {
      const res = await Article.updateOne(
        { _id: a._id, updatedAt: a.updatedAt },
        { $set: set, $push: { history: { action: 'updated', at: now, note: `Post checkup: ${issues.filter((i) => i.fix === 'auto').map((i) => i.code).join(', ')}`.slice(0, 300) } } },
      );
      if (res.modifiedCount === 1) {
        for (const i of issues) if (i.fix === 'auto' && !SPIN_CODES.includes(i.code) && (i.code !== 'category' || set.categories)) fixed.push(i.code);
        if (a.status === 'published') afterUpdate(a._id);
      }
    }
    // A missing, unsuitable or wrongly licensed cover: find another (the same search as the Spin button).
    const coverIssue = issues.find((i) => SPIN_CODES.includes(i.code));
    if (coverIssue) {
      try {
        const runAs = (await SiteSettings.getSingleton()).autopilot?.runAs || a.author;
        await replaceArticleCover(a._id, user || { _id: runAs, name: 'Autopilot' }, { via: 'Post checkup' });
        fixed.push(coverIssue.code);
      } catch (err) {
        if (!(err instanceof SpinError)) throw err;
        coverIssue.message += ` No new photo found: ${err.message.slice(0, 120)}`;
        coverIssue.fix = 'manual';
      }
    }
  }
  const fixedSet = new Set(fixed);
  const checkup = {
    at: now,
    score: scoreOf(issues, fixedSet),
    issues: issues.map((i) => ({ ...i, fixed: fixedSet.has(i.code) })),
    fixed: fixed.length,
  };
  await Article.updateOne({ _id: a._id }, { $set: { checkup } });
  if (fixed.length) await logActivity({ user: user || { _id: a.author, name: 'Autopilot' } }, 'article.checkup', { entityType: 'Article', entityId: a._id, summary: `"${a.title}": post checkup fixed ${fixed.length} issue(s)${notes.length ? ` (${notes.join(', ')})` : ''}` });
  return { id: String(a._id), title: a.title, slug: a.slug, ...checkup };
}

/** The posts to check next: never checked first, then the longest ago. */
export async function nextToCheck(limit) {
  return Article.find({ status: 'published', publishedAt: { $lte: new Date() }, translationOf: null })
    .sort({ 'checkup.at': 1, publishedAt: 1 })
    .limit(limit)
    .select('_id')
    .lean();
}

/** Checks up to `count` posts. Returns a summary. */
export async function runCheckups({ count, autoFix, user = null, now = new Date() }) {
  const posts = await nextToCheck(count);
  const results = [];
  for (const p of posts) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const r = await checkupPost(p._id, { autoFix, user, now });
      if (r) results.push(r);
    } catch (err) {
      logger.warn({ err: err.message, article: String(p._id) }, 'Post checkup failed');
    }
  }
  const fixed = results.reduce((n, r) => n + r.fixed, 0);
  const needRefresh = results.filter((r) => r.issues.some((i) => i.fix === 'refresh'));
  return { at: now, checked: results.length, fixed, needRefresh: needRefresh.length, results };
}

const localParts = (now, tz) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

/** Once a day after 03:00 (Autopilot time zone), when checkups are on. */
export async function checkupTick(now = new Date(), { notify } = {}) {
  const s = await SiteSettings.getSingleton();
  const cfg = s.autopilot?.checkup;
  if (!cfg?.enabled) return null;
  const { day, time } = localParts(now, s.autopilot.timezone || 'UTC');
  if (time < (cfg.time || '03:00') || cfg.lastRunDay === day) return null;
  const claimed = await SiteSettings.updateOne({ key: 'site', 'autopilot.checkup.lastRunDay': { $ne: day } }, { $set: { 'autopilot.checkup.lastRunDay': day } });
  if (claimed.modifiedCount !== 1) return null;
  // Catching up: while some published posts were never checked, check three
  // times as many a day (15–20), so a whole site is covered in days, not weeks.
  const neverChecked = await Article.countDocuments({ status: 'published', translationOf: null, 'checkup.at': { $exists: false } });
  const perDay = cfg.perDay || 5;
  const count = neverChecked > 0 ? Math.max(perDay, Math.min(Math.max(perDay * 3, 15), 20)) : perDay;
  const summary = await runCheckups({ count, autoFix: cfg.autoFix !== false, now });
  const line = `${summary.checked} checked, ${summary.fixed} fix(es) made${summary.needRefresh ? `, ${summary.needRefresh} need a refresh` : ''}`;
  await SiteSettings.updateOne({ key: 'site' }, { $set: { 'autopilot.checkup.lastResult': line, 'autopilot.checkup.lastRunAt': now } });
  if (notify && summary.checked) await notify(summary).catch(() => {});
  return summary;
}

export const plainIssue = (i) => tidySpacing(i.message);
