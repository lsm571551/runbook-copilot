#!/usr/bin/env node
/**
 * Offline evaluation of the answer pipeline.
 *
 * Runs every question in `fixtures/questions.json` against the fixture adapter
 * (the same runbooks the demo seeds into Confluence) and compares the answer's
 * status and source page with what a reader of those runbooks would expect.
 * This is the measurement behind the submission's "Potential Impact" claim: the
 * empty answers are graded as strictly as the filled ones.
 */

import { readFile } from 'node:fs/promises';

import { loadFixtureAdapter } from '../src/adapters/fixture.js';
import { createService } from '../src/service.js';

export async function runEvaluation({ runbooksDir = 'fixtures/runbooks', questionsPath = 'fixtures/questions.json' } = {}) {
  const questions = JSON.parse(await readFile(questionsPath, 'utf8'));
  const rows = [];
  let statusChecks = 0;
  let statusPasses = 0;
  let pageChecks = 0;
  let pagePasses = 0;
  let citationCount = 0;
  let unverified = 0;

  for (const item of questions) {
    const adapter = await loadFixtureAdapter({ dir: runbooksDir });
    const service = createService(adapter);
    const answer = await service.answerQuestion({ question: item.question });
    const expected = item.expect ?? {};

    const statusOk = !expected.status || answer.status === expected.status;
    if (expected.status) {
      statusChecks += 1;
      if (statusOk) statusPasses += 1;
    }

    const seenPageIds = new Set([
      answer.primary?.pageId,
      ...(answer.examined ?? []).map((entry) => entry.pageId),
      ...(answer.scopeStatements ?? []).map((entry) => entry.pageId),
    ]);
    const pageOk = !expected.pageId || seenPageIds.has(expected.pageId);
    if (expected.pageId) {
      pageChecks += 1;
      if (pageOk) pagePasses += 1;
    }

    for (const citation of answer.citations ?? []) {
      citationCount += 1;
      if (!citation.verified) unverified += 1;
    }

    rows.push({
      id: item.id,
      lang: item.lang ?? 'en',
      question: item.question,
      expectedStatus: expected.status ?? null,
      actualStatus: answer.status,
      expectedPageId: expected.pageId ?? null,
      actualPageId: answer.primary?.pageId ?? null,
      pageInTrace: expected.pageId ? seenPageIds.has(expected.pageId) : null,
      steps: answer.steps?.length ?? 0,
      citations: answer.citations?.length ?? 0,
      recheck: answer.recheck?.status ?? null,
      ok: statusOk && pageOk,
    });
  }

  return {
    rows,
    statusChecks,
    statusPasses,
    pageChecks,
    pagePasses,
    citationCount,
    unverified,
    statusAccuracy: statusChecks === 0 ? 0 : statusPasses / statusChecks,
    pageAccuracy: pageChecks === 0 ? 0 : pagePasses / pageChecks,
    overallAccuracy: statusChecks === 0 ? 0 : statusPasses / statusChecks,
  };
}

function print(report) {
  const pad = (value, width) => String(value).padEnd(width);
  console.log(`${pad('id', 5)}${pad('lang', 6)}${pad('expected', 18)}${pad('actual', 18)}${pad('steps', 7)}${pad('cites', 7)}ok`);
  for (const row of report.rows) {
    console.log(
      `${pad(row.id, 5)}${pad(row.lang, 6)}${pad(row.expectedStatus ?? '-', 18)}${pad(row.actualStatus, 18)}${pad(row.steps, 7)}${pad(row.citations, 7)}${row.ok ? 'PASS' : 'FAIL'}`,
    );
  }
  console.log('');
  console.log(`status accuracy : ${(report.statusAccuracy * 100).toFixed(1)}% (${report.statusPasses}/${report.statusChecks})`);
  console.log(`source page hit : ${(report.pageAccuracy * 100).toFixed(1)}% (${report.pagePasses}/${report.pageChecks})`);
  console.log(`citations       : ${report.citationCount} (${report.unverified} unverified)`);
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith('evaluate.mjs');
if (isDirectRun) {
  const report = await runEvaluation();
  print(report);
  if (process.argv.includes('--json')) console.log(JSON.stringify(report.rows, null, 2));
  if (report.statusAccuracy < 0.85) process.exitCode = 1;
}
