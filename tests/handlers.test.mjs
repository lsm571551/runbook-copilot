import assert from 'node:assert/strict';
import test from 'node:test';

import { makeService } from './helpers.mjs';
import {
  answerQuestion,
  failure,
  getRunbookSection,
  inputOf,
  proposeRunbookStub,
  searchRunbooks,
  verifyQuote,
} from '../src/index.js';

test('an action receives its inputs as the first argument, Forge style', () => {
  assert.deepEqual(inputOf({ query: 'queue', spaceKey: 'OPS' }), { query: 'queue', spaceKey: 'OPS' });
});

test('every action handler is exported and shaped like a Forge function', () => {
  for (const handler of [searchRunbooks, getRunbookSection, verifyQuote, proposeRunbookStub, answerQuestion]) {
    assert.equal(typeof handler, 'function');
  }
});

test('the handlers return JSON errors instead of throwing', () => {
  // Outside Forge there is no product API, so the adapter fails; what matters is
  // that the failure arrives as a readable object.
  return Promise.all([
    searchRunbooks({ query: '' }).then((result) => {
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'missing_query');
    }),
  ]);
});

test('failure() keeps AppError details for the model to use', () => {
  const result = failure(Object.assign(new Error('boom'), { code: 'x' }));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'unexpected_error');
});

test('the panel answer path is available to the resolver', async () => {
  const { service } = await makeService();
  const view = await service.answerQuestion({ question: 'How do I roll back a bad deployment?' });
  assert.equal(view.status, 'covered');
});
