#!/usr/bin/env node
/**
 * Seeds the OPS space with the demo runbooks.
 *
 * Usage
 *   CONFLUENCE_BASE_URL=https://your-site.atlassian.net \
 *   CONFLUENCE_EMAIL=you@example.com \
 *   CONFLUENCE_API_TOKEN=... \
 *   node scripts/seed-confluence.mjs [--space OPS] [--dry-run]
 *
 * Each page is built from the Markdown runbook in fixtures/runbooks plus the
 * bilingual keyword line from index.json, then converted with the same block
 * renderer the app uses to read pages. `--dry-run` prints the storage XHTML and
 * verifies the round trip without touching the network, which is what the test
 * suite runs.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { blocksToStorage, markdownToBlocks, storageToBlocks, blocksToText } from '../src/core/blocks.js';
import { parseFrontmatter } from '../src/core/frontmatter.js';

const FIXTURE_DIR = path.join('fixtures', 'runbooks');

export async function buildSeedPages({ dir = FIXTURE_DIR } = {}) {
  const manifest = JSON.parse(await readFile(path.join(dir, 'index.json'), 'utf8'));
  const pages = [];

  for (const entry of manifest.pages) {
    const markdown = await readFile(path.join(dir, entry.file), 'utf8');
    const { body, data } = parseFrontmatter(markdown);
    const fromFrontmatter = Array.isArray(data.keywords) ? data.keywords : String(data.keywords ?? '').split(',');
    const extra = String(entry.keywords ?? '').split(',');
    const keywords = [...new Set([...fromFrontmatter, ...extra].map((word) => String(word).trim()).filter(Boolean))];

    const composed = [`## Keywords`, '', keywords.join(', '), '', body.trim()].join('\n');
    const blocks = markdownToBlocks(composed);
    const storage = blocksToStorage(blocks);
    const roundTrip = blocksToText(storageToBlocks(storage));

    pages.push({
      pageId: entry.pageId,
      title: entry.title,
      spaceKey: entry.spaceKey ?? manifest.space ?? 'OPS',
      blocks,
      storage,
      text: roundTrip,
      keywords,
      description: data.description ?? '',
      verification: Array.isArray(data.verification) ? data.verification : [],
    });
  }

  return pages;
}

function assertRoundTrip(pages) {
  const problems = [];
  for (const page of pages) {
    if (!page.storage.includes('<h2>Keywords</h2>')) problems.push(`${page.pageId}: keyword section missing`);
    if (page.text.length < 200) problems.push(`${page.pageId}: rendered text too short (${page.text.length})`);
    if (!page.text.includes(page.keywords[0] ?? '')) problems.push(`${page.pageId}: keywords not rendered`);
  }
  return problems;
}

async function api(baseUrl, email, token, pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    throw new Error(`${options.method ?? 'GET'} ${pathname} failed: HTTP ${response.status} ${body?.message ?? ''}`);
  }
  return body;
}

async function spaceIdFor(baseUrl, email, token, key) {
  const result = await api(baseUrl, email, token, `/wiki/api/v2/spaces?keys=${encodeURIComponent(key)}&limit=1`);
  const id = result?.results?.[0]?.id;
  if (!id) throw new Error(`No space with key ${key} is visible to this account.`);
  return String(id);
}

async function existingPage(baseUrl, email, token, spaceId, title) {
  const query = `/wiki/api/v2/pages?space-id=${spaceId}&title=${encodeURIComponent(title)}&limit=1`;
  const result = await api(baseUrl, email, token, query);
  return result?.results?.[0] ?? null;
}

async function upsertPage(baseUrl, email, token, spaceId, page) {
  const existing = await existingPage(baseUrl, email, token, spaceId, page.title);
  if (existing) {
    const currentVersion = existing.version?.number ?? 1;
    const updated = await api(baseUrl, email, token, `/wiki/api/v2/pages/${existing.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        id: existing.id,
        status: 'current',
        title: page.title,
        body: { representation: 'storage', value: page.storage },
        version: { number: currentVersion + 1, message: 'Runbook Copilot demo seed' },
      }),
    });
    return { action: 'updated', id: String(updated.id), title: updated.title };
  }

  const created = await api(baseUrl, email, token, '/wiki/api/v2/pages', {
    method: 'POST',
    body: JSON.stringify({
      spaceId,
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: page.storage },
    }),
  });
  return { action: 'created', id: String(created.id), title: created.title };
}

async function main() {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const spaceIndex = argv.indexOf('--space');
  const spaceKey = spaceIndex !== -1 ? argv[spaceIndex + 1] : 'OPS';

  const pages = await buildSeedPages();
  const problems = assertRoundTrip(pages);

  if (problems.length > 0) {
    console.error('Seed content check failed:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }

  console.log(`${pages.length} runbook pages built for space ${spaceKey} (round-trip OK).`);

  if (dryRun) {
    for (const page of pages) {
      console.log(`\n--- ${page.pageId} ${page.title} (${page.storage.length} chars of storage XHTML)`);
      console.log(page.storage.slice(0, 400));
    }
    return;
  }

  const baseUrl = (process.env.CONFLUENCE_BASE_URL ?? '').replace(/\/$/u, '');
  const email = process.env.CONFLUENCE_EMAIL ?? '';
  const token = process.env.CONFLUENCE_API_TOKEN ?? '';
  if (!baseUrl || !email || !token) {
    console.error('Set CONFLUENCE_BASE_URL, CONFLUENCE_EMAIL and CONFLUENCE_API_TOKEN, or run with --dry-run.');
    process.exitCode = 1;
    return;
  }

  const spaceId = await spaceIdFor(baseUrl, email, token, spaceKey);
  for (const page of pages) {
    const result = await upsertPage(baseUrl, email, token, spaceId, page);
    console.log(`${result.action}: ${result.title} (${result.id})`);
  }
  console.log('\nSeeded. Open the space and check that each page renders with its Keywords section.');
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed-confluence.mjs');
if (isDirectRun) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
