import mongoose from 'mongoose';

// AI usage per hour, provider and model: calls, tokens in (prompt) and out,
// and web searches. Kept for about 13 months.
const aiUsageSchema = new mongoose.Schema(
  {
    hour: { type: Date, required: true }, // start of the hour (UTC)
    provider: { type: String, required: true },
    model: { type: String, default: '' },
    calls: { type: Number, default: 0 },
    promptTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    searches: { type: Number, default: 0 },
  },
  { versionKey: false },
);
aiUsageSchema.index({ hour: 1, provider: 1, model: 1 }, { unique: true });
aiUsageSchema.index({ hour: 1 }, { expireAfterSeconds: 400 * 24 * 3600, name: 'ai_usage_ttl' });

export const AiUsage = mongoose.model('AiUsage', aiUsageSchema);
