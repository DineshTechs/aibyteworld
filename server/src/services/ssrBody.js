import { Article, Category, Product, SiteSettings, Tag } from '../models/index.js';
import { sanitizeArticleHtml } from '../utils/content.js';

// The page's readable content in the HTML the server sends, so search
// engines that do not run JavaScript (Bing, DuckDuckGo, AI search engines,
// link previews) see the post, not an empty page. The React app replaces it
// as soon as it starts, so readers see the normal site.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const visible = () => ({ status: 'published', publishedAt: { $lte: new Date() } });
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

function list(items) {
  if (!items.length) return '';
  return `<ul>${items
    .map((a) => `<li><a href="/blog/${esc(a.slug)}">${esc(a.title)}</a>${a.publishedAt ? ` <time datetime="${day(a.publishedAt)}">${day(a.publishedAt)}</time>` : ''}${a.excerpt ? `<p>${esc(a.excerpt)}</p>` : ''}</li>`)
    .join('')}</ul>`;
}

async function shell(inner) {
  const s = await SiteSettings.getSingleton();
  const cats = await Category.find({}).select('name slug').sort({ name: 1 }).limit(30).lean();
  return `<div class="ssr-content">
<header><a href="/">${esc(s.siteName)}</a>
<nav><a href="/">Home</a> <a href="/blog">Blog</a> <a href="/products">Products</a> <a href="/about">About</a> <a href="/contact">Contact</a></nav></header>
<main>${inner}</main>
<footer><nav>${cats.map((c) => `<a href="/category/${esc(c.slug)}">${esc(c.name)}</a>`).join(' ')}</nav>
<nav><a href="/about">About</a> <a href="/contact">Contact</a> <a href="/privacy">Privacy Policy</a> <a href="/terms">Terms and Conditions</a></nav></footer>
</div>`;
}

const LIST_FIELDS = 'title slug excerpt publishedAt';

/** HTML for the page at `path`, or '' when the page has no server-side content. */
export async function renderBody(path) {
  let m;
  if (path === '/' || path === '/blog') {
    const s = await SiteSettings.getSingleton();
    const posts = await Article.find({ ...visible(), translationOf: null }).select(LIST_FIELDS).sort({ publishedAt: -1 }).limit(30).lean();
    return shell(`<h1>${esc(path === '/' ? s.tagline || s.siteName : 'Blog')}</h1>${s.description ? `<p>${esc(s.description)}</p>` : ''}<h2>Latest articles</h2>${list(posts)}`);
  }
  if ((m = path.match(/^\/blog\/([a-z0-9-]+)$/))) {
    const a = await Article.findOne({ ...visible(), slug: m[1] }).populate('author', 'name').populate('categories', 'name slug').lean();
    if (!a) return '';
    const related = await Article.find({ ...visible(), _id: { $ne: a._id }, translationOf: null, categories: { $in: (a.categories || []).map((c) => c._id) } })
      .select(LIST_FIELDS)
      .sort({ publishedAt: -1 })
      .limit(5)
      .lean();
    const cat = a.categories?.[0];
    const cover = a.featuredImage?.url ? `<figure><img src="${esc(a.featuredImage.url)}" alt="${esc(a.featuredImage.alt || a.title)}" width="1200" height="630"></figure>` : '';
    return shell(`<article>
<nav aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/blog">Blog</a>${cat ? ` › <a href="/category/${esc(cat.slug)}">${esc(cat.name)}</a>` : ''}</nav>
<h1>${esc(a.title)}</h1>
<p>${a.author ? `By <a href="/author/${a.author._id}">${esc(a.author.name)}</a> · ` : ''}<time datetime="${day(a.publishedAt)}">${day(a.publishedAt)}</time>${a.refreshedAt ? ` · Updated <time datetime="${day(a.refreshedAt)}">${day(a.refreshedAt)}</time>` : ''}</p>
${cover}
${a.excerpt ? `<p><strong>${esc(a.excerpt)}</strong></p>` : ''}
${sanitizeArticleHtml(a.content || '')}
</article>
${related.length ? `<section><h2>Related articles</h2>${list(related)}</section>` : ''}`);
  }
  if ((m = path.match(/^\/(category|tag)\/([a-z0-9-]+)$/))) {
    const Model = m[1] === 'category' ? Category : Tag;
    const doc = await Model.findOne({ slug: m[2] }).lean();
    if (!doc) return '';
    const posts = await Article.find({ ...visible(), [m[1] === 'category' ? 'categories' : 'tags']: doc._id }).select(LIST_FIELDS).sort({ publishedAt: -1 }).limit(50).lean();
    return shell(`<h1>${esc(doc.name)}</h1>${doc.description ? `<p>${esc(doc.description)}</p>` : ''}${list(posts)}`);
  }
  if (path === '/products') {
    const items = await Product.find({ 'page.status': 'published', hidden: { $ne: true } }).select('title slug shortDescription').sort({ 'page.publishedAt': -1 }).limit(100).lean();
    return shell(`<h1>Products and the problems they solve</h1><ul>${items.map((p) => `<li><a href="/products/${esc(p.slug)}">${esc(p.title)}</a>${p.shortDescription ? `<p>${esc(p.shortDescription)}</p>` : ''}</li>`).join('')}</ul>`);
  }
  if ((m = path.match(/^\/products\/([a-z0-9-]+)$/))) {
    const p = await Product.findOne({ slug: m[1], 'page.status': 'published', hidden: { $ne: true } }).lean();
    if (!p) return '';
    const img = p.images?.[0];
    return shell(`<article>
<nav aria-label="Breadcrumb"><a href="/">Home</a> › <a href="/products">Products</a></nav>
<h1>${esc(p.page.title || p.title)}</h1>
${img ? `<figure><img src="${esc(img.url)}" alt="${esc(img.alt || p.title)}"></figure>` : ''}
${sanitizeArticleHtml(p.page.html || '')}
</article>`);
  }
  return '';
}
