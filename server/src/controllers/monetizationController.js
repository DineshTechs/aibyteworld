import mongoose from 'mongoose';
import { z } from 'zod';
import { AffiliateProduct, Category, Monetization } from '../models/index.js';
import { logActivity } from '../services/activityService.js';
import { ADSENSE_CLIENT_RE, AD_SLOT_RE, TAG_RE, isAmazonUrl } from '../services/monetization.js';
import { plainText } from '../utils/content.js';
import { asyncHandler, badRequest, notFound } from '../utils/http.js';

// Admin: Ads & Affiliates (Amazon Associates and Google AdSense).

const view = async () => {
  const m = await Monetization.getSingleton();
  const products = await AffiliateProduct.find().sort({ active: -1, updatedAt: -1 }).populate('categories', 'name').lean();
  return { settings: { amazon: m.amazon, adsense: m.adsense }, products };
};

export const getMonetization = asyncHandler(async (_req, res) => {
  res.json(await view());
});

const optional = (re, message) =>
  z
    .string()
    .trim()
    .refine((v) => v === '' || re.test(v), message);

export const monetizationSchema = z.object({
  amazon: z
    .object({
      enabled: z.boolean(),
      tag: optional(TAG_RE, 'An Amazon tracking ID looks like yourname-21').default(''),
      domain: z.enum(['amazon.in', 'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.ca', 'amazon.com.au', 'amazon.ae']).default('amazon.in'),
      autoTag: z.boolean().default(true),
      productBoxes: z.boolean().default(true),
      boxHeading: z.string().trim().min(2).max(80).default('Recommended on Amazon'),
      disclosure: z.string().trim().min(10, 'Amazon requires a disclosure statement').max(300),
    })
    .refine((a) => !a.enabled || a.tag, { message: 'Enter your Amazon tracking ID to turn Amazon on', path: ['tag'] })
    .optional(),
  adsense: z
    .object({
      enabled: z.boolean(),
      // Accepts "ca-pub-123…" or "pub-123…".
      client: z
        .string()
        .trim()
        .transform((v) => (v && !v.startsWith('ca-') ? `ca-${v}` : v))
        .refine((v) => v === '' || ADSENSE_CLIENT_RE.test(v), 'An AdSense publisher ID looks like ca-pub-1234567890123456')
        .default(''),
      inArticleSlot: optional(AD_SLOT_RE, 'An ad unit ID is a number like 1234567890').default(''),
      inArticleAfter: z.coerce.number().int().min(1).max(20).default(3),
      endSlot: optional(AD_SLOT_RE, 'An ad unit ID is a number like 1234567890').default(''),
    })
    .refine((a) => !a.enabled || a.client, { message: 'Enter your AdSense publisher ID to turn ads on', path: ['client'] })
    .optional(),
});

export const updateMonetization = asyncHandler(async (req, res) => {
  const m = await Monetization.getSingleton();
  const saved = m.toObject();
  const changes = [];
  if (req.body.amazon) {
    if (req.body.amazon.enabled !== saved.amazon.enabled) changes.push(`Amazon ${req.body.amazon.enabled ? 'on' : 'off'}`);
    m.set('amazon', { ...saved.amazon, ...req.body.amazon, disclosure: plainText(req.body.amazon.disclosure), boxHeading: plainText(req.body.amazon.boxHeading) });
  }
  if (req.body.adsense) {
    if (req.body.adsense.enabled !== saved.adsense.enabled) changes.push(`AdSense ${req.body.adsense.enabled ? 'on' : 'off'}`);
    m.set('adsense', { ...saved.adsense, ...req.body.adsense });
  }
  await m.save();
  await logActivity(req, 'monetization.update', { summary: `Ads & affiliates saved${changes.length ? `: ${changes.join(', ')}` : ''}` });
  res.json(await view());
});

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');
export const productSchema = z.object({
  title: z.string().trim().min(2).max(120),
  url: z
    .string()
    .trim()
    .max(1000)
    .refine((v) => /^https?:\/\//i.test(v) && isAmazonUrl(v), 'Paste the product link from Amazon (amazon.in/… or amzn.to/…)'),
  description: z.string().trim().max(300).default(''),
  imageUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || /^(\/uploads\/|https:\/\/)/.test(v), 'Use an uploaded image or an https:// address')
    .default(''),
  categories: z.array(objectId).max(20).default([]),
  keywords: z.array(z.string().trim().min(2).max(60)).max(20).default([]),
  active: z.boolean().default(true),
});

async function checkCategories(ids) {
  if (ids.length && (await Category.countDocuments({ _id: { $in: ids } })) !== new Set(ids).size) throw badRequest('A selected category does not exist');
}

const clean = (b) => ({ ...b, title: plainText(b.title), description: plainText(b.description), keywords: [...new Set(b.keywords.map((k) => plainText(k).toLowerCase()))] });

export const createProduct = asyncHandler(async (req, res) => {
  await checkCategories(req.body.categories);
  const item = await AffiliateProduct.create(clean(req.body));
  await logActivity(req, 'affiliate.create', { entityType: 'AffiliateProduct', entityId: item._id, summary: `Added affiliate product "${item.title}"` });
  res.status(201).json({ item });
});

export const updateProduct = asyncHandler(async (req, res) => {
  await checkCategories(req.body.categories);
  const item = await AffiliateProduct.findByIdAndUpdate(req.params.id, clean(req.body), { new: true, runValidators: true });
  if (!item) throw notFound('Product not found');
  await logActivity(req, 'affiliate.update', { entityType: 'AffiliateProduct', entityId: item._id, summary: `Updated affiliate product "${item.title}"` });
  res.json({ item });
});

export const deleteProduct = asyncHandler(async (req, res) => {
  const item = await AffiliateProduct.findByIdAndDelete(req.params.id);
  if (!item) throw notFound('Product not found');
  await logActivity(req, 'affiliate.delete', { entityType: 'AffiliateProduct', entityId: item._id, summary: `Removed affiliate product "${item.title}"` });
  res.json({ ok: true });
});
