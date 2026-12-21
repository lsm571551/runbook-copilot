/**
 * Retrieval: build a CQL query from a free-text question and rank what comes
 * back. No model is involved, so the panel works (and can be graded) even if
 * every AI provider is unavailable.
 */

import { coverage, tokenize } from './terms.js';

export const DEFAULT_SPACE = 'OPS';
export const STUB_MARKER = 'RUNBOOKSTUB';

function escapeCql(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

/**
 * CQL for "pages in this space whose text or title look like the question".
 * Stub pages (created for questions the runbooks do not cover) are excluded so
 * an unanswered question never becomes its own answer.
 */
export function buildCql({ query, spaceKey = DEFAULT_SPACE, maxTerms = 8, excludeStubs = true }) {
  const terms = [...tokenize(query)].slice(0, maxTerms);
  const clauses = terms.map((term) => `(text ~ "${escapeCql(term)}*" OR title ~ "${escapeCql(term)}*")`);

  const parts = [`space = "${escapeCql(spaceKey)}"`, 'type = page'];
  if (excludeStubs) parts.push(`text !~ "${STUB_MARKER}"`);
  if (clauses.length > 0) parts.push(`(${clauses.join(' OR ')})`);
  return parts.join(' AND ');
}

/**
 * @param {Array<{pageId: string, title: string, excerpt?: string, version?: string|number, spaceKey?: string}>} items
 */
export function rankCandidates(items, query, { limit = 5 } = {}) {
  const question = tokenize(query);
  const ranked = items.map((item) => {
    const titleCoverage = coverage(question, item.title ?? '');
    const excerptCoverage = coverage(question, item.excerpt ?? '');
    const score = Number((titleCoverage.ratio * 2 + excerptCoverage.ratio).toFixed(4));
    return {
      ...item,
      score,
      titleCoverage: Number(titleCoverage.ratio.toFixed(4)),
      excerptCoverage: Number(excerptCoverage.ratio.toFixed(4)),
      matchedTerms: [...new Set([...titleCoverage.matched, ...excerptCoverage.matched])],
    };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(a.title ?? '').localeCompare(String(b.title ?? ''));
  });
  return ranked.slice(0, limit);
}

/** Strips the highlight markup a Confluence search excerpt returns. */
export function cleanExcerpt(excerpt) {
  return String(excerpt ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/@@@hl@@@|@@@endhl@@@/g, '')
    .replace(/\s+/gu, ' ')
    .trim();
}
