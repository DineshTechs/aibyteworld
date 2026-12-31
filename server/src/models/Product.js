import mongoose from 'mongoose';

// A product copied from WiseGuide (wiseguide.shop, the owner's product
// research site) through its Product API, plus the "problems it solves" page
// written for it here (/products/:slug). WiseGuide stays the source of the
// product data; the page waits for approval before it is shown.

const qa = new mongoose.Schema({ question: String, answer: String, source: { type: String, default: '' } }, { _id: false });

const productSchema = new mongoose.Schema(
  {
    wgId: { type: String, required: true, unique: true },
    slug: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    brand: { type: String, default: '' },
    model: { type: String, default: '' },
    shortDescription: { type: String, default: '' },
    overview: { type: String, default: '' },
    features: [String],
    highlights: [String],
    benefits: [String],
    useCases: [String],
    pros: [String],
    cons: [String],
    faqs: [qa],
    relatedSearchTerms: [String],
    specifications: [{ _id: false, name: String, value: String, group: String }],
    images: [{ _id: false, url: String, alt: String }],
    categories: [String],
    tags: [String],
    price: { type: String, default: '' }, // display text as WiseGuide shows it, e.g. "₹1,299"
    wgUrl: { type: String, default: '' }, // the product page on WiseGuide (where the buy buttons go)
    wgStatus: { type: String, default: 'PUBLISHED' },
    wgUpdatedAt: { type: Date },
    hidden: { type: Boolean, default: false }, // no longer published on WiseGuide
    syncedAt: { type: Date },
    // The page on this site
    page: {
      status: { type: String, enum: ['none', 'writing', 'pending_approval', 'published', 'rejected', 'failed'], default: 'none' },
      title: { type: String, default: '' },
      intro: { type: String, default: '' },
      html: { type: String, default: '' }, // sanitized
      problems: [{ _id: false, problem: String, how: String }],
      questions: [qa], // real search questions and their answers
      seoTitle: { type: String, default: '' },
      seoDescription: { type: String, default: '' },
      error: { type: String, default: '' },
      // While writing: what is happening now, and since when (shown in the admin).
      stage: { type: String, default: '' },
      startedAt: Date,
      generatedAt: Date,
      publishedAt: Date,
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    },
    lastPostAt: { type: Date }, // last daily problem-solving post about it
  },
  { timestamps: true },
);
productSchema.index({ 'page.status': 1, 'page.publishedAt': -1 });
productSchema.index({ lastPostAt: 1 });

export const Product = mongoose.model('Product', productSchema);
