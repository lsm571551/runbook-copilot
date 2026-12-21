import assert from 'node:assert/strict';
import test from 'node:test';

import { MAX_QUOTE_LENGTH, verifyQuote } from '../src/core/verify.js';

const SECTION = [
  '1. Check `payments_webhook_http_5xx_ratio` over the last 15 minutes.',
  '- Never rotate the signing secret again during an incident.',
  'Replay only after the 5xx ratio is below 0.5% for 15 minutes.',
].join('\n\n');

test('an exact sentence verifies and comes back verbatim', () => {
  const result = verifyQuote(SECTION, 'Replay only after the 5xx ratio is below 0.5% for 15 minutes.');
  assert.equal(result.verified, true);
  assert.equal(result.reason, 'exact_match');
  assert.equal(result.verbatim, 'Replay only after the 5xx ratio is below 0.5% for 15 minutes.');
  assert.equal(SECTION.slice(result.matchedSpan.start, result.matchedSpan.end), result.verbatim);
});

test('list item text verifies inside a section that shows markers', () => {
  const result = verifyQuote(SECTION, 'Never rotate the signing secret again during an incident.');
  assert.equal(result.verified, true);
  assert.equal(result.verbatim, 'Never rotate the signing secret again during an incident.');
});

test('case, curly quotes and extra whitespace do not decide a citation', () => {
  const result = verifyQuote(SECTION, '  check `PAYMENTS_WEBHOOK_HTTP_5XX_RATIO`   over the last 15 minutes. ');
  assert.equal(result.verified, true);
});

test('a rewritten sentence does not verify, and the closest sentence is offered', () => {
  const result = verifyQuote(SECTION, 'Replay only after the 5xx ratio is under 0.5% for 15 minutes.');
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'quote_not_in_section');
  assert.ok(result.similarity > 0.4);
  assert.ok(result.closest, 'a near match should report the current wording');
  assert.match(result.closest.text, /Replay only after/u);
});

test('an unrelated sentence refuses without a closest match', () => {
  const result = verifyQuote(SECTION, 'Restart every pod in the cluster twice.');
  assert.equal(result.verified, false);
  assert.equal(result.closest, undefined);
});

test('quotes longer than the citation limit are rejected before searching', () => {
  const result = verifyQuote(SECTION, 'x'.repeat(MAX_QUOTE_LENGTH + 1));
  assert.equal(result.verified, false);
  assert.equal(result.reason, 'quote_too_long');
  assert.equal(result.quoteLength, MAX_QUOTE_LENGTH + 1);
});

test('an empty quote is rejected', () => {
  assert.equal(verifyQuote(SECTION, '   ').reason, 'empty_quote');
});

test('a quote from another section is not accepted here', () => {
  const other = 'Cancel sessions idle in transaction for longer than ten minutes, oldest first.';
  const result = verifyQuote(SECTION, other);
  assert.equal(result.verified, false);
});
