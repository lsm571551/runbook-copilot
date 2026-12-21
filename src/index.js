/**
 * Forge function handlers backing the `action` modules.
 *
 * Forge calls an action function with `(payload, context)`: the payload holds
 * the inputs the model filled in plus, in an issue/page context, a `context`
 * object with the deterministic Atlassian identifiers. Every handler returns
 * JSON (no thrown error reaches the agent as a stack trace) so a model can read
 * `ok: false` and act on the error code.
 */

import { createService } from './service.js';
import { forgeAdapter } from './adapters/forge.js';
import { failure, inputOf } from './result.js';

const service = createService(forgeAdapter, { spaceKey: 'OPS' });

/** Forge puts the deterministic app context inside the payload. */
function appContextOf(event) {
  return event?.context?.jira || event?.context?.confluence ? event.context : (event?.payload?.context ?? event?.context ?? {});
}

function issueKeyFrom(event) {
  const context = appContextOf(event);
  return context?.jira?.issueKey ?? null;
}

export async function searchRunbooks(event) {
  try {
    const input = inputOf(event);
    const context = appContextOf(event);
    return {
      ok: true,
      ...(await service.searchRunbooks({
        ...input,
        spaceKey: input.spaceKey ?? context?.confluence?.spaceKey,
      })),
    };
  } catch (error) {
    return failure(error);
  }
}

export async function getRunbookSection(event) {
  try {
    return { ok: true, ...(await service.getRunbookSection(inputOf(event))) };
  } catch (error) {
    return failure(error);
  }
}

export async function verifyQuote(event) {
  try {
    return { ok: true, ...(await service.verifyQuote(inputOf(event))) };
  } catch (error) {
    return failure(error);
  }
}

export async function proposeRunbookStub(event) {
  try {
    const input = inputOf(event);
    return {
      ok: true,
      ...(await service.proposeRunbookStub({ ...input, issueKey: input.issueKey ?? issueKeyFrom(event) })),
    };
  } catch (error) {
    return failure(error);
  }
}

/** Shared by the panel resolver; not exposed as an action. */
export async function answerQuestion(payload) {
  try {
    return { ok: true, answer: await service.answerQuestion(payload) };
  } catch (error) {
    return failure(error);
  }
}

export { service, failure, inputOf };
