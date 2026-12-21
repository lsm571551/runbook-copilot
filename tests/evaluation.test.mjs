import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { parseFrontmatter } from '../src/core/frontmatter.js';
import { APP_DIR, QUESTIONS_PATH } from './helpers.mjs';
import { runEvaluation } from '../tools/evaluate.mjs';

const SKILL_PATH = path.join(APP_DIR, 'skills', 'runbook-answerer', 'SKILL.md');

test('the skill file follows the Agent Skills format Forge validates', async () => {
  const body = await readFile(SKILL_PATH, 'utf8');
  const { data } = parseFrontmatter(body);

  assert.equal(data.name, 'runbook-answerer');
  assert.ok(data.description.length >= 50 && data.description.length <= 1024);
  assert.deepEqual(String(data['allowed-tools']).split(/\s+/u).sort(), [
    'get-runbook-section',
    'search-runbooks',
    'verify-quote',
  ]);
  assert.ok(body.split('\n').length <= 500, 'SKILL.md body must stay under 500 lines');
});

test('the skill states the rules that make the answers trustworthy', async () => {
  const body = await readFile(SKILL_PATH, 'utf8');
  for (const rule of [
    'verify-quote',
    'verified: false',
    'not_covered',
    'partially_covered',
    'Never invent',
    '240',
  ]) {
    assert.ok(body.includes(rule), `SKILL.md must mention ${rule}`);
  }
});

test('the agent prompt keeps the model inside the runbooks', async () => {
  const prompt = await readFile(path.join(APP_DIR, 'resource', 'agent', 'prompts', 'agent-prompt.txt'), 'utf8');
  assert.match(prompt, /runbook-answerer/u);
  assert.match(prompt, /Do not offer general advice|refuse/iu);
  assert.ok([...prompt].length < 2000, 'the prompt is a role description, not a knowledge dump');
});

test('the offline evaluation keeps its accuracy and never shows an unverified citation', async () => {
  const report = await runEvaluation({ questionsPath: QUESTIONS_PATH });
  const expectedCovered = report.rows.filter((row) => row.expectedStatus === 'covered');
  const coveredHits = expectedCovered.filter((row) => row.actualStatus === 'covered').length;

  assert.equal(report.unverified, 0, 'every citation shown must have been verified against the page');
  assert.ok(report.statusAccuracy >= 0.8, `status accuracy dropped to ${(report.statusAccuracy * 100).toFixed(1)}%`);
  assert.equal(coveredHits, expectedCovered.length, 'a question the runbooks answer must not be reported empty');
  assert.ok(report.pageAccuracy >= 0.95, 'the cited page must be the page a reader would pick');

  const refusals = report.rows.filter((row) => row.actualStatus === 'not_covered');
  const trueRefusals = refusals.filter((row) => row.expectedStatus === 'not_covered');
  assert.equal(trueRefusals.length, refusals.length, 'an empty answer must only be given for a real gap');
});

test('the evaluation covers both languages and all three outcomes', async () => {
  const { rows } = await runEvaluation({ questionsPath: QUESTIONS_PATH });
  const statuses = new Set(rows.map((row) => row.expectedStatus));
  const languages = new Set(rows.map((row) => row.lang));
  assert.deepEqual([...statuses].sort(), ['covered', 'not_covered', 'partially_covered']);
  assert.deepEqual([...languages].sort(), ['en', 'ko']);
  assert.ok(rows.length >= 24);
});
