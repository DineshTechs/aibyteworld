// Search titles and descriptions that fit Google's display without being cut
// mid-phrase ("How to Protect Your"). Plain text in, plain text out.

// Words a cut title or description must not end on.
const DANGLING = new Set(
  'a an the and or but nor of for to in on at by with from into onto about as is are was be your our my their its this that these those how what why when which who vs versus than then if so via per across over under after before during between without within using including like &'.split(' '),
);

const tidy = (s) =>
  String(s || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();

function dropDangling(s) {
  let words = s.split(' ');
  while (words.length > 1 && (DANGLING.has(words.at(-1).toLowerCase().replace(/[^\p{L}&]/gu, '')) || /^[–—\-:|,;&]+$/.test(words.at(-1)))) words = words.slice(0, -1);
  return words.join(' ').replace(/[\s,;:–—\-|&]+$/u, '').trim();
}

/**
 * A title of at most `max` characters. A long title is shortened at a natural
 * break (": ", " – ", " | ", ", ") when the part before it is long enough, and
 * otherwise at a word, never ending on "for", "your", "and" and the like.
 */
export function smartTitle(text, max = 60) {
  const s = tidy(text);
  // A few characters over is fine: Google shows what fits, and a whole title
  // beats one cut short ("…Protect Your Connected").
  if (s.length <= max + 5) return s;
  // Strong breaks first, then joining words ("What Happened and How to…" → "What Happened").
  for (const [group, min] of [[[' | ', ' – ', ' — ', ' - ', ': '], 20], [[', ', '; '], 30], [[' and ', ' & ', ' or ', ' with ', ' for ', ' to '], 30]]) {
    const i = Math.max(...group.map((sep) => s.lastIndexOf(sep, max)));
    if (i >= min) return dropDangling(s.slice(0, i));
  }
  if (s.length <= max + 15) return s; // no clean break: keep it whole
  return dropDangling(s.slice(0, max + 1).replace(/\s+\S*$/, ''));
}

/** A description of at most `max` characters, ending at a sentence or a whole word. */
export function smartDescription(text, max = 158) {
  const s = tidy(text);
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  if (end >= max * 0.6) return cut.slice(0, end + 1);
  return `${dropDangling(s.slice(0, max - 1).replace(/\s+\S*$/, ''))}…`;
}

/**
 * A meta description built from the article's own sentences: the first one
 * that names the focus keyword, plus the next while it fits. Returns '' when
 * no sentence names it.
 */
export function descriptionFromText(text, keyword, max = 158) {
  const sentences = tidy(text).match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]+(?=\s|$)/g) || []; // "1.43" is not a sentence end
  const kw = String(keyword || '').toLowerCase().trim();
  const i = kw ? sentences.findIndex((x) => x.toLowerCase().includes(kw) && x.trim().length >= 40) : -1;
  if (i < 0) return '';
  let out = sentences[i].trim();
  if (out.length > max) return smartDescription(out, max);
  for (const next of sentences.slice(i + 1, i + 3)) {
    if (`${out} ${next.trim()}`.length > max) break;
    out = `${out} ${next.trim()}`;
  }
  return out;
}

const words = (s) => tidy(s).replace(/[‐-―]/g, '-').split(' ');
const bare = (w) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Whether a search title looks cut mid-phrase, and the repaired title.
 * `others` are the post's full titles (headline, social title).
 *  - It ends on "for", "your", "and", a dash…: repaired from the full titles.
 *  - It is the start of a full title ("…Guide for" / "…Guide for Validators"): the full title, shortened cleanly.
 *  - Its last word ends a full title but one word ("…Lessons from Gateway" / "…Gateway Breaches"):
 *    that word is added back.
 * Returns { cut: false } when the title looks whole.
 */
