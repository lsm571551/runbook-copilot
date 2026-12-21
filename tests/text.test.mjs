import assert from 'node:assert/strict';
import test from 'node:test';

import {
  foldPunctuation,
  normalizeText,
  normalizeWithMap,
  splitSentences,
  trigramSimilarity,
  truncate,
} from '../src/core/text.js';

test('normalisation folds the differences a reader does not see', () => {
  assert.equal(normalizeText('The  Dead-Letter   QUEUE'), 'the dead-letter queue');
  assert.equal(normalizeText('\u201cReplay\u201d only after'), '"replay" only after');
  assert.equal(normalizeText('\ufb01nd the ratio'), 'find the ratio'); // ligature compatibility mapping
  assert.equal(normalizeText('\uff21\uff22\uff23'), 'abc'); // full-width letters
  assert.equal(normalizeText('a\u00a0b'), 'a b');
  assert.equal(normalizeText('   '), '');
});

test('the index map points back into the original text', () => {
  const source = 'Check the  SERVED certificate';
  const { src, norm, starts, ends } = normalizeWithMap(source);
  const at = norm.indexOf('the served');
  assert.ok(at >= 0);
  const start = starts[at];
  const end = ends[at + 'the served'.length - 1];
  assert.equal(src.slice(start, end), 'the  SERVED');
});

test('foldPunctuation keeps length stable for typographic characters', () => {
  const input = '\u2018a\u2019 \u201cb\u201d \u2013 \u2014';
  assert.equal(foldPunctuation(input).length, input.length);
  assert.equal(foldPunctuation(input), "'a' \"b\" - -");
});

test('sentences split without eating the terminator', () => {
  const sentences = splitSentences('Check the ratio. Then read the queue. Done.');
  assert.deepEqual(sentences, ['Check the ratio.', 'Then read the queue.', 'Done.']);
});

test('decimals and e.g. do not split a sentence', () => {
  assert.deepEqual(splitSentences('Wait 2.5 minutes, e.g. after the deploy.'), [
    'Wait 2.5 minutes, e.g. after the deploy.',
  ]);
  assert.equal(splitSentences('Wait. Then replay.').length, 2);
});

test('trigram similarity separates a match from a rewrite', () => {
  assert.equal(trigramSimilarity('replay the queue', 'replay the queue'), 1);
  assert.ok(trigramSimilarity('replay the queue after the gate', 'replay the queue after the gate') > 0.99);
  assert.ok(trigramSimilarity('replay the queue', 'rotate the certificate') < 0.3);
});

test('truncate keeps words whole and flags the cut', () => {
  const long = 'word '.repeat(100).trim();
  const result = truncate(long, 40);
  assert.ok(result.truncated);
  assert.ok([...result.text].length <= 41);
  assert.ok(!result.text.includes('  '));
  assert.equal(truncate('short', 40).truncated, false);
});
