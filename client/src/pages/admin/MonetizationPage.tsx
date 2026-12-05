import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MediaPicker } from '../../components/MediaPicker';
import { ErrorState, PageHeader, Spinner, formatDateTime } from '../../components/ui';
import { useUi } from '../../context/UiContext';
import { useFetch } from '../../hooks/useFetch';
import { api, errorMessage } from '../../services/api';
import type { AffiliateProduct, Category, MonetizationSettings } from '../../types';

interface View {
  settings: MonetizationSettings;
  products: AffiliateProduct[];
}

const STORES = ['amazon.in', 'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.ca', 'amazon.com.au', 'amazon.ae'];
const EMPTY = { title: '', url: '', description: '', imageUrl: '', categories: [] as string[], keywords: '', active: true };
type ProductForm = typeof EMPTY & { _id?: string };

// Ads & Affiliates: Amazon Associates links and product boxes, Google AdSense.
export default function MonetizationPage() {
  const { toast, confirm } = useUi();
  const view = useFetch(() => api.get<View>('/admin/monetization'), []);
  const categories = useFetch(() => api.get<{ items: Category[] }>('/admin/categories'), []);
  const [form, setForm] = useState<MonetizationSettings | null>(null);
  const [product, setProduct] = useState<ProductForm | null>(null);
  const [pickImage, setPickImage] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    if (view.data && !form) setForm(view.data.settings);
  }, [view.data, form]);

  if ((view.loading && !view.data) || (view.data && !form)) return <Spinner />;
  if (view.error || !view.data || !form) return <ErrorState message={view.error || 'Could not load Ads & Affiliates'} onRetry={view.reload} />;

  const setAmazon = (p: Partial<MonetizationSettings['amazon']>) => setForm({ ...form, amazon: { ...form.amazon, ...p } });
  const setAds = (p: Partial<MonetizationSettings['adsense']>) => setForm({ ...form, adsense: { ...form.adsense, ...p } });

  const save = async () => {
    setBusy('save');
    try {
      const v = await api.put<View>('/admin/monetization', form);
      view.setData(v);
      setForm(v.settings);
      toast('Ads & affiliates saved');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  };

  const saveProduct = async () => {
    if (!product) return;
    setBusy('product');
    const { _id: productId, ...rest } = product;
    const body = { ...rest, keywords: rest.keywords.split(',').map((k) => k.trim()).filter(Boolean) };
    try {
      if (productId) await api.put(`/admin/affiliate-products/${productId}`, body);
      else await api.post('/admin/affiliate-products', body);
      setProduct(null);
      view.reload();
      toast('Product saved');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  };

  const removeProduct = async (p: AffiliateProduct) => {
    if (!(await confirm(`Remove "${p.title}"? It will no longer be shown under posts.`, { confirmLabel: 'Remove', danger: true }))) return;
    try {
      await api.delete(`/admin/affiliate-products/${p._id}`);
      view.reload();
      toast('Product removed');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const a = form.amazon;
  const g = form.adsense;
  const clicks = view.data.products.reduce((n, p) => n + (p.clicks || 0), 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Ads & Affiliates"
        subtitle={`Amazon ${view.data.settings.amazon.enabled ? 'on' : 'off'} · AdSense ${view.data.settings.adsense.enabled ? 'on' : 'off'} · ${view.data.products.length} products · ${clicks} product clicks`}
        actions={
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy === 'save'}>
            {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
        }
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-sans text-lg font-semibold">Amazon Associates</h2>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={a.enabled} onChange={(e) => setAmazon({ enabled: e.target.checked })} /> On
            </label>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="am-tag" className="label">
                Tracking ID (store ID)
              </label>
              <input id="am-tag" className="input font-mono" maxLength={40} value={a.tag} onChange={(e) => setAmazon({ tag: e.target.value.trim() })} placeholder="yourname-21" />
            </div>
            <div>
              <label htmlFor="am-store" className="label">
                Amazon store
              </label>
              <select id="am-store" className="input" value={a.domain} onChange={(e) => setAmazon({ domain: e.target.value })}>
                {STORES.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={a.autoTag} onChange={(e) => setAmazon({ autoTag: e.target.checked })} />
            <span>Add my tracking ID to every Amazon link in posts (links are marked as sponsored, as Google requires).</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={a.productBoxes} onChange={(e) => setAmazon({ productBoxes: e.target.checked })} />
            <span>Show product boxes under posts that match a product's categories or keywords (up to 3 per post).</span>
          </label>
          <div>
            <label htmlFor="am-head" className="label">
              Product box heading
            </label>
            <input id="am-head" className="input" maxLength={80} value={a.boxHeading} onChange={(e) => setAmazon({ boxHeading: e.target.value })} />
          </div>
          <div>
            <label htmlFor="am-disc" className="label">
              Disclosure (required by Amazon)
            </label>
            <textarea id="am-disc" rows={2} className="input" maxLength={300} value={a.disclosure} onChange={(e) => setAmazon({ disclosure: e.target.value })} />
            <p className="mt-1 text-xs text-stone-500">Shown in the site footer, above posts with Amazon links, and under product boxes. Keep the words "As an Amazon Associate … earn from qualifying purchases".</p>
          </div>
        </section>

        <section className="card space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-sans text-lg font-semibold">Google AdSense</h2>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={g.enabled} onChange={(e) => setAds({ enabled: e.target.checked })} /> On
            </label>
          </div>
          <div>
            <label htmlFor="ad-client" className="label">
              Publisher ID
            </label>
            <input id="ad-client" className="input font-mono" maxLength={40} value={g.client} onChange={(e) => setAds({ client: e.target.value.trim() })} placeholder="ca-pub-1234567890123456" />
            <p className="mt-1 text-xs text-stone-500">
              Adds the AdSense code to every page (for site review and Auto ads) and creates <code>/ads.txt</code>. Turn on Auto ads in your AdSense account, or add ad unit IDs below for fixed places.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label htmlFor="ad-in" className="label">
                In-article ad unit ID (optional)
              </label>
              <input id="ad-in" className="input font-mono" maxLength={16} value={g.inArticleSlot} onChange={(e) => setAds({ inArticleSlot: e.target.value.trim() })} placeholder="1234567890" />
            </div>
            <div>
              <label htmlFor="ad-after" className="label">
                After paragraph
              </label>
              <input id="ad-after" type="number" min={1} max={20} className="input" value={g.inArticleAfter} onChange={(e) => setAds({ inArticleAfter: Number(e.target.value) || 3 })} />
            </div>
          </div>
          <div>
            <label htmlFor="ad-end" className="label">
              End-of-article ad unit ID (optional)
            </label>
            <input id="ad-end" className="input font-mono" maxLength={16} value={g.endSlot} onChange={(e) => setAds({ endSlot: e.target.value.trim() })} placeholder="1234567890" />
          </div>
          <p className="text-xs text-stone-500">
            Until a visitor accepts cookies, ads are non-personalised. Mention ads and affiliate links in your{' '}
            <Link to="/admin/settings" className="underline">
              privacy policy
            </Link>
            .
          </p>
        </section>
      </div>

      <section className="card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-sans text-lg font-semibold">Amazon products</h2>
            <p className="text-sm text-stone-500">Shown as "{a.boxHeading}" under posts in the chosen categories, or whose title, focus keyword or tags contain a keyword. No prices are shown: Amazon only allows prices fetched live from its API.</p>
          </div>
          <button type="button" className="btn" onClick={() => setProduct({ ...EMPTY })}>
            Add product
          </button>
        </div>

        {product && (
          <div className="mb-6 space-y-3 rounded-xl border border-stone-200 p-4 dark:border-stone-800">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="p-title" className="label">
                  Name
                </label>
                <input id="p-title" className="input" maxLength={120} value={product.title} onChange={(e) => setProduct({ ...product, title: e.target.value })} placeholder="Ledger Nano X hardware wallet" />
              </div>
              <div>
                <label htmlFor="p-url" className="label">
                  Amazon link
                </label>
                <input id="p-url" className="input" maxLength={1000} value={product.url} onChange={(e) => setProduct({ ...product, url: e.target.value.trim() })} placeholder={`https://www.${a.domain}/dp/…`} />
              </div>
            </div>
            <div>
              <label htmlFor="p-desc" className="label">
                Short description (your own words)
              </label>
              <input id="p-desc" className="input" maxLength={300} value={product.description} onChange={(e) => setProduct({ ...product, description: e.target.value })} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="p-kw" className="label">
                  Keywords (comma-separated)
                </label>
                <input id="p-kw" className="input" value={product.keywords} onChange={(e) => setProduct({ ...product, keywords: e.target.value })} placeholder="crypto wallet, bitcoin, ledger" />
              </div>
              <div>
                <span className="label">Photo (optional)</span>
                <div className="flex items-center gap-2">
                  {product.imageUrl && <img src={product.imageUrl} alt="" className="h-10 w-10 rounded object-contain" />}
                  <button type="button" className="btn btn-sm" onClick={() => setPickImage(true)}>
                    {product.imageUrl ? 'Change' : 'Choose or upload'}
                  </button>
                  {product.imageUrl && (
                    <button type="button" className="btn btn-sm" onClick={() => setProduct({ ...product, imageUrl: '' })}>
                      Remove
                    </button>
                  )}
                </div>
                <p className="mt-1 text-xs text-stone-500">Use your own photo. Copying Amazon's product images is not allowed.</p>
              </div>
            </div>
            <fieldset>
              <legend className="label">Categories</legend>
              <div className="grid gap-1.5 sm:grid-cols-3">
                {categories.data?.items.map((c) => {
                  const on = product.categories.includes(c._id);
                  return (
                    <label key={c._id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={on} onChange={() => setProduct({ ...product, categories: on ? product.categories.filter((x) => x !== c._id) : [...product.categories, c._id] })} />
                      {c.name}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={product.active} onChange={(e) => setProduct({ ...product, active: e.target.checked })} /> Show this product
            </label>
            <div className="flex gap-2">
              <button type="button" className="btn btn-primary btn-sm" onClick={saveProduct} disabled={busy === 'product' || product.title.trim().length < 2 || !product.url}>
                {busy === 'product' ? 'Saving…' : 'Save product'}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => setProduct(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {view.data.products.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-stone-500">
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Shown with</th>
                  <th className="py-2 pr-3">Clicks</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {view.data.products.map((p) => (
                  <tr key={p._id} className="border-t border-stone-200 dark:border-stone-800">
                    <td className="py-2 pr-3">
                      <a href={p.url} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">
                        {p.title}
                      </a>
                      {!p.active && <span className="ml-2 badge bg-stone-100 text-stone-600 dark:bg-stone-800">hidden</span>}
                    </td>
                    <td className="py-2 pr-3 text-stone-600 dark:text-stone-400">{[...p.categories.map((c) => c.name), ...p.keywords].join(', ') || 'Nothing yet: add a category or keyword'}</td>
                    <td className="py-2 pr-3">
                      {p.clicks}
                      {p.lastClickAt && <span className="block text-xs text-stone-500">last {formatDateTime(p.lastClickAt)}</span>}
                    </td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setProduct({ _id: p._id, title: p.title, url: p.url, description: p.description, imageUrl: p.imageUrl, categories: p.categories.map((c) => c._id), keywords: p.keywords.join(', '), active: p.active })}
                      >
                        Edit
                      </button>{' '}
                      <button type="button" className="btn btn-sm" onClick={() => removeProduct(p)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          !product && <p className="text-sm text-stone-500">No products yet. Add one with its Amazon link; your tracking ID is added automatically.</p>
        )}
      </section>

      {pickImage && product && (
        <MediaPicker
          onClose={() => setPickImage(false)}
          onSelect={(m) => {
            setProduct({ ...product, imageUrl: m.url });
            setPickImage(false);
          }}
        />
      )}
    </div>
  );
}
