/**
 * Quote verification.
 *
 * This is the part of the product that makes the answer trustworthy: a citation
 * counts only if the sentence it shows exists in the page's current version.
 * Verification is deterministic (no model involved), normalises both sides the
 * same way, and always returns the page's own wording so the panel never shows
 * text that was reconstructed from memory.
 */

import { normalizeWithMap, splitSentences, trigramSimilarity } from './text.js';

export const MAX_QUOTE_LENGTH = 240;
const FUZZY_HINT_THRESHOLD = 0.62;

/**
 * @param {string} sectionText the section's current text
 * @param {string} quote the sentence to check
 * @param {{maxLength?: number}} [options]
 * @returns {{
 *   verified: boolean,
 *   reason: 'exact_match'|'empty_quote'|'quote_too_long'|'quote_not_in_section',
 *   verbatim?: string,
 *   matchedSpan?: {start: number, end: number},
 *   quoteLength?: number,
 *   similarity?: number,
 *   closest?: {text: string, similarity: number},
 *   message: string
 * }}
 */
export function verifyQuote(sectionText, quote, options = {}) {
  const maxLength = options.maxLength ?? MAX_QUOTE_LENGTH;
  const clean = String(quote ?? '').trim();
  const length = [...clean].length;

  if (!clean) {
    return { verified: false, reason: 'empty_quote', message: 'The quote is empty.' };
  }
  if (length > maxLength) {
    return {
      verified: false,
      reason: 'quote_too_long',
      quoteLength: length,
      message: `The quote is ${length} characters long; citations are limited to ${maxLength}.`,
    };
  }

  const section = normalizeWithMap(sectionText);
  const needle = normalizeWithMap(clean);

  if (needle.norm) {
    const at = section.norm.indexOf(needle.norm);
    if (at !== -1) {
      const start = section.starts[at];
      const end = section.ends[at + needle.norm.length - 1];
      return {
        verified: true,
        reason: 'exact_match',
        verbatim: section.src.slice(start, end),
        matchedSpan: { start, end },
        quoteLength: length,
        message: 'The quoted sentence appears verbatim in this section.',
      };
    }
  }

  const closest = closestSentence(section.src, clean);
  return {
    verified: false,
    reason: 'quote_not_in_section',
    quoteLength: length,
    similarity: closest.similarity,
    closest: closest.similarity >= FUZZY_HINT_THRESHOLD ? closest : undefined,
    message:
      closest.similarity >= FUZZY_HINT_THRESHOLD
        ? 'The quote is close to, but not the same as, the page\u2019s current wording. The runbook may have changed.'
        : 'The quoted sentence is not in this section.',
  };
}

function closestSentence(sectionSrc, quote) {
  let best = { text: '', similarity: 0 };
  for (const sentence of splitSentences(sectionSrc)) {
    if ([...sentence].length > 400) continue;
    const similarity = trigramSimilarity(sentence, quote);
    if (similarity > best.similarity) best = { text: sentence, similarity };
  }
  return best;
}
