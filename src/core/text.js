/**
 * Text normalisation used by every comparison in the app.
 *
 * A citation is only worth something if the comparison behaves the way a
 * reader expects: curly quotes vs straight quotes, non-breaking spaces,
 * full-width characters (NFKC), case and repeated whitespace must not decide
 * whether a sentence "exists" in a page. The same normalisation is applied to
 * both sides, and every normalised character remembers where it came from so a
 * match can be turned back into the page's own verbatim text.
 */

const PUNCTUATION_FOLD = new Map([
  ['\u2018', "'"],
  ['\u2019', "'"],
  ['\u201a', "'"],
  ['\u201b', "'"],
  ['\u201c', '"'],
  ['\u201d', '"'],
  ['\u201e', '"'],
  ['\u2013', '-'],
  ['\u2014', '-'],
  ['\u2212', '-'],
  ['\u00a0', ' '],
  ['\u2007', ' '],
  ['\u202f', ' '],
  ['\u200b', ''],
  ['\ufeff', ''],
]);

/** Folds typographic punctuation to its ASCII twin without changing length. */
export function foldPunctuation(input) {
  let out = '';
  for (const ch of String(input ?? '')) {
    const folded = PUNCTUATION_FOLD.get(ch);
    out += folded === undefined ? ch : folded;
  }
  return out;
}

/**
 * Normalises text and keeps an index map back into the folded source.
 *
 * @returns {{src: string, norm: string, starts: number[], ends: number[]}}
 *   For every character of `norm`, `starts[i]`/`ends[i]` delimit the source
 *   characters that produced it.
 */
export function normalizeWithMap(input) {
  const src = foldPunctuation(input);
  const chars = [];
  const starts = [];
  const ends = [];
  let offset = 0;

  for (const ch of src) {
    const width = ch.length; // UTF-16 width in the source string
    const folded = ch.normalize('NFKC').toLowerCase();
    const isSpace = /^\s+$/u.test(folded);

    if (isSpace) {
      if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
        chars.push(' ');
        starts.push(offset);
        ends.push(offset + width);
      }
      // Leading and repeated whitespace is dropped.
    } else if (folded.length > 0) {
      for (const piece of folded) {
        chars.push(piece);
        starts.push(offset);
        ends.push(offset + width);
      }
    }
    offset += width;
  }

  while (chars.length > 0 && chars[chars.length - 1] === ' ') {
    chars.pop();
    starts.pop();
    ends.pop();
  }

  return { src, norm: chars.join(''), starts, ends };
}

/** Normalised text with no index map (cheap form for comparisons and search). */
export function normalizeText(input) {
  return normalizeWithMap(input).norm;
}

/**
 * Splits a section into sentences, keeping each sentence's own text untouched
 * so it can be quoted verbatim.
 */
export function splitSentences(text) {
  const src = String(text ?? '');
  const sentences = [];
  let start = 0;
  const boundary = /([.!?])(\s+)(?=["'\u201c\u2018(\[]?[A-Z0-9])/gu;
  let match;
  while ((match = boundary.exec(src)) !== null) {
    const end = match.index + match[1].length;
    const piece = src.slice(start, end).trim();
    if (piece) sentences.push(piece);
    start = match.index + match[0].length;
  }
  const tail = src.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/** Character trigram multiset similarity, 0..1. Works for any script. */
export function trigramSimilarity(a, b) {
  const left = normalizeText(a).replace(/\s+/gu, ' ');
  const right = normalizeText(b).replace(/\s+/gu, ' ');
  if (!left || !right) return 0;
  if (left === right) return 1;

  const grams = (value) => {
    const padded = `  ${value}  `;
    const bag = new Map();
    for (let i = 0; i < padded.length - 2; i += 1) {
      const gram = padded.slice(i, i + 3);
      bag.set(gram, (bag.get(gram) ?? 0) + 1);
    }
    return bag;
  };

  const a1 = grams(left);
  const b1 = grams(right);
  let overlap = 0;
  let total = 0;
  for (const [gram, count] of a1) {
    overlap += Math.min(count, b1.get(gram) ?? 0);
    total += count;
  }
  for (const count of b1.values()) total += count;
  return total === 0 ? 0 : (2 * overlap) / total;
}

/** Truncates on a word boundary without splitting surrogate pairs. */
export function truncate(text, max = 240) {
  const chars = [...String(text ?? '')];
  if (chars.length <= max) return { text: chars.join(''), truncated: false };
  const cut = chars.slice(0, max).join('');
  const space = cut.lastIndexOf(' ');
  const body = space > max * 0.6 ? cut.slice(0, space) : cut;
  return { text: `${body.trimEnd()}\u2026`, truncated: true };
}
