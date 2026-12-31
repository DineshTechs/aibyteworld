import { z } from 'zod';
import { Product, WiseGuide } from '../models/index.js';
import { logActivity } from '../services/activityService.js';
import { connection, syncProducts, wgGet } from '../services/wiseguide/client.js';
import { decideProductPage, startDailyPost, writeProductPage } from '../services/wiseguide/problemPages.js';
import { startTrendingProblem } from '../services/wiseguide/trending.js';
import { encryptSecret } from '../utils/crypto.js';
import { asyncHandler, badRequest, notFound } from '../utils/http.js';

// WiseGuide (wiseguide.shop) connection, products and their problem pages (admin).

async function view() {
  const d = await WiseGuide.getSingleton();
  const [counts, items] = await Promise.all([
    Product.aggregate([{ $match: { hidden: false } }, { $group: { _id: '$page.status', n: { $sum: 1 } } }]),
    Product.find({ hidden: false }).sort({ updatedAt: -1 }).limit(300).select('title slug brand price wgUrl images page.status page.title page.error page.stage page.startedAt page.generatedAt page.publishedAt page.questions lastPostAt createdAt').lean(),
  ]);
  // What happens next on its own, so the admin can say when the next page is written.
  const since = new Date(Date.now() - 86400000);
  const writtenToday = await Product.countDocuments({ 'page.generatedAt': { $gte: since } });
  const order = { writing: 0, pending_approval: 1, failed: 2, none: 3, published: 4, rejected: 5 };
  items.sort((a, b) => (order[a.page?.status || 'none'] ?? 9) - (order[b.page?.status || 'none'] ?? 9));
  return {
    auto: { writtenToday, leftToday: d.autoPages ? Math.max(0, d.pagesPerDay - writtenToday) : 0, waiting: counts.find((c) => (c._id || 'none') === 'none')?.n || 0 },
    settings: {
      enabled: d.enabled,
      baseUrl: d.baseUrl,
      hasKey: Boolean(d.apiKey?.data),
      apiKeyHint: d.apiKeyHint,
      autoPages: d.autoPages,
      pagesPerDay: d.pagesPerDay,
      dailyPost: { enabled: d.dailyPost?.enabled || false, time: d.dailyPost?.time || '17:00', lastResult: d.dailyPost?.lastResult || '' },
      trend: { enabled: d.trend?.enabled || false, time: d.trend?.time || '10:00', store: d.trend?.store || 'amazon', lastResult: d.trend?.lastResult || '' },
    },
    trends: [...(d.trends || [])].reverse().slice(0, 15).map((t) => ({ id: String(t._id), day: t.day, problem: t.problem, question: t.question, keyword: t.keyword, source: t.source, status: t.status, note: t.note, product: t.product ? String(t.product) : null, at: t.at })),
    lastSyncAt: d.lastSyncAt || null,
    lastResult: d.lastResult,
    counts: Object.fromEntries(counts.map((c) => [c._id || 'none', c.n])),
    items: items.map((p) => ({
      id: String(p._id),
      title: p.title,
      slug: p.slug,
      brand: p.brand,
      price: p.price,
      wgUrl: p.wgUrl,
      image: p.images?.[0]?.url || '',
      pageStatus: p.page?.status || 'none',
      pageTitle: p.page?.title || '',
      pageError: p.page?.error || '',
      stage: p.page?.stage || '',
      startedAt: p.page?.startedAt || null,
      questions: (p.page?.questions || []).map((q) => q.question),
      generatedAt: p.page?.generatedAt || null,
      publishedAt: p.page?.publishedAt || null,
      lastPostAt: p.lastPostAt || null,
    })),
  };
}

export const getWiseGuide = asyncHandler(async (_req, res) => res.json(await view()));

