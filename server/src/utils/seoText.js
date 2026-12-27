// Search titles and descriptions that fit Google's display without being cut
// mid-phrase ("How to Protect Your"). Plain text in, plain text out.

// Words a cut title or description must not end on.
const DANGLING = new Set(
  'a an the and or but nor of for to in on at by with from into onto about as is are was be your our my their its this that these those how what why when which who vs versus than then if so via per across over under after before during between without within &'.split(' '),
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
  if (s.length <= max) return s;
  const min = Math.min(30, Math.floor(max / 2));
  // Strong breaks first, then joining words ("What Happened and How to…" → "What Happened").
  for (const group of [[' | ', ' – ', ' — ', ' - ', ': '], [', ', '; '], [' and ', ' & ', ' or ', ' with ', ' for ', ' to ']]) {
    const i = Math.max(...group.map((sep) => s.lastIndexOf(sep, max)));
    if (i >= min) return dropDangling(s.slice(0, i));
  }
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

/** True when a title looks cut mid-phrase (ends on "for", "your", a dash...). */
export const looksCut = (title) => {
  const t = tidy(title);
  return Boolean(t) && dropDangling(t) !== t.replace(/[\s,;:–—\-|&]+$/u, '').trim();
};

export const tidySpacing = tidy;
