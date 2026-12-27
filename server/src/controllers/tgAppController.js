import { z } from 'zod';
import { Article, ResearchJob, SiteSettings, TelegramBot, User } from '../models/index.js';
import { logActivity } from '../services/activityService.js';
import { providerChain } from '../services/ai/providerService.js';
import { JobStartError, startAiJob } from '../services/ai/jobService.js';
import { usageSummary } from '../services/ai/usage.js';
import { analyticsOverview } from '../services/analyticsService.js';
import { startAutopilotPost } from '../services/autopilot/runner.js';
import { nextRunTime } from '../services/autopilot/schedule.js';
import { rotationOrder } from '../services/categories.js';
import { decide, load, newCover } from '../services/telegram/bot.js';
import { checkInitData } from '../services/telegram/miniApp.js';
import { htmlToText } from '../utils/content.js';
import { asyncHandler, badRequest, forbidden, notFound, unauthorized } from '../utils/http.js';

// The Telegram Mini App's API (/api/tg/...). The app sends Telegram's signed
// initData in the X-Telegram-Init-Data header; only the Telegram account
// that linked a chat (blog admin → Telegram) gets in, acting as the blog
// user who linked it, and only while that user is an active admin or editor.

export const requireTelegramUser = asyncHandler(async (req, _res, next) => {
  const { doc, token } = await load();
  if (!doc.enabled || !token) throw forbidden('The Telegram bot is turned off.');
  const signed = checkInitData(String(req.get('x-telegram-init-data') || ''), token);
  if (!signed) throw unauthorized('Open this app from the bot in Telegram (the sign-in has expired or is not from Telegram).');
  const chat = doc.chats.find((c) => c.fromId === String(signed.user.id));
  if (!chat) throw forbidden('This Telegram account is not linked. In the blog admin → Telegram, click "Link my Telegram".');
  const user = await User.findOne({ _id: chat.user, active: true });
  if (!user || !['admin', 'editor'].includes(user.role)) throw forbidden('The blog account linked to this Telegram can no longer manage posts.');
  req.tgChat = chat;
  req.user = user;
  next();
});

async function siteBase() {
  const url = ((await SiteSettings.getSingleton()).siteUrl || '').replace(/\/+$/, '');
  return /^https?:\/\//i.test(url) ? url : '';
}

function postView(a, base) {
  const words = htmlToText(a.content || '').split(/\s+/).filter(Boolean).length;
  const cover = a.featuredImage?.url || '';
  return {
    id: String(a._id),
    title: a.title,
    excerpt: (a.excerpt || '').slice(0, 240),
    status: a.status,
    cover: cover.startsWith('/') && base ? `${base}${cover}` : cover,
    words,
    sources: a.sources?.length || 0,
    publishedAt: a.publishedAt || null,
    updatedAt: a.updatedAt,
    url: a.status === 'published' && base ? `${base}/blog/${a.slug}` : '',
    adminUrl: base ? `${base}/admin/articles/${a._id}/edit` : '',
  };
}

export const overview = asyncHandler(async (req, res) => {
  const s = await SiteSettings.getSingleton();
  const ap = s.autopilot;
  const now = new Date();
  const [pending, writer, research, images, next, day, week, running, ai1, ai30, bot] = await Promise.all([
    Article.countDocuments({ status: 'pending_approval' }),
    providerChain(s.ai, 'writer'),
    providerChain(s.ai, 'research'),
    providerChain(s.ai, 'image'),
    rotationOrder(ap),
    analyticsOverview(1),
    analyticsOverview(7),
    ResearchJob.find({ status: { $in: ['queued', 'running'] } }).sort({ createdAt: -1 }).limit(5).select('input.topic input.siteUrl status createdAt').lean(),
    usageSummary(new Date(now.getTime() - 86400000), now),
    usageSummary(new Date(now.getTime() - 30 * 86400000), now),
    TelegramBot.findOne({ key: 'telegram' }).select('summaryTime notify').lean(),
  ]);
  const names = (c) => c.chain.map((p) => p.info.name.replace(/ \(.*\)$/, '')).slice(0, 4);
  const top = week.mostRead[0] || week.mostViewed[0];
  res.json({
    site: { name: s.siteName, url: await siteBase() },
    me: { name: req.user.name, role: req.user.role },
    pending,
    autopilot: { enabled: ap.enabled, postsPerDay: ap.postsPerDay, nextRunAt: ap.enabled ? ap.nextRunAt : null, nextCategory: next[0]?.name || '', lastResult: (ap.lastResult || '').slice(0, 300), timezone: ap.timezone || 'UTC' },
    providers: { writer: names(writer), research: names(research), images: names(images) },
    stats: {
      today: { views: day.totals.views, reads: day.totals.reads },
      week: { views: week.totals.views, reads: week.totals.reads, readRate: week.totals.readRate },
      top: top ? { title: top.title, views: top.views, reads: top.reads } : null,
    },
    ai: { day: ai1.total, month: ai30.total, providers: ai30.providers.slice(0, 6).map((p) => ({ name: p.name, calls: p.calls, promptTokens: p.promptTokens, outputTokens: p.outputTokens, costUsd: p.costUsd, freePlan: p.freePlan })) },
    summary: { time: bot?.summaryTime || '20:00', on: bot?.notify?.dailySummary !== false, canChange: req.user.role === 'admin' },
    running: running.map((j) => ({ id: String(j._id), topic: j.input?.topic || j.input?.siteUrl || '', status: j.status, createdAt: j.createdAt })),
  });
});

