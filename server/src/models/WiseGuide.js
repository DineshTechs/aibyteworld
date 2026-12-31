import mongoose from 'mongoose';

// Connection to WiseGuide's Product API (https://wiseguide.shop/api/v1, docs/PRODUCT-API.md
// in the refProject repo). The key is stored encrypted, like AI provider keys.
const wiseGuideSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'wiseguide', unique: true },
    enabled: { type: Boolean, default: false },
    baseUrl: { type: String, default: 'https://wiseguide.shop/api/v1' },
    apiKey: { iv: String, tag: String, data: String },
    apiKeyHint: { type: String, default: '' },
    lastSyncAt: Date, // start of the last successful sync (for updatedSince)
    lastFullSyncAt: Date,
    lastResult: { type: String, default: '' },
    // Product pages: written for new products automatically (they wait for approval)
    autoPages: { type: Boolean, default: true },
    pagesPerDay: { type: Number, default: 3, min: 0, max: 20 },
    // Daily problem-solving post featuring one product
    dailyPost: {
      enabled: { type: Boolean, default: false },
      time: { type: String, default: '17:00' }, // Autopilot time zone
      lastDay: { type: String, default: '' },
      lastResult: { type: String, default: '' },
    },
  },
  { timestamps: true },
);

wiseGuideSchema.statics.getSingleton = async function getSingleton() {
  return this.findOneAndUpdate({ key: 'wiseguide' }, { $setOnInsert: { key: 'wiseguide' } }, { new: true, upsert: true, setDefaultsOnInsert: true });
};

export const WiseGuide = mongoose.model('WiseGuide', wiseGuideSchema);
