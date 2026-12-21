import assert from 'node:assert/strict';
import test from 'node:test';

import { AppError } from '../src/service.js';
import { makeService } from './helpers.mjs';

const DRIFTED_PAGE = `## Keywords

웹훅, 결제, payment, webhook, 500, delivery

## Summary

Payment webhook returns HTTP 500.

## Triage (first 5 minutes)

Open the provider status page and check for a published incident.

Ask the payments channel whether anyone rotated the signing secret today.

## Root causes and fixes

If the log shows connection errors, follow rb-02-db-pool-exhaustion before replaying anything.

## Guardrails

- Do not rotate the signing secret again during an incident.
`;

test('a covered question returns steps that all carry a verified citation', async () => {
  const { service } = await makeService();
  const answer = await service.answerQuestion({ question: 'Payment webhook deliveries are failing with HTTP 500, what do we check first?' });

  assert.equal(answer.status, 'covered');
  assert.equal(answer.primary.pageId, '1001');
  assert.ok(answer.steps.length >= 2);
  assert.ok(answer.citations.length >= answer.steps.length);

  const ids = new Set(answer.citations.map((citation) => citation.id));
  for (const step of answer.steps) {
    assert.ok(ids.has(step.citationId), `step ${step.n} points at a missing citation`);
  }
  for (const citation of answer.citations) {
    assert.equal(citation.verified, true);
    assert.ok(citation.pageTitle && citation.heading);
    assert.ok(citation.pageVersion >= 1);
  }
  assert.equal(answer.recheck.status, 'unchanged');
  assert.match(answer.cql, /space = "OPS"/u);
});

test('guardrails from the page travel with the answer', async () => {
  const { service } = await makeService();
  const answer = await service.answerQuestion({ question: 'payment webhook 500s, what do we check first?' });
  assert.ok(answer.guardrails.length >= 1, 'the runbook guardrail should be shown');
  const guardrailCitations = answer.citations.filter((citation) => citation.kind === 'guardrail');
  assert.ok(guardrailCitations.length >= 1);
});

test('a question no runbook covers is answered with an empty answer', async () => {
  const { service } = await makeService();
  const answer = await service.answerQuestion({ question: 'How do we restore a deleted S3 bucket from an older backup?' });
  assert.equal(answer.status, 'not_covered');
  assert.equal(answer.emptyAnswerIsTheAnswer, true);
  assert.deepEqual(answer.steps, []);
  assert.deepEqual(answer.citations, []);
});

test('a runbook that says "not covered" is quoted instead of guessed', async () => {
  const { service } = await makeService();
  const answer = await service.answerQuestion({ question: 'How do we process a refund for a merchant after a failed payout?' });
  assert.notEqual(answer.status, 'covered');
  assert.ok(answer.scopeStatements.length >= 1);
  assert.match(answer.scopeStatements[0].text, /refund|reversal/iu);
});

/** Another team edits the page between the read and the re-check. */
function editAfterFirstRead(adapter, pageId, edit) {
  const original = adapter.getPage.bind(adapter);
  let reads = 0;
  adapter.getPage = async (args) => {
    const page = await original(args);
    if (String(args.pageId) === String(pageId)) {
      reads += 1;
      if (reads === 1) adapter.editPage(pageId, edit);
    }
    return page;
  };
}

test('the page is re-read and a changed runbook drops the stale steps', async () => {
  const { adapter, service } = await makeService();
  const before = await service.answerQuestion({ question: 'payment webhook 500s, what do we check first?' });
  const staleStep = before.steps[0].text;

  editAfterFirstRead(adapter, '1001', { markdown: DRIFTED_PAGE, bumpVersion: true });
  const answer = await service.answerQuestion({ question: 'payment webhook 500s, what do we check first?' });

  assert.equal(answer.recheck.status, 'changed');
  assert.equal(answer.recheck.fromVersion, 1);
  assert.equal(answer.recheck.toVersion, 2);
  assert.ok(answer.recheck.dropped >= 1);
  assert.ok(!answer.steps.some((step) => step.text === staleStep), 'a stale sentence must not survive the re-read');
  assert.ok(answer.steps.some((step) => /provider status page/u.test(step.text)), 'the current wording is used');
  for (const citation of answer.citations) {
    assert.equal(citation.pageVersion, 2, 'citations must name the version they were checked against');
  }
});

test('a section that disappeared leaves no citation behind', async () => {
  const { adapter, service } = await makeService();
  editAfterFirstRead(adapter, '1001', {
    markdown: '## Keywords\n\n웹훅, payment, webhook\n\n## Summary\n\nPayment webhook returns HTTP 500.\n',
  });
  const answer = await service.answerQuestion({ question: 'payment webhook 500s, what do we check first?' });
  assert.equal(answer.recheck.status, 'section_removed');
  assert.deepEqual(answer.steps, []);
  assert.equal(answer.status, 'not_covered');
});