export function repairTitle(title, others = [], max = 60) {
  const t = tidy(title);
  if (!t) return { cut: false };
  const full = others.filter(Boolean).map(tidy);
  const whole = full.filter((o) => o.toLowerCase() !== t.toLowerCase() && !repairTitle(o, [], max).cut);
  const fromFull = () => {
    const pick = whole.find((o) => o.length <= max + 5) || whole[0];
    return pick ? smartTitle(pick, max) : smartTitle(dropDangling(t), max);
  };
  if (dropDangling(t) !== t.replace(/[\s,;:–—\-|&]+$/u, '').trim()) return { cut: true, fix: fromFull() };
  const mine = words(t);
  for (const o of full) {
    const theirs = words(o);
    // The start of a full title, unless it stops at a natural break (": ", ", ", "and", "for"…),
    // which is how smartTitle shortens titles too.
    const next = theirs[mine.length];
    const clean = /[:,;]$/.test(theirs[mine.length - 1] || '') || /^[:|–—-]/.test(next || '') || ['and', '&', 'or', 'with', 'for', 'to'].includes(bare(next) || next);
    if (theirs.length > mine.length && mine.every((w, i) => bare(w) === bare(theirs[i])) && !clean) return { cut: true, fix: fromFull() };
  }
  if (t.length >= 45) {
    for (const o of full) {
      const theirs = words(o);
      const prev = theirs.at(-2);
      if (theirs.length >= 2 && bare(prev) === bare(mine.at(-1)) && bare(prev).length > 2 && !/[,:;|–—-]$/.test(prev) && bare(theirs.at(-1)).length > 3 && !mine.some((w) => bare(w) === bare(theirs.at(-1))) && `${t} ${theirs.at(-1)}`.length <= max + 12) {
        return { cut: true, fix: `${t} ${theirs.at(-1)}` };
      }
    }
  }
  return { cut: false };
}

/** True when a title looks cut mid-phrase (see repairTitle). */
export const looksCut = (title, others = []) => repairTitle(title, others).cut;

export const tidySpacing = tidy;

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A title or heading without the target country's name: "A Practical Guide
 * for India" becomes "A Practical Guide", "Hair Oiling in India: Mistakes"
 * becomes "Hair Oiling: Mistakes". The adjective ("Indian hair") stays.
 */
export function withoutCountry(text, country) {
  const s = String(text || '');
  const c = String(country || '').trim();
  if (!c || !new RegExp(`\\b${escRe(c)}\\b`, 'i').test(s)) return s;
  const C = `(?:the\\s+)?${escRe(c)}(?![\\p{L}])`;
  let out = s
    .replace(new RegExp(`\\s*[(\\[]\\s*${C}\\s*[)\\]]`, 'giu'), '')
    .replace(new RegExp(`\\s*(?:\\b(?:in|for|across|from|of|to|within|around)\\s+)${C}(?:'s)?`, 'giu'), '')
    .replace(new RegExp(`\\s*[–—|,:-]\\s*${C}\\s*$`, 'giu'), '')
    .replace(new RegExp(`^${C}(?:'s)?\\s*[:–—|-]?\\s*`, 'iu'), '')
    .replace(new RegExp(`\\b${C}(?:'s)?\\s+`, 'giu'), '');
  out = dropDangling(tidy(out)).replace(/^[\s:–—|,-]+/u, '');
  return out.length >= 8 ? out.charAt(0).toUpperCase() + out.slice(1) : s;
}

/** The post's headings (h1–h4) without the country's name. */
export function headingsWithoutCountry(html, country) {
  if (!country) return String(html || '');
  return String(html || '').replace(/(<h([1-4])\b[^>]*>)([\s\S]*?)(<\/h\2>)/gi, (m, open, _n, inner, close) => {
    if (/<[^>]+>/.test(inner)) {
      // Headings with markup inside: only change their text parts.
      return open + inner.split(/(<[^>]+>)/).map((p) => (p.startsWith('<') ? p : withoutCountry(p, country) || p)).join('') + close;
    }
    return open + withoutCountry(inner, country) + close;
  });
}
