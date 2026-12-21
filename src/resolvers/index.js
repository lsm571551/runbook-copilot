/**
 * UI Kit resolver for the Jira Service Management incident panel.
 *
 * The resolver only orchestrates; all logic lives in src/service.js so the same
 * behaviour is covered by the offline test suite.
 */

import ResolverModule from '@forge/resolver';

import { createService } from '../service.js';
import { forgeAdapter } from '../adapters/forge.js';
import { failure } from '../result.js';

// The Forge bundler and plain Node resolve this CommonJS default differently.
const Resolver = typeof ResolverModule === 'function' ? ResolverModule : ResolverModule.default;
const resolver = new Resolver();
const service = createService(forgeAdapter, { spaceKey: 'OPS' });

function issueKeyOf(req) {
  return req?.payload?.issueKey ?? req?.context?.extension?.issue?.key ?? null;
}

resolver.define('issueContext', async (req) => {
  const issueKey = issueKeyOf(req);
  if (!issueKey) return { ok: true, issue: null };
  try {
    const issue = await forgeAdapter.getIssue({ issueKey });
    return { ok: true, issue };
  } catch (error) {
    return { ok: true, issue: null, warning: error?.message ?? 'The issue could not be read.' };
  }
});

resolver.define('runbookAnswer', async (req) => {
  try {
    const question = req?.payload?.question;
    const result = await createService(forgeAdapter, { spaceKey: req?.payload?.spaceKey ?? 'OPS' }).answerQuestion({
      question,
      issueKey: issueKeyOf(req),
      spaceKey: req?.payload?.spaceKey,
    });
    return { ok: true, answer: result };
  } catch (error) {
    return failure(error);
  }
});

resolver.define('proposeStub', async (req) => {
  try {
    const payload = req?.payload ?? {};
    const result = await service.proposeRunbookStub({
      title: payload.title,
      context: payload.context,
      issueKey: issueKeyOf(req),
      spaceKey: payload.spaceKey,
    });
    return { ok: true, ...result };
  } catch (error) {
    return failure(error);
  }
});

export const handler = resolver.getDefinitions();
