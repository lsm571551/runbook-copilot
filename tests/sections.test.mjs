import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSections, findSection, isQuotableSection, listHeadings } from '../src/core/sections.js';
import { markdownToBlocks } from '../src/core/blocks.js';

const PAGE = markdownToBlocks(`
## Summary

Short description.

## Triage (first 5 minutes)

Read the pool metrics.

### Reading the queue

Count the waiting sessions.

## Guardrails

- Never delete rows.

## Verification

- wait queue is zero
`);

test('sections carry heading, path and their own text', () => {
  const sections = buildSections(PAGE, { pageId: '1', pageTitle: 'Page', version: 7 });
  assert.deepEqual(listHeadings(sections), [
    'Summary',
    'Triage (first 5 minutes)',
    'Triage (first 5 minutes) > Reading the queue',
    'Guardrails',
    'Verification',
  ]);
  const nested = sections.find((section) => section.heading === 'Reading the queue');
  assert.equal(nested.level, 3);
  assert.equal(nested.version, 7);
  assert.equal(nested.pageId, '1');
  assert.equal(nested.text, 'Count the waiting sessions.');
});

test('findSection prefers the full path, then the heading, then a partial', () => {
  const sections = buildSections(PAGE);
  assert.equal(findSection(sections, 'Triage (first 5 minutes) > Reading the queue').match, 'path');
  assert.equal(findSection(sections, 'reading the queue').match, 'heading');
  assert.equal(findSection(sections, 'reading').match, 'partial');
  assert.equal(findSection(sections, 'nothing like this').section, null);
});

test('an ambiguous heading returns candidates instead of a guess', () => {
  const sections = buildSections(markdownToBlocks('## Steps\n\nA.\n\n## Steps\n\nB.\n'));
  const result = findSection(sections, 'Steps');
  assert.equal(result.section, null);
  assert.equal(result.candidates.length, 2);
});

test('metadata sections are not quotable as a procedure', () => {
  const sections = buildSections(PAGE);
  const byHeading = new Map(sections.map((section) => [section.heading, section]));
  assert.equal(isQuotableSection(byHeading.get('Summary')), false);
  assert.equal(isQuotableSection(byHeading.get('Guardrails')), false);
  assert.equal(isQuotableSection(byHeading.get('Verification')), false);
  assert.equal(isQuotableSection(byHeading.get('Triage (first 5 minutes)')), true);
});