export const settingsSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string().trim().url().startsWith('https://', 'Use the https:// address').max(200),
  apiKey: z.string().trim().min(10).max(300).optional(),
  autoPages: z.boolean(),
  pagesPerDay: z.number().int().min(0).max(20),
  dailyPost: z.object({ enabled: z.boolean(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM') }),
  trend: z.object({ enabled: z.boolean(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'), store: z.enum(['amazon', 'flipkart']) }).optional(),
});

export const updateWiseGuide = asyncHandler(async (req, res) => {
  const b = req.body;
  const d = await WiseGuide.getSingleton();
  Object.assign(d, { enabled: b.enabled, baseUrl: b.baseUrl.replace(/\/+$/, ''), autoPages: b.autoPages, pagesPerDay: b.pagesPerDay });
  d.dailyPost.enabled = b.dailyPost.enabled;
  d.dailyPost.time = b.dailyPost.time;
  if (b.trend) Object.assign(d.trend, b.trend);
  if (b.apiKey) {
    d.apiKey = encryptSecret(b.apiKey);
    d.apiKeyHint = b.apiKey.slice(-4);
  }
  await d.save();
  await logActivity(req, 'wiseguide.update', { summary: `WiseGuide ${b.enabled ? 'on' : 'off'}${b.apiKey ? ', API key replaced' : ''}; pages ${b.autoPages ? `${b.pagesPerDay} a day` : 'by hand'}; daily post ${b.dailyPost.enabled ? `at ${b.dailyPost.time}` : 'off'}` });
  res.json(await view());
});

export const testWiseGuide = asyncHandler(async (_req, res) => {
  const conn = await connection();
  try {
    const r = await wgGet('/products?limit=1', conn);
    res.json({ ok: true, message: `Connected. WiseGuide has ${r?.total ?? 0} published product(s).` });
  } catch (err) {
    res.json({ ok: false, message: err.message });
  }
});

export const syncWiseGuide = asyncHandler(async (req, res) => {
  try {
    const r = await syncProducts({ full: Boolean(req.body?.full) });
    await logActivity(req, 'wiseguide.sync', { summary: `WiseGuide sync: ${r.changed} updated, ${r.removed} hidden, ${r.total} in all` });
    res.json({ message: `${r.changed} product(s) updated, ${r.total} in all.`, ...(await view()) });
  } catch (err) {
    throw badRequest(err.message);
  }
});

export const writePage = asyncHandler(async (req, res) => {
  const p = await Product.findById(req.params.id).select('_id page.status');
  if (!p) throw notFound('Product not found');
  if (p.page?.status === 'writing') throw badRequest('This page is being written already.');
  // Writing takes a minute or two: it continues after this answer, and Telegram says when it is ready.
  writeProductPage(p._id).catch(() => {});
  await logActivity(req, 'product.write', { entityType: 'Product', entityId: p._id, summary: 'Writing a product page' });
  res.status(202).json({ message: 'Writing the page. It will wait for your approval here and in Telegram.' });
});

export const decideSchema = z.object({ approve: z.boolean() });

export const decidePage = asyncHandler(async (req, res) => {
  const r = await decideProductPage(req.params.id, req.body.approve, req.user);
  if (!r.ok) throw badRequest(r.text);
  res.json({ message: r.text, ...(await view()) });
});

export const previewPage = asyncHandler(async (req, res) => {
  const p = await Product.findById(req.params.id).lean();
  if (!p) throw notFound('Product not found');
  res.json({ item: { id: String(p._id), title: p.title, slug: p.slug, wgUrl: p.wgUrl, images: p.images, page: p.page } });
});

export const dailyPostNow = asyncHandler(async (req, res) => {
  const r = await startDailyPost();
  if (!r.ok) throw badRequest(r.text);
  await logActivity(req, 'wiseguide.daily_post', { summary: r.text });
  res.status(201).json({ message: r.text, jobId: String(r.job._id) });
});

export const trendNow = asyncHandler(async (req, res) => {
  const r = await startTrendingProblem().catch((err) => ({ ok: false, text: err.message }));
  await logActivity(req, 'wiseguide.trend', { summary: `Trending problem: ${r.text}`.slice(0, 300) });
  if (!r.ok) throw badRequest(r.text);
  res.status(201).json({ message: r.text, ...(await view()) });
});

// ---------- Public ----------
const publicView = (p) => ({
  slug: p.slug,
  title: p.title,
  brand: p.brand,
  price: p.price,
  wgUrl: p.wgUrl,
  images: p.images || [],
  shortDescription: p.shortDescription,
  categories: p.categories,
  page: { title: p.page.title, intro: p.page.intro, html: p.page.html, problems: p.page.problems, questions: (p.page.questions || []).map(({ question, answer }) => ({ question, answer })), seoTitle: p.page.seoTitle, seoDescription: p.page.seoDescription, publishedAt: p.page.publishedAt, updatedAt: p.updatedAt },
});

export const publicProducts = asyncHandler(async (_req, res) => {
  const items = await Product.find({ hidden: false, 'page.status': 'published' }).sort({ 'page.publishedAt': -1 }).limit(200).select('slug title brand price images shortDescription page.title page.intro page.publishedAt').lean();
  res.json({ items: items.map((p) => ({ slug: p.slug, title: p.page.title || p.title, product: p.title, brand: p.brand, price: p.price, image: p.images?.[0]?.url || '', intro: p.page.intro, publishedAt: p.page.publishedAt })) });
});

export const publicProduct = asyncHandler(async (req, res) => {
  const p = await Product.findOne({ slug: req.params.slug, hidden: false, 'page.status': 'published' }).lean();
  if (!p) throw notFound('Product not found');
  const more = await Product.find({ _id: { $ne: p._id }, hidden: false, 'page.status': 'published', categories: { $in: p.categories || [] } }).limit(4).select('slug title page.title images').lean();
  res.json({ item: publicView(p), more: more.map((x) => ({ slug: x.slug, title: x.page.title || x.title, image: x.images?.[0]?.url || '' })) });
});
