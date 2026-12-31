import { logger } from '../../config/logger.js';
import { Product, WiseGuide } from '../../models/index.js';
import { ApiError, apiFetch } from '../../utils/apiFetch.js';
import { decryptSecret } from '../../utils/crypto.js';

// WiseGuide Product API client (read only). Docs: refProject/docs/PRODUCT-API.md
//   GET /products?page&limit(<=100)&status&updatedSince&view=ids
//   GET /products/{id or slug}
// 120 requests a minute per key; a 429 carries Retry-After.

export async function connection() {
  const doc = await WiseGuide.getSingleton();
  const key = doc.apiKey?.data ? decryptSecret(doc.apiKey) : '';
  return { doc, key, base: String(doc.baseUrl || 'https://wiseguide.shop/api/v1').replace(/\/+$/, '') };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function wgGet(path, conn, { method = 'GET', body } = {}) {
  const { key, base } = conn;
  if (!key) throw new ApiError('No WiseGuide API key is saved. Add one in the admin → WiseGuide.');
  for (let attempt = 0; ; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const { data } = await apiFetch('WiseGuide', `${base}${path}`, { method, body, headers: { Authorization: `Bearer ${key}` }, timeoutMs: method === 'GET' ? 30000 : 90000 });
      return data;
    } catch (err) {
      if (err.status === 429 && attempt < 2 && method === 'GET') {
        // eslint-disable-next-line no-await-in-loop
        await sleep(30000);
        continue;
      }
      throw err;
    }
  }
}

const list = (v, max = 30) => (Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, max) : []);
const text = (v, max) => String(v ?? '').slice(0, max);

/** A WiseGuide API product as stored here. */
export function fromApi(p) {
  return {
    wgId: String(p.id),
    slug: String(p.slug || p.id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || String(p.id),
    title: text(p.title, 250),
    brand: text(p.brand, 120),
    model: text(p.model, 120),
    shortDescription: text(p.shortDescription, 600),
    overview: text(p.overview, 20000),
    features: list(p.features, 20),
    highlights: list(p.highlights, 15),
    benefits: list(p.benefits, 15),
    useCases: list(p.useCases, 15),
    pros: list(p.pros, 12),
    cons: list(p.cons, 12),
    faqs: (Array.isArray(p.faqs) ? p.faqs : []).filter((f) => f?.question && f?.answer).slice(0, 15).map((f) => ({ question: text(f.question, 300), answer: text(f.answer, 2000) })),
    relatedSearchTerms: list(p.relatedSearchTerms, 20),
    specifications: (Array.isArray(p.specifications) ? p.specifications : []).filter((s) => s?.name && s?.value).slice(0, 60).map((s) => ({ name: text(s.name, 120), value: text(s.value, 500), group: text(s.group, 80) })),
    images: (Array.isArray(p.images) ? p.images : []).filter((i) => /^https:\/\//.test(i?.url || '')).slice(0, 8).map((i) => ({ url: i.url, alt: text(i.alt, 250) })),
    categories: (Array.isArray(p.categories) ? p.categories : []).map((c) => c?.name).filter(Boolean).slice(0, 10),
    tags: list(p.tags, 20),
    price: text(p.price?.display || p.links?.find((l) => l.price?.display)?.price?.display || '', 40),
    wgUrl: /^https:\/\//.test(p.url || '') ? p.url : '',
    wgStatus: String(p.status || 'PUBLISHED').toUpperCase(),
    wgUpdatedAt: p.updatedAt ? new Date(p.updatedAt) : null,
    hidden: String(p.status || 'PUBLISHED').toUpperCase() !== 'PUBLISHED',
  };
}

export async function upsert(p, now = new Date()) {
  const doc = fromApi(p);
  // A slug used by another WiseGuide product here keeps its id at the end.
  const clash = await Product.exists({ slug: doc.slug, wgId: { $ne: doc.wgId } });
  if (clash) doc.slug = `${doc.slug}-${doc.wgId.slice(-6)}`;
  await Product.updateOne({ wgId: doc.wgId }, { $set: { ...doc, syncedAt: now } }, { upsert: true });
  return Product.findOne({ wgId: doc.wgId });
}

/**
 * Copies products from WiseGuide. The first time (or with full) every
 * published product; after that only those changed since the last sync.
 * Once a day it also hides products WiseGuide no longer lists.
 */
export async function syncProducts({ full = false, now = new Date() } = {}) {
  const conn = await connection();
  const { doc } = conn;
  const since = !full && doc.lastSyncAt ? doc.lastSyncAt : null;
  let page = 1;
  let changed = 0;
  for (;;) {
    const qs = new URLSearchParams({ page: String(page), limit: '100', status: since ? 'all' : 'published' });
    if (since) qs.set('updatedSince', since.toISOString());
    // eslint-disable-next-line no-await-in-loop
    const res = await wgGet(`/products?${qs}`, conn);
    for (const p of res?.data || []) {
      // eslint-disable-next-line no-await-in-loop
      await upsert(p, now);
      changed += 1;
    }
    if (!res?.totalPages || page >= res.totalPages || page >= 200) break;
    page += 1;
  }
  let removed = 0;
  const dayOld = !doc.lastFullSyncAt || now - doc.lastFullSyncAt > 20 * 3600000;
  if (full || dayOld) {
    const ids = new Set();
    for (let pg = 1; pg <= 500; pg += 1) {
      // eslint-disable-next-line no-await-in-loop
      const res = await wgGet(`/products?view=ids&status=published&limit=100&page=${pg}`, conn);
      for (const x of res?.data || []) ids.add(String(x.id));
      if (!res?.totalPages || pg >= res.totalPages) break;
    }
    if (ids.size) {
      const r = await Product.updateMany({ wgId: { $nin: [...ids] }, hidden: false }, { $set: { hidden: true } });
      removed = r.modifiedCount;
    }
    doc.lastFullSyncAt = now;
  }
  const total = await Product.countDocuments({ hidden: false });
  doc.lastSyncAt = now;
  doc.lastResult = `${changed} product(s) updated${removed ? `, ${removed} hidden (no longer on WiseGuide)` : ''}; ${total} in all.`;
  await doc.save();
  logger.info({ changed, removed, total }, 'WiseGuide products synced');
  return { changed, removed, total };
}
