import { logger } from '../../config/logger.js';
import { onAiUsage, PROVIDER_INFO } from '../../integrations/ai/index.js';
import { AIProvider, AiUsage } from '../../models/index.js';

// AI usage (tokens in and out, web searches) and an estimated cost.
//
// Cost uses only prices the admin entered (AI Usage page). Providers on a free
// plan with no prices entered count as $0. A paid provider with no prices
// is shown as "price not set" and left out of the total, so the total never
// includes a guessed price. The estimate is not a bill; the provider's own
// billing page is the real figure.

const hourOf = (d) => {
  const h = new Date(d);
  h.setUTCMinutes(0, 0, 0);
  return h;
};

export async function recordUsage({ provider, model = '', promptTokens = 0, outputTokens = 0, searches = 0 }, now = new Date()) {
  if (!provider) return;
  await AiUsage.updateOne(
    { hour: hourOf(now), provider, model: String(model).slice(0, 120) },
    { $inc: { calls: 1, promptTokens: Math.max(0, promptTokens | 0), outputTokens: Math.max(0, outputTokens | 0), searches: Math.max(0, searches | 0) } },
    { upsert: true },
  );
}

// Counts every call made through getAdapter (see integrations/ai/index.js).
onAiUsage((entry) => {
  recordUsage(entry).catch((err) => logger.warn({ err: err.message }, 'AI usage could not be counted'));
});

const priceOf = (pricing, info) => {
  const has = pricing && [pricing.inputPerM, pricing.outputPerM, pricing.perSearch].some((v) => typeof v === 'number');
  if (has) return { set: true, free: false, inputPerM: pricing.inputPerM || 0, outputPerM: pricing.outputPerM || 0, perSearch: pricing.perSearch || 0 };
  if (info?.free) return { set: false, free: true, inputPerM: 0, outputPerM: 0, perSearch: 0 };
  return null; // paid provider, prices not entered
};

const round = (n) => Math.round(n * 10000) / 10000;

/** Usage and estimated cost from `since` until `until`, in total and per provider. */
export async function usageSummary(since, until = new Date()) {
  const [rows, docs] = await Promise.all([
    AiUsage.aggregate([
      { $match: { hour: { $gte: hourOf(since), $lte: until } } },
      { $group: { _id: { provider: '$provider', model: '$model' }, calls: { $sum: '$calls' }, promptTokens: { $sum: '$promptTokens' }, outputTokens: { $sum: '$outputTokens' }, searches: { $sum: '$searches' } } },
    ]),
    AIProvider.find({}, 'key pricing').lean(),
  ]);
  const byKey = new Map();
  for (const r of rows) {
    const key = r._id.provider;
    const p = byKey.get(key) || { provider: key, name: PROVIDER_INFO[key]?.name || key, models: [], calls: 0, promptTokens: 0, outputTokens: 0, searches: 0 };
    p.calls += r.calls;
    p.promptTokens += r.promptTokens;
    p.outputTokens += r.outputTokens;
    p.searches += r.searches;
    if (r._id.model && !p.models.includes(r._id.model)) p.models.push(r._id.model);
    byKey.set(key, p);
  }
  const total = { calls: 0, promptTokens: 0, outputTokens: 0, searches: 0, costUsd: 0, unpriced: [] };
  const providers = [...byKey.values()].map((p) => {
    const price = priceOf(docs.find((d) => d.key === p.provider)?.pricing, PROVIDER_INFO[p.provider]);
    const costUsd = price ? round((p.promptTokens / 1e6) * price.inputPerM + (p.outputTokens / 1e6) * price.outputPerM + p.searches * price.perSearch) : null;
    total.calls += p.calls;
    total.promptTokens += p.promptTokens;
    total.outputTokens += p.outputTokens;
    total.searches += p.searches;
    if (costUsd === null) total.unpriced.push(p.name);
    else total.costUsd += costUsd;
    return { ...p, costUsd, priceSet: Boolean(price?.set), freePlan: Boolean(price?.free) };
  });
  total.costUsd = round(total.costUsd);
  providers.sort((a, b) => b.promptTokens + b.outputTokens - (a.promptTokens + a.outputTokens) || b.calls - a.calls);
  return { since: hourOf(since), until, total, providers };
}

export const fmtTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : String(n));
export const fmtUsd = (n) => (n === 0 ? '$0' : n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`);

/** One line for Telegram, e.g. "42 calls · 310k in / 52k out tokens · 6 searches · ≈$0.12". */
export function usageLine(total) {
  if (!total.calls) return 'no AI calls';
  const parts = [`${total.calls} calls`, `${fmtTokens(total.promptTokens)} in / ${fmtTokens(total.outputTokens)} out tokens`];
  if (total.searches) parts.push(`${total.searches} searches`);
  parts.push(`≈${fmtUsd(total.costUsd)}${total.unpriced.length ? ` + ${total.unpriced.join(', ')} (price not set)` : ''}`);
  return parts.join(' · ');
}