test('getRunbookSection resolves a heading and lists what the page has', async () => {
  const { service } = await makeService();
  const section = await service.getRunbookSection({ pageId: '1001', heading: 'Triage' });
  assert.equal(section.pageId, '1001');
  assert.equal(section.heading, 'Triage (first 5 minutes)');
  assert.equal(section.match, 'partial');
  assert.match(section.text, /payments_webhook_http_5xx_ratio/u);
  assert.ok(section.headings.includes('Guardrails'));
  assert.equal(section.pageVersion, 1);
});

test('an unknown heading fails with the headings the page does have', async () => {
  const { service } = await makeService();
  await assert.rejects(
    () => service.getRunbookSection({ pageId: '1001', heading: 'Rollback' }),
    (error) => {
      assert.ok(error instanceof AppError);
      assert.equal(error.code, 'section_not_found');
      assert.ok(error.details.headings.includes('Replay'));
      return true;
    },
  );
});

test('a page the user cannot see is reported as missing', async () => {
  const { service } = await makeService();
  await assert.rejects(
    () => service.getRunbookSection({ pageId: '9999', heading: 'Summary' }),
    (error) => error.code === 'page_not_found',
  );
});

test('verify-quote returns the page wording and refuses a paraphrase', async () => {
  const { service } = await makeService();
  const quote = 'Read the dead-letter queue depth with `queue.dlq_depth`; above 100 means the consumer is stuck rather than merely slow.';
  const verified = await service.verifyQuote({ pageId: '1001', heading: 'Triage (first 5 minutes)', quote });
  assert.equal(verified.verified, true);
  assert.equal(verified.verbatim, quote);
  assert.equal(verified.pageVersion, 1);
  assert.match(verified.guidance, /Cite the verbatim text/u);

  const paraphrase = await service.verifyQuote({
    pageId: '1001',
    heading: 'Triage (first 5 minutes)',
    quote: 'Check the dead letter queue and restart the consumer if it is stuck.',
  });
  assert.equal(paraphrase.verified, false);
  assert.match(paraphrase.guidance, /Do not cite/u);
});

test('verify-quote enforces the 240 character citation limit', async () => {
  const { service } = await makeService();
  await assert.rejects(
    () => service.verifyQuote({ pageId: '1001', heading: 'Triage (first 5 minutes)', quote: 'x'.repeat(241) }),
    (error) => error.code === 'quote_too_long',
  );
});

test('search ranks candidates and reports the query it ran', async () => {
  const { service } = await makeService();
  const result = await service.searchRunbooks({ query: 'TLS certificate rotation' });
  assert.equal(result.spaceKey, 'OPS');
  assert.ok(result.candidates.length >= 1);
  assert.equal(result.candidates[0].pageId, '1005');
  assert.ok(result.candidates[0].title.includes('TLS'));
  assert.match(result.cql, /text ~ "certificat\*"/u);
});

test('a stub records the gap, is excluded from search, and never becomes an answer', async () => {
  const { service } = await makeService();
  const question = 'How do we restore a deleted S3 bucket from an older backup?';

  const stub = await service.proposeRunbookStub({ title: 'Restore a deleted object bucket', context: question, issueKey: 'OPS-42' });
  assert.equal(stub.created, true);
  assert.match(stub.pageTitle, /^\[Runbook stub\]/u);

  const { adapter } = { adapter: service.adapter };
  const page = await adapter.getPage({ pageId: stub.pageId });
  assert.match(page.storage ?? page.body.storage.value, /RUNBOOKSTUB/u);
  assert.match(page.body.storage.value, /OPS-42/u);
  assert.ok(!/step 1|procedure:/iu.test(page.body.storage.value), 'the stub must not contain an invented procedure');

  const search = await service.searchRunbooks({ query: 'restore deleted bucket backup' });
  assert.ok(!search.candidates.some((candidate) => candidate.pageId === stub.pageId));

  const answer = await service.answerQuestion({ question });
  assert.equal(answer.status, 'not_covered');
});

test('input is validated before any request is made', async () => {
  const { service, adapter } = await makeService();
  const before = adapter.calls.length;
  await assert.rejects(() => service.searchRunbooks({ query: '   ' }), (error) => error.code === 'missing_query');
  await assert.rejects(
    () => service.searchRunbooks({ query: 'queue', spaceKey: 'OPS" OR space = "X' }),
    (error) => error.code === 'invalid_space_key',
  );
  await assert.rejects(() => service.answerQuestion({}), (error) => error.code === 'missing_question');
  await assert.rejects(() => service.proposeRunbookStub({ title: 'x' }), (error) => error.code === 'missing_context');
  assert.equal(adapter.calls.length, before, 'invalid input must not reach Confluence');
});

test('a Confluence failure is reported as a structured error, not a stack trace', async () => {
  const { service, adapter } = await makeService();
  adapter.searchPages = async () => {
    const error = new Error('Confluence search failed with HTTP 403.');
    error.status = 403;
    throw error;
  };
  await assert.rejects(
    () => service.answerQuestion({ question: 'payment webhook 500s' }),
    (error) => /HTTP 403/u.test(error.message),
  );
});
