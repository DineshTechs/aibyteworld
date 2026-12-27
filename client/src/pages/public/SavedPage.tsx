import { Link } from 'react-router-dom';
import { removeSaved, useReadingList } from '../../components/Retention';
import { Seo } from '../../components/Seo';

// Posts the reader saved for later. Kept in this browser only.
export default function SavedPage() {
  const { saved } = useReadingList();
  return (
    <div className="container-page py-8">
      <Seo title="Saved posts" noindex />
      <h1 className="text-3xl font-semibold text-stone-900 dark:text-stone-50">Saved posts</h1>
      <p className="mt-2 text-sm text-stone-500">Posts you saved with "Save for later". They are kept in this browser only, so they will not show on your other devices.</p>
      {saved.length === 0 ? (
        <p className="mt-8 text-stone-600 dark:text-stone-400">
          Nothing saved yet. Tap <strong>☆ Save for later</strong> on any post.{' '}
          <Link to="/blog" className="text-brand-700 underline">
            Browse the blog
          </Link>
        </p>
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {saved.map((p) => (
            <li key={p.slug} className="card flex gap-3 p-3">
              {p.image && <img src={p.image} alt="" className="h-20 w-28 shrink-0 rounded-md object-cover" loading="lazy" />}
              <div className="min-w-0 flex-1">
                <Link to={`/blog/${p.slug}`} className="font-serif font-semibold hover:text-brand-700">
                  {p.title}
                </Link>
                <p className="mt-1 text-xs text-stone-500">
                  {p.readingTime ? `${p.readingTime} min read · ` : ''}saved {new Date(p.at).toLocaleDateString()}
                </p>
                <button type="button" className="mt-2 text-xs text-stone-500 underline hover:text-red-700" onClick={() => removeSaved(p.slug)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
