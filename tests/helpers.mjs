import { fileURLToPath } from 'node:url';

import { loadFixtureAdapter } from '../src/adapters/fixture.js';
import { createService } from '../src/service.js';

export const RUNBOOK_DIR = fileURLToPath(new URL('../fixtures/runbooks', import.meta.url));
export const QUESTIONS_PATH = fileURLToPath(new URL('../fixtures/questions.json', import.meta.url));
export const APP_DIR = fileURLToPath(new URL('..', import.meta.url));

/** A fresh fixture-backed service per test, so edits never leak between tests. */
export async function makeService(options = {}) {
  const adapter = await loadFixtureAdapter({ dir: RUNBOOK_DIR });
  const service = createService(adapter, options);
  return { adapter, service };
}
