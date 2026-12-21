/**
 * A runbook page is not a document; it is a set of headed procedures. Every
 * answer must point at one of them, so pages are split into addressable
 * sections: heading text, the heading path (for nested pages) and the section's
 * own plain text.
 */

import { blocksToText, blockTypes } from './blocks.js';
import { normalizeText } from './text.js';

function slug(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\uac00-\ud7af\u4e00-\u9fff]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 60);
}

/**
 * @param {Array} blocks blocks from bodyToBlocks/markdownToBlocks
 * @param {{pageId?: string, pageTitle?: string, version?: number|string}} meta
 */
export function buildSections(blocks, meta = {}) {
  const sections = [];
  const stack = [];
  let current = { heading: null, level: 0, path: [], blocks: [] };

  const commit = () => {
    const hasContent = current.blocks.some((block) => block.type !== blockTypes.HEADING);
    if (hasContent) {
      const path = current.path;
      sections.push({
        pageId: meta.pageId ?? null,
        pageTitle: meta.pageTitle ?? null,
        version: meta.version ?? null,
        heading: current.heading,
        level: current.level,
        path,
        headingPath: path.join(' > '),
        blocks: current.blocks,
        text: blocksToText(current.blocks),
        id: `${meta.pageId ?? 'page'}#${slug(path.join('-')) || 'intro'}`,
      });
    }
  };

  for (const block of blocks) {
    if (block.type === blockTypes.HEADING) {
      commit();
      while (stack.length > 0 && stack[stack.length - 1].level >= block.level) stack.pop();
      stack.push({ level: block.level, text: block.text });
      current = { heading: block.text, level: block.level, path: stack.map((item) => item.text), blocks: [] };
    } else {
      current.blocks.push(block);
    }
  }
  commit();

  return sections;
}

export function listHeadings(sections) {
  return sections.map((section) => section.headingPath);
}

/**
 * Resolves a heading reference from an agent or a person: prefers the full
 * path, then the heading text, then an unambiguous partial match.
 *
 * @returns {{section: object|null, match: 'path'|'heading'|'partial'|null, candidates: Array}}
 */
export function findSection(sections, heading) {
  const want = normalizeText(heading);
  if (!want) return { section: null, match: null, candidates: [] };

  const byPath = sections.filter((section) => normalizeText(section.headingPath) === want);
  if (byPath.length === 1) return { section: byPath[0], match: 'path', candidates: [] };
  if (byPath.length > 1) {
    return { section: null, match: null, candidates: byPath.map((section) => describe(section)) };
  }

  const exact = sections.filter((section) => section.heading && normalizeText(section.heading) === want);
  if (exact.length === 1) return { section: exact[0], match: 'heading', candidates: [] };
  if (exact.length > 1) {
    return { section: null, match: null, candidates: exact.map((section) => describe(section)) };
  }

  const partial = sections.filter((section) => {
    if (!section.heading) return false;
    const head = normalizeText(section.heading);
    return head.includes(want) || want.includes(head);
  });
  if (partial.length === 1) return { section: partial[0], match: 'partial', candidates: [] };
  return { section: null, match: null, candidates: partial.map((section) => describe(section)) };
}

function describe(section) {
  return { heading: section.heading, headingPath: section.headingPath, level: section.level };
}

/** Content sections that can carry a procedure (metadata and acceptance criteria do not). */
const LOW_VALUE_HEADINGS =
  /^(keywords?|summary|description|tags?|change ?log|revision history|when to use|when this runbook is used|verification|guardrails?|notes?)$/iu;

export function isQuotableSection(section) {
  if (!section.heading) return false;
  if (!section.text || section.text.trim().length < 10) return false;
  return !LOW_VALUE_HEADINGS.test(section.heading.trim());
}
