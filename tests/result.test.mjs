import assert from 'node:assert/strict';
import test from 'node:test';

import { AppError } from '../src/service.js';
import { failure, inputOf } from '../src/result.js';

test('Forge passes inputs as event.payload, and both shapes reach the handler', () => {
  assert.deepEqual(inputOf({ payload: { query: 'queue' } }), { query: 'queue' });
  assert.deepEqual(inputOf({ query: 'queue' }), { query: 'queue' });
  assert.deepEqual(inputOf(undefined), {});
});

test('an AppError becomes JSON an agent can read and act on', () => {
  const result = failure(new AppError('section_not_found', 'No section is headed "Rollback".', {
    status: 404,
    details: { headings: ['Triage'] },
  }));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'section_not_found');
  assert.equal(result.error.status, 404);
  assert.deepEqual(result.error.details.headings, ['Triage']);
});

test('an unexpected error still becomes JSON, never a thrown stack', () => {
  const result = failure(new TypeError('cannot read property of undefined'));
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'unexpected_error');
  assert.match(result.error.message, /cannot read property/u);
});
