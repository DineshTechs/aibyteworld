import { z } from 'zod';
import { Article, SiteSettings } from '../models/index.js';
import { logActivity } from '../services/activityService.js';
import { checkupPost, runCheckups } from '../services/seo/postCheckup.js';
import { asyncHandler, notFound } from '../utils/http.js';

// Post checkups (admin): settings, results, and "check now".

async function view() {
  const s = await SiteSettings.getSingleton();
  const cfg = s.autopilot?.checkup || {};
  const [items, checked, total] = await Promise.all([
    Article.find({ status: 'published', translationOf: null, 'checkup.at': { $exists: true } })
      .sort({ 'checkup.score': 1, 'checkup.at': -1 })
      .limit(100)
      .select('title slug publishedAt checkup')
      .lean(),
    Article.countDocuments({ status: 'published', translationOf: null, 'checkup.at': { $exists: true } }),
    Article.countDocuments({ status: 'published', translationOf: null }),
  ]);
  const avg = items.length ? Math.round(items.reduce((n, a) => n + (a.checkup.score || 0), 0) / items.length) : null;
  return {
    settings: { enabled: cfg.enabled !== false, perDay: cfg.perDay || 5, autoFix: cfg.autoFix !== false, time: cfg.time || '03:00', timezone: s.autopilot?.timezone || 'UTC' },
    lastRunAt: cfg.lastRunAt || null,
    lastResult: cfg.lastResult || '',
    checked,
    total,
    averageScore: avg,
    items: items.map((a) => ({ id: String(a._id), title: a.title, slug: a.slug, publishedAt: a.publishedAt, ...a.checkup })),
  };
}

export const getCheckups = asyncHandler(async (_req, res) => res.json(await view()));

export const checkupSettingsSchema = z.object({
  enabled: z.boolean(),
  perDay: z.number().int().min(1).max(50),
  autoFix: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, for example 03:00'),
});

export const updateCheckupSettings = asyncHandler(async (req, res) => {
  const b = req.body;
  await SiteSettings.updateOne({ key: 'site' }, { $set: { 'autopilot.checkup.enabled': b.enabled, 'autopilot.checkup.perDay': b.perDay, 'autopilot.checkup.autoFix': b.autoFix, 'autopilot.checkup.time': b.time } });
  await logActivity(req, 'autopilot.update', { summary: `Post checkups ${b.enabled ? `on: ${b.perDay} a day at ${b.time}, ${b.autoFix ? 'safe fixes made automatically' : 'report only'}` : 'off'}` });
  res.json(await view());
});

export const runCheckupsNow = asyncHandler(async (req, res) => {
  const cfg = (await SiteSettings.getSingleton()).autopilot?.checkup || {};
  const count = Math.min(Number(req.body?.count) || cfg.perDay || 5, 20);
  const summary = await runCheckups({ count, autoFix: cfg.autoFix !== false, user: req.user });
  res.json({ message: `${summary.checked} post(s) checked, ${summary.fixed} fix(es) made.`, ...(await view()) });
});

export const checkupOne = asyncHandler(async (req, res) => {
  const fix = req.body?.fix !== false;
  const r = await checkupPost(req.params.id, { autoFix: fix, user: req.user });
  if (!r) throw notFound('Article not found');
  res.json({ item: r });
});