export const listPosts = asyncHandler(async (req, res) => {
  const which = req.query.which === 'recent' ? 'recent' : 'pending';
  const base = await siteBase();
  const items =
    which === 'pending'
      ? await Article.find({ status: 'pending_approval' }).sort({ updatedAt: -1 }).limit(20).lean()
      : await Article.find({ status: 'published', translationOf: null }).sort({ publishedAt: -1 }).limit(20).lean();
  res.json({ which, items: items.map((a) => postView(a, base)) });
});

const ACTIONS = { publish: 'a', reject: 'r' };

export const postAction = asyncHandler(async (req, res) => {
  const { id, action } = req.params;
  if (!/^[a-f0-9]{24}$/i.test(id)) throw notFound('That post no longer exists.');
  let result;
  if (action === 'photo') result = await newCover(id, req.tgChat);
  else if (ACTIONS[action]) result = await decide(id, ACTIONS[action], req.tgChat);
  else throw notFound('Unknown action');
  if (!result.ok) throw badRequest(result.text);
  const article = await Article.findById(id).lean();
  res.json({ message: result.text.replace(/ \(.*\)$/, ''), post: article ? postView(article, await siteBase()) : null });
});

export const autopilotSchema = z.object({ enabled: z.boolean() });

export const setAutopilot = asyncHandler(async (req, res) => {
  const s = await SiteSettings.getSingleton();
  const on = req.body.enabled;
  s.autopilot.enabled = on;
  s.autopilot.nextRunAt = on ? nextRunTime(new Date(), s.autopilot) : null;
  await s.save();
  await logActivity(req, 'autopilot.update', { summary: `Autopilot turned ${on ? 'on' : 'off'} from the Telegram app` });
  res.json({ enabled: on, nextRunAt: s.autopilot.nextRunAt });
});

export const runAutopilot = asyncHandler(async (req, res) => {
  try {
    const job = await startAutopilotPost('Telegram app');
    res.status(201).json({ message: `Started: ${job.input.topic}`, jobId: String(job._id) });
  } catch (err) {
    throw badRequest(`Could not start a post: ${err.message}`);
  }
});

export const siteSchema = z.object({
  url: z.string().trim().min(3).max(500),
  sponsored: z.boolean().optional(),
  notes: z.string().trim().max(3000).optional(),
});

export const siteArticle = asyncHandler(async (req, res) => {
  let address = req.body.url;
  if (!/^https?:\/\//i.test(address)) address = `https://${address}`;
  let url;
  try {
    url = new URL(address);
    if (!url.hostname.includes('.')) throw new Error('no domain');
  } catch {
    throw badRequest(`"${req.body.url}" is not a website address.`);
  }
  try {
    const job = await startAiJob({ siteUrl: url.toString(), sponsored: Boolean(req.body.sponsored), instructions: req.body.notes || '' }, { user: req.user });
    res.status(201).json({ message: `Reading ${url.hostname}. The draft will come to Telegram for approval in about 5–10 minutes.`, jobId: String(job._id) });
  } catch (err) {
    if (err instanceof JobStartError) throw badRequest(err.message);
    throw err;
  }
});

export const summarySchema = z.object({ time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 20:00').optional(), on: z.boolean().optional() });

export const setSummary = asyncHandler(async (req, res) => {
  if (req.user.role !== 'admin') throw forbidden('Only an administrator can change the daily summary.');
  const $set = {};
  if (req.body.time) Object.assign($set, { summaryTime: req.body.time, summaryTimeChosen: true });
  if (typeof req.body.on === 'boolean') $set['notify.dailySummary'] = req.body.on;
  if (!Object.keys($set).length) throw badRequest('Nothing to change.');
  await TelegramBot.updateOne({ key: 'telegram' }, { $set });
  const doc = await TelegramBot.findOne({ key: 'telegram' }).select('summaryTime notify').lean();
  await logActivity(req, 'telegram.update', { summary: `Daily summary ${doc.notify?.dailySummary === false ? 'off' : `at ${doc.summaryTime}`} (from the Telegram app)` });
  res.json({ time: doc.summaryTime, on: doc.notify?.dailySummary !== false, canChange: true });
});
