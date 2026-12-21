#!/usr/bin/env node
/**
 * Prints three real answers (covered / partly covered / not covered) from the
 * fixture runbooks, for the docs and for reviewing the wording.
 */
import { loadFixtureAdapter } from '../src/adapters/fixture.js';
import { createService } from '../src/service.js';

const questions = [
  'Payment webhook deliveries are failing with HTTP 500. What do we check first?',
  'How do we reverse a settlement and re-run the payout file?',
  'How do we restore a deleted S3 bucket from an older backup?',
];

for (const question of questions) {
  const adapter = await loadFixtureAdapter({ dir: 'fixtures/runbooks' });
  const answer = await createService(adapter).answerQuestion({ question });
  console.log(`\n### ${question}\n`);
  console.log(`status: ${answer.status} (${answer.statusReason})`);
  if (answer.primary) console.log(`source: ${answer.primary.pageTitle} › ${answer.primary.heading} (v${answer.primary.version})`);
  if (answer.steps.length) console.log('steps:');
  for (const step of answer.steps) console.log(`  ${step.n}. ${step.text}`);
  if (answer.guardrails.length) console.log('guardrails:');
  for (const guardrail of answer.guardrails) console.log(`  - ${guardrail.text}`);
  if (answer.scopeStatements.length) console.log('out of scope:');
  for (const scope of answer.scopeStatements) console.log(`  - ${scope.text} (${scope.pageTitle} › ${scope.heading})`);
  if (answer.missingTopics.length) console.log(`not in the runbooks: ${answer.missingTopics.join(', ')}`);
  console.log(`re-check: ${answer.recheck.status} ${answer.recheck.pageVersion ? `(v${answer.recheck.pageVersion})` : ''}`);
  console.log(`citations: ${answer.citations.length}, all verified: ${answer.citations.every((citation) => citation.verified)}`);
}
