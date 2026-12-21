import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCql, cleanExcerpt, rankCandidates, STUB_MARKER } from '../src/core/search.js';
import { coverage, corpusTokensOf, stem, tokenize } from '../src/core/terms.js';

test('CQL targets the space, pages only, and skips stub pages', () => {
  const cql = buildCql({ query: 'payment webhook 500s', spaceKey: 'OPS' });
  assert.match(cql, /space = "OPS"/u);
  assert.match(cql, /type = page/u);
  assert.ok(cql.includes(`text !~ "${STUB_MARKER}"`));
  assert.match(cql, /text ~ "payment\*"/u);
});

test('CQL escapes quotes so a value cannot break out of the query', () => {
  const cql = buildCql({ query: 'replay the queue', spaceKey: 'A"B\\C' });
  assert.ok(cql.includes('space = "A\\"B\\\\C"'), cql);
});

test('ranking favours the page whose title and excerpt cover the question', () => {
  const ranked = rankCandidates(
    [
      { pageId: '1', title: 'Queues: consumer backlog', excerpt: 'Drain the queue by scaling consumers.' },
      { pageId: '2', title: 'Security: TLS certificate rotation', excerpt: 'Rotate the certificate with openssl.' },
    ],
    'drain the consumer queue backlog',
  );
  assert.equal(ranked[0].pageId, '1');
  assert.ok(ranked[0].score > ranked[1].score);
});

test('excerpts lose the search highlight markup', () => {
  assert.equal(cleanExcerpt('@@@hl@@@replay@@@endhl@@@ the <b>dlq</b>'), 'replay the dlq');
});

test('stemming lets a question and a runbook meet halfway', () => {
  assert.equal(stem('releases'), 'releas');
  assert.equal(stem('release'), 'releas');
  assert.equal(stem('hitting'), 'hit');
  assert.equal(stem('rotation'), 'rotat');
  assert.equal(stem('rotate'), 'rotat');
});

test('coverage reports matched and missing question terms', () => {
  const tokens = tokenize('rotate the tls certificate before it expires');
  const result = coverage(tokens, 'Rotate the TLS certificate with the ACME client before it expires.');
  assert.equal(result.ratio, 1);
  assert.deepEqual(result.missing, []);
});

test('Korean particles do not become missing topics', () => {
  const question = tokenize('결제 웹훅이 계속 500 에러를 반환해요');
  const corpus = corpusTokensOf(['웹훅, 결제, 에러, 실패', 'Payment webhook 500']);
  const result = coverage(question, '웹훅, 결제, 500 에러', { domainTokens: corpus });
  assert.deepEqual(result.missing, []);
  assert.equal(result.ratio, 1);
});

test('without a corpus, Korean coverage stays conservative', () => {
  const question = tokenize('결제 웹훅이 계속 500 에러를 반환해요');
  const result = coverage(question, '웹훅, 결제, 에러');
  assert.ok(result.ratio < 1);
  assert.ok(result.missing.length > 0);
});
