import mongoose from 'mongoose';

// Ads and affiliate links (one document): Amazon Associates and Google AdSense.
const monetizationSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'monetization', unique: true },
    amazon: {
      enabled: { type: Boolean, default: false },
      tag: { type: String, default: '', maxlength: 40 }, // tracking ID, e.g. yourname-21 (Amazon.in)
      domain: { type: String, default: 'amazon.in', maxlength: 40 }, // store for product links
      autoTag: { type: Boolean, default: true }, // add the tag to Amazon links in posts
      productBoxes: { type: Boolean, default: true }, // "Recommended on Amazon" under matching posts
      boxHeading: { type: String, default: 'Recommended on Amazon', maxlength: 80 },
      // Amazon requires this statement on the site and near affiliate links.
      disclosure: { type: String, default: 'As an Amazon Associate, we earn from qualifying purchases.', maxlength: 300 },
    },
    adsense: {
      enabled: { type: Boolean, default: false },
      client: { type: String, default: '', maxlength: 40 }, // ca-pub-XXXXXXXXXXXXXXXX
      inArticleSlot: { type: String, default: '', maxlength: 20 }, // ad unit IDs (optional; Auto ads need none)
      inArticleAfter: { type: Number, default: 3, min: 1, max: 20 }, // after this paragraph
      endSlot: { type: String, default: '', maxlength: 20 },
    },
  },
  { timestamps: true },
);

monetizationSchema.statics.getSingleton = async function getSingleton() {
  return this.findOneAndUpdate({ key: 'monetization' }, { $setOnInsert: { key: 'monetization' } }, { new: true, upsert: true, setDefaultsOnInsert: true });
};

export const Monetization = mongoose.model('Monetization', monetizationSchema);
