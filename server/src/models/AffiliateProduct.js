import mongoose from 'mongoose';

// A product the admin recommends (Amazon for now). It is shown as a box under
// posts in its categories or whose title, keyword or tags mention its keywords.
const affiliateProductSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    url: { type: String, required: true, maxlength: 1000 }, // the product page on Amazon
    description: { type: String, default: '', maxlength: 300 }, // one or two lines in your own words
    imageUrl: { type: String, default: '', maxlength: 500 }, // an uploaded photo (no prices or Amazon images)
    categories: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }],
    keywords: [{ type: String, trim: true, maxlength: 60 }],
    active: { type: Boolean, default: true },
    clicks: { type: Number, default: 0 },
    lastClickAt: Date,
  },
  { timestamps: true },
);

export const AffiliateProduct = mongoose.model('AffiliateProduct', affiliateProductSchema);
