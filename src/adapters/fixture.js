/**
 * The offline adapter used by the unit tests and the evaluation run.
 *
 * It behaves like Confluence where it matters for correctness: pages are stored
 * as storage XHTML (so the app's own storage parser is exercised), CQL is
 * parsed rather than bypassed (so a broken query really returns nothing), and
 * page versions move when a page is edited (so the drift re-check can be
 * tested).
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { blocksToStorage, markdownToBlocks, storageToBlocks } from '../core/blocks.js';
import { parseFrontmatter } from '../core/frontmatter.js';

const CQL_TERM = /(?:text|title)\s*~\s*"((?:[^"\\]|\\.)*?)\*?"/gu;
const CQL_SPACE = /space\s*=\s*"([^"]+)"/u;

export function termsFromCql(cql) {
  const terms = [];
  for (const match of String(cql ?? '').matchAll(CQL_TERM)) {
    const term = match[1].replace(/\\(.)/g, '$1').toLowerCase();
    if (term && !terms.includes(term)) terms.push(term);
  }
  return terms;
}

export function spaceFromCql(cql) {
  const match = String(cql ?? '').match(CQL_SPACE);
  return match ? match[1] : null;
}

function pageText(page) {
  const blocks = page.blocks ?? storageToBlocks(page.storage ?? '');
  return `${page.title}\n${blocks.map((block) => block.text).join('\n')}`;
}

function excerptFor(page, terms) {
  const text = pageText(page);
  const sentences = text.split(/(?<=[.!?])\s+/u);
  const hit = sentences.find((sentence) => terms.some((term) => sentence.toLowerCase().includes(term)));
  return (hit ?? sentences[0] ?? '').slice(0, 320);
}

/**
 * @param {Array<{pageId: string, title: string, spaceKey?: string, markdown?: string, storage?: string}>} pages
 */
export function createFixtureAdapter(pages, options = {}) {
  const store = new Map();
  const created = [];
  const calls = [];

  for (const page of pages) {
    const blocks = page.blocks ?? (page.storage ? undefined : markdownToBlocks(page.markdown ?? ''));
    store.set(String(page.pageId), {
      pageId: String(page.pageId),
      title: page.title,
      spaceKey: page.spaceKey ?? options.spaceKey ?? 'OPS',
      version: page.version ?? 1,
      blocks,
      storage: page.storage ?? blocksToStorage(blocks ?? []),
      deleted: false,
    });
  }

  let nextId = options.firstCreatedId ?? 9000;

  return {
    calls,
    created,
    pages: store,

    async searchPages({ cql, limit = 10 }) {
      calls.push({ method: 'searchPages', cql, limit });
      const terms = termsFromCql(cql);
      const space = spaceFromCql(cql);
      const excludeStub = /text\s*!~\s*"RUNBOOKSTUB"/u.test(cql);
      const hits = [];

      for (const page of store.values()) {
        if (page.deleted) continue;
        if (space && page.spaceKey !== space) continue;
        const text = pageText(page);
        if (excludeStub && text.includes('RUNBOOKSTUB')) continue;
        if (terms.length === 0) continue;
        const matched = terms.filter((term) => text.toLowerCase().includes(term));
        if (matched.length === 0) continue;
        hits.push({
          pageId: page.pageId,
          title: page.title,
          spaceKey: page.spaceKey,
          version: page.version,
          excerpt: excerptFor(page, matched),
          _matched: matched.length,
        });
      }

      hits.sort((a, b) => b._matched - a._matched || a.title.localeCompare(b.title));
      return hits.slice(0, limit).map(({ _matched, ...rest }) => rest);
    },

    async getPage({ pageId }) {
      calls.push({ method: 'getPage', pageId: String(pageId) });
      const page = store.get(String(pageId));
      if (!page || page.deleted) return null;
      return {
        pageId: page.pageId,
        title: page.title,
        spaceKey: page.spaceKey,
        version: page.version,
        body: { storage: { value: page.storage, representation: 'storage' } },
        url: `/wiki/spaces/${page.spaceKey}/pages/${page.pageId}`,
      };
    },

    async createPage({ spaceKey, title, bodyStorage, labels = [] }) {
      calls.push({ method: 'createPage', spaceKey, title, labels });
      nextId += 1;
      const pageId = String(nextId);
      const page = {
        pageId,
        title,
        spaceKey,
        version: 1,
        blocks: undefined,
        storage: bodyStorage,
        labels,
        deleted: false,
      };
      store.set(pageId, page);
      created.push(page);
      return { pageId, title, labels, url: `/wiki/spaces/${spaceKey}/pages/${pageId}` };
    },

    async getIssue({ issueKey }) {
      calls.push({ method: 'getIssue', issueKey });
      return {
        key: issueKey,
        summary: options.issueSummary ?? '',
        status: 'In Progress',
        priority: 'High',
        issueType: 'Incident',
        labels: [],
      };
    },

    /** Test helper: edit a page the way another team would, moving its version. */
    editPage(pageId, { title, markdown, storage, bumpVersion = true } = {}) {
      const page = store.get(String(pageId));
      if (!page) throw new Error(`no fixture page ${pageId}`);
      if (title !== undefined) page.title = title;
      if (markdown !== undefined) {
        page.blocks = markdownToBlocks(markdown);
        page.storage = blocksToStorage(page.blocks);
      }
      if (storage !== undefined) {
        page.storage = storage;
        page.blocks = undefined;
      }
      if (bumpVersion) page.version += 1;
      return page;
    },

    deletePage(pageId) {
      const page = store.get(String(pageId));
      if (page) page.deleted = true;
    },
  };
}

/**
 * Loads the runbook fixtures from disk. Each manifest entry names a Markdown
 * runbook and the Confluence page it stands in for.
 */
export async function loadFixtureAdapter({ dir = 'fixtures/runbooks', spaceKey = 'OPS' } = {}) {
  const manifest = JSON.parse(await readFile(path.join(dir, 'index.json'), 'utf8'));
  const pages = [];
  for (const entry of manifest.pages) {
    const markdown = await readFile(path.join(dir, entry.file), 'utf8');
    const { body, data } = parseFrontmatter(markdown);
    const fromFrontmatter = Array.isArray(data.keywords) ? data.keywords : String(data.keywords ?? '').split(',');
    const extra = String(entry.keywords ?? '').split(',');
    const keywords = [...new Set([...fromFrontmatter, ...extra].map((word) => String(word).trim()).filter(Boolean))].join(', ');
    const composed = [`## Keywords`, '', keywords, '', body.trim()].join('\n');
    pages.push({
      pageId: entry.pageId,
      title: entry.title,
      spaceKey: entry.spaceKey ?? spaceKey,
      markdown: composed,
    });
  }
  return createFixtureAdapter(pages, { spaceKey });
}

export async function listRunbookFiles(dir) {
  const files = await readdir(dir);
  return files.filter((file) => file.endsWith('.md')).sort();
}
