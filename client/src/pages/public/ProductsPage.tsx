import DOMPurify from 'dompurify';
import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Seo } from '../../components/Seo';
import { EmptyState, ErrorState, PROSE, Spinner, formatDate } from '../../components/ui';
import { useFetch } from '../../hooks/useFetch';
import { api } from '../../services/api';

type ListItem = { slug: string; title: string; product: string; brand: string; image: string; intro: string; publishedAt: string };
type Image = { url: string; alt: string };
type Item = {
  slug: string;
  title: string;
  brand: string;
  wgUrl: string;
  images: Image[];
  page: { title: string; intro: string; html: string; seoTitle: string; seoDescription: string; publishedAt: string; updatedAt: string };
};
type More = { slug: string; title: string; image: string };

// Product guides: what each WiseGuide product does and which problems it
// solves, answering questions people really search for.
export function ProductsPage() {
  const res = useFetch(() => api.get<{ items: ListItem[] }>('/public/products'), []);
  return (
    <div className="container-page py-12">
      <Seo title="Products and the problems they solve" description="Plain-English guides to what each product does, which problems it solves and who it suits." />
      <h1 className="mb-2 text-4xl font-semibold text-stone-900 dark:text-stone-50">Products and the problems they solve</h1>
      <p className="mb-8 max-w-2xl text-stone-600 dark:text-stone-400">Each guide answers questions people search for, using the product's own details, and says plainly who it does not suit.</p>
      {res.loading && !res.data ? (
        <Spinner />
      ) : res.error || !res.data ? (
        <ErrorState message={res.error || 'Could not load the products'} onRetry={res.reload} />
      ) : res.data.items.length === 0 ? (
        <EmptyState title="No product guides yet">New guides appear here once they are written and checked.</EmptyState>
      ) : (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {res.data.items.map((p) => (
            <li key={p.slug} className="card overflow-hidden p-0">
              <Link to={`/products/${p.slug}`} className="block">
                {p.image && <img src={p.image} alt={p.product} loading="lazy" className="h-48 w-full bg-white object-contain p-4" />}
                <div className="p-4">
                  <h2 className="font-sans text-lg font-semibold hover:text-brand-700">{p.title}</h2>
                  {p.intro && <p className="mt-2 line-clamp-3 text-sm text-stone-600 dark:text-stone-400">{p.intro}</p>}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ProductPage() {
  const { slug = '' } = useParams();
  const res = useFetch(() => api.get<{ item: Item; more: More[] }>(`/public/products/${slug}`), [slug]);
  const html = useMemo(() => DOMPurify.sanitize(res.data?.item.page.html || '', { ADD_ATTR: ['target'] }), [res.data]);
  if (res.loading && !res.data) return <Spinner />;
  if (res.error || !res.data) return <ErrorState message={res.error || 'Product not found'} onRetry={res.reload} />;
  const { item, more } = res.data;
  const img = item.images[0];
  return (
    <article className="container-page max-w-3xl py-12">
      <Seo title={item.page.seoTitle || item.page.title} description={item.page.seoDescription} image={img?.url} />
      <nav className="mb-4 text-sm text-stone-500">
        <Link to="/" className="hover:underline">Home</Link> › <Link to="/products" className="hover:underline">Products</Link> › {item.title}
      </nav>
      <h1 className="mb-3 text-4xl font-semibold text-stone-900 dark:text-stone-50">{item.page.title}</h1>
      <p className="mb-6 text-sm text-stone-500">Updated {formatDate(item.page.updatedAt || item.page.publishedAt)} · Based on the product details listed on WiseGuide</p>
      {img && <img src={img.url} alt={img.alt || item.title} className="mb-6 max-h-96 w-full rounded-lg bg-white object-contain p-4" />}
      {item.wgUrl && (
        <div className="mb-8">
          <a href={item.wgUrl} target="_blank" rel="sponsored noopener" className="wg-cta">
            🛒 See prices on WiseGuide →
          </a>
        </div>
      )}
      <div className={PROSE} dangerouslySetInnerHTML={{ __html: html }} />
      <p className="mt-8 text-xs text-stone-500">This page may contain links to a shopping site we are connected with. Check the price and details on the shop before you buy.</p>
      {more.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-4 font-sans text-lg font-semibold">More product guides</h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {more.map((m) => (
              <li key={m.slug}>
                <Link to={`/products/${m.slug}`} className="card flex items-center gap-3 p-3 hover:text-brand-700">
                  {m.image && <img src={m.image} alt="" loading="lazy" className="h-14 w-14 rounded bg-white object-contain" />}
                  <span className="text-sm font-medium">{m.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
