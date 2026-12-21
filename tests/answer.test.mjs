import assert from 'node:assert/strict';
import test from 'node:test';

import {
  classifyAnswer,
  extractGuardrails,
  extractScopeStatement,
  extractStepCandidates,
  isOutOfScopeSection,
} from '../src/core/answer.js';
import { buildSections } from '../src/core/sections.js';
import { markdownToBlocks } from '../src/core/blocks.js';

const PAGE = buildSections(
  markdownToBlocks(`
## Fixes

Cancel sessions idle in transaction for longer than ten minutes, oldest first.

If the wait queue keeps growing, add one read replica and move reporting traffic to it.

## Guardrails

- Direct DELETE on payments tables is not permitted for on-call; it requires a change request.
- Never raise max_connections without finding the leaking client first.

## Not covered

Reversals and refund batches are not covered by this runbook; refunds and reversals are handled by the finance team.
`),
);

test('steps come from the page, in order', () => {
  const fixes = PAGE.find((section) => section.heading === 'Fixes');
  const steps = extractStepCandidates(fixes);
  assert.equal(steps.length, 2);
  assert.match(steps[0], /^Cancel sessions idle/u);
});

test('ordered lists win over prose when both exist', () => {
  const sections = buildSections(
    markdownToBlocks('## Steps\n\nProse that starts with Check the ratio first.\n\n1. Do the first thing now.\n2. Do the second thing now.\n'),
  );
  assert.deepEqual(extractStepCandidates(sections[0]), ['Do the first thing now.', 'Do the second thing now.']);
});

test('guardrails are the sentences that constrain the responder', () => {
  const guardrails = PAGE.find((section) => section.heading === 'Guardrails');
  const found = extractGuardrails(guardrails);
  assert.equal(found.length, 2);
  assert.match(found[0], /not permitted/u);
});

test('an out-of-scope section is recognised and quoted', () => {
  const scope = PAGE.find((section) => section.heading === 'Not covered');
  assert.equal(isOutOfScopeSection(scope), true);
  assert.match(extractScopeStatement(scope), /not covered by this runbook/u);
  const fixes = PAGE.find((section) => section.heading === 'Fixes');
  assert.equal(isOutOfScopeSection(fixes), false);
});

test('classification: verified steps with real coverage is covered', () => {
  assert.deepEqual(classifyAnswer({ steps: 3, citationCount: 4, termCoverage: 0.8, sectionCoverage: 0.7 }), {
    status: 'covered',
    reason: 'verified_citations',
  });
});

test('classification: one step and a thin match is only partial', () => {
  assert.equal(classifyAnswer({ steps: 1, citationCount: 1, termCoverage: 0.45, sectionCoverage: 0.4 }).status, 'partially_covered');
});

test('classification: a weak section match is not an answer', () => {
  assert.deepEqual(classifyAnswer({ steps: 3, citationCount: 3, termCoverage: 0.4, sectionCoverage: 0.1 }), {
    status: 'not_covered',
    reason: 'weak_match',
  });
});

test('classification: an exclusion that matches the question wins', () => {
  assert.deepEqual(classifyAnswer({ steps: 2, citationCount: 2, termCoverage: 0.6, sectionCoverage: 0.6, scopeCoverage: 0.7 }), {
    status: 'not_covered',
    reason: 'explicitly_out_of_scope',
  });
});

test('classification: a page that excludes part of the question cannot be fully covered', () => {
  assert.equal(
    classifyAnswer({ steps: 2, citationCount: 3, termCoverage: 0.8, sectionCoverage: 0.8, scopeCoverage: 0.2 }).status,
    'partially_covered',
  );
});

test('classification: no citations means no answer', () => {
  assert.equal(classifyAnswer({ steps: 0, citationCount: 0, termCoverage: 0, sectionCoverage: 0 }).status, 'not_covered');
});
