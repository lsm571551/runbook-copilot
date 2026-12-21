/**
 * Turning verified material into an answer.
 *
 * The answer is assembled from the runbook, not written by a model: every step
 * shown in the panel is a sentence that exists in the page (usually a list
 * item), and every citation carries the version it was verified against. What
 * is left over - the topics the page never mentions, or explicitly excludes -
 * decides whether the answer is `covered`, `partially_covered` or
 * `not_covered`, and why (`statusReason`).
 */

import { blockTypes } from './blocks.js';
import { splitSentences } from './text.js';
import { coverage, surfaceMap, tokenize } from './terms.js';
export const MAX_STEPS = 6;
export const MAX_CITATIONS = 8;

/** Below this share of the question's terms the answer is treated as a guess. */
export const MIN_ANSWER_COVERAGE = 0.34;
/** At or above this share the runbook is considered to answer the question. */
export const FULL_ANSWER_COVERAGE = 0.6;
/** The cited section alone must match at least this much of the question. */
export const MIN_SECTION_ANSWER_COVERAGE = 0.25;

const ACTION_LEAD =
  /^(check|verify|inspect|read|look|confirm|compare|run|cancel|open|replay|re-run|rerun|rotate|restart|drain|scale|roll|revert|disable|enable|set|add|remove|apply|update|redeploy|deploy|purge|clear|escalate|notify|page|collect|gather|test|validate|monitor|watch|wait|kill|stop|start|switch|increase|decrease|raise|reduce|list|count|grep|curl|kubectl|psql|aws|openssl|ssh|find|identify|note|record|review|walk|drop|hold|contact|reach|leave|keep|move|change|swap|cut|copy|take|make|put|get|go|follow|use|ensure|double-check|if)\b/iu;

const GUARDRAIL = /\b(never|do not|don't|must not|must never|avoid|only if|requires? approval|without approval|not allowed|forbidden|not permitted)\b/iu;

/**
 * Which exclusions actually apply to this question.
 *
 * A word the answering section also uses is not evidence that the question
 * falls outside the runbook - only words specific to the exclusion sentence
 * are. Statements with no specific match are not shown at all, so a runbook's
 * unrelated "not covered" note never decorates an answer.
 *
 * @returns {{ratio: number, matched: string[], missing: string[], statements: object[]}}
 */
export function scopeCoverageOf({ question, scopeStatements = [], coverageText = '', domainTokens = null }) {
  if (scopeStatements.length === 0) return { ratio: 0, matched: [], missing: [], statements: [] };
  const questionTokens = tokenize(question);
  const inAnswer = tokenize(coverageText);
  let best = { ratio: 0, matched: [], missing: [], statements: [] };

  for (const statement of scopeStatements) {
    const text = statement.quote ?? statement.text ?? '';
    const result = coverage(questionTokens, text, { domainTokens });
    const specific = result.matched.filter(
      (token) =>
        ![...inAnswer].some((candidate) => {
          if (candidate === token) return true;
          if (candidate.length >= 4 && token.startsWith(candidate)) return true;
          if (token.length >= 4 && candidate.startsWith(token)) return true;
          return false;
        }),
    );
    const denominator = result.matched.length + result.missing.length;
    const ratio = denominator === 0 ? 0 : specific.length / denominator;
    if (specific.length > 0) best.statements.push(statement);
    if (ratio > best.ratio) best = { ...best, ratio, matched: specific, missing: result.missing };
  }

  return best;
}

const OUT_OF_SCOPE_HEADING = /^(not covered|out of scope|unsupported|not supported|limitations?|exclusions?)$/iu;

function uniqueByText(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = item.verbatim ?? item.text;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** A section that exists to say "this runbook does not do that". */
export function isOutOfScopeSection(section) {
  if (!section.heading) return false;
  return OUT_OF_SCOPE_HEADING.test(section.heading.trim());
}

/**
 * The sentence in an out-of-scope section that states the boundary. This is the
 * proof that an empty answer is correct, so it is quoted like any other.
 */
export function extractScopeStatement(section) {
  const sentences = splitSentences(section.text ?? '').filter((sentence) => [...sentence].length <= 300);
  const explicit = sentences.find((sentence) =>
    /(not covered|not supported|out of scope|handled by|owned by|escalate to|not permitted)/iu.test(sentence),
  );
  return explicit ?? sentences[0] ?? null;
}

/**
 * Steps are taken from the page, in priority order: ordered list items, then
 * bullet items, then sentences that read like instructions.
 */
export function extractStepCandidates(section) {
  const blocks = section.blocks ?? [];
  const ordered = blocks.filter((block) => block.type === blockTypes.LIST_ITEM && block.ordered);
  const bullets = blocks.filter((block) => block.type === blockTypes.LIST_ITEM && !block.ordered);

  const fromLists = (items) => items.map((block) => block.text).filter((text) => text.length > 1);
  if (ordered.length > 0) return fromLists(ordered).slice(0, MAX_STEPS);
  if (bullets.length > 0) return fromLists(bullets).slice(0, MAX_STEPS);

  const prose = splitSentences(section.text ?? '').filter((sentence) => {
    const length = [...sentence].length;
    if (length < 12 || length > 260) return false;
    return ACTION_LEAD.test(sentence);
  });
  if (prose.length > 0) return prose.slice(0, MAX_STEPS);

  return splitSentences(section.text ?? '')
    .filter((sentence) => [...sentence].length >= 12)
    .slice(0, 2);
}

export function extractGuardrails(section, limit = 2) {  const blocks = section.blocks ?? [];
  const fromLists = blocks.filter((block) => block.type === blockTypes.LIST_ITEM).map((block) => block.text);
  const prose = splitSentences(
    blocks
      .filter((block) => block.type !== blockTypes.LIST_ITEM)
      .map((block) => block.text)
      .join('\n\n'),
  );
  return [...fromLists, ...prose]
    .filter((candidate) => GUARDRAIL.test(candidate) && [...candidate].length <= 300)
    .slice(0, limit);
}

/**
 * @param {{
 *   question: string,
 *   section: object,
 *   verify: (quote: string) => object,
 *   outOfScope?: object[],
 *   coverageText?: string,
 *   domainTokens?: Set<string>|null,
 * }} args
 *   `verify` is expected to close over the section under test.
 */
export function buildSectionAnswer({ question, section, verify, outOfScope = [], coverageText, domainTokens = null }) {
  const questionTokens = tokenize(question);
  const sectionCoverage = coverage(questionTokens, section.text ?? '', { domainTokens });
  const textCoverage = coverage(questionTokens, coverageText ?? section.text ?? '', { domainTokens });
  const keywordCoverage = section.pageKeywords ? coverage(questionTokens, section.pageKeywords, { domainTokens }) : null;
  const bestCoverage =
    keywordCoverage && keywordCoverage.ratio > textCoverage.ratio ? keywordCoverage : textCoverage;

  const scopeCoverage = scopeCoverageOf({
    question,
    scopeStatements: outOfScope,
    coverageText: coverageText ?? section.text ?? '',
    domainTokens,
  });

  const steps = [];
  const dropped = [];
  for (const candidate of extractStepCandidates(section)) {
    const result = verify(candidate);
    if (result.verified) {
      steps.push(result.verbatim);
    } else {
      dropped.push({ text: candidate, reason: result.reason, similarity: result.similarity ?? null });
    }
  }

  const guardrails = [];
  for (const candidate of extractGuardrails(section)) {
    const result = verify(candidate);
    if (result.verified) guardrails.push(result.verbatim);
  }

  const citations = [];
  const addCitation = (kind, quote, target) => {
    const id = `c${citations.length + 1}`;
    citations.push({
      id,
      kind,
      pageId: target.pageId,
      pageTitle: target.pageTitle,
      heading: target.heading,
      headingPath: target.headingPath,
      quote,
      pageVersion: target.version,
      verified: true,
    });
    return id;
  };

  const stepViews = steps.map((quote, index) => ({
    n: index + 1,
    text: quote,
    citationId: addCitation('step', quote, section),
  }));

  const guardrailViews = guardrails.map((quote) => ({
    text: quote,
    citationId: addCitation('guardrail', quote, section),
  }));

  const scopeViews = [];
  for (const scope of outOfScope) {
    if (!scope.quote) continue;
    scopeViews.push({
      text: scope.quote,
      pageId: scope.pageId,
      pageTitle: scope.pageTitle,
      heading: scope.heading,
      citationId: addCitation('scope', scope.quote, scope),
    });
  }

  return {
    section,
    steps: stepViews,
    guardrails: guardrailViews,
    scopeStatements: scopeViews,
    dropped,
    citations,
    termCoverage: Number(bestCoverage.ratio.toFixed(4)),
    sectionAnswerCoverage: Number(Math.max(sectionCoverage.ratio, keywordCoverage?.ratio ?? 0).toFixed(4)),
    scopeCoverage: Number(scopeCoverage.ratio.toFixed(4)),
    applicableScopeStatements: scopeCoverage.statements,
    matchedTerms: bestCoverage.matched,
    missingTerms: bestCoverage.missing,
  };
}

/**
 * @returns {{status: 'covered'|'partially_covered'|'not_covered', reason: string}}
 */
export function classifyAnswer({ steps, citationCount, termCoverage, sectionCoverage = 1, scopeCoverage = 0 }) {
  if (citationCount === 0 || steps === 0) {
    return { status: 'not_covered', reason: scopeCoverage > 0 ? 'explicitly_out_of_scope' : 'no_match' };
  }
  // The section itself - not just the page title - has to be about the question.
  if (sectionCoverage < MIN_SECTION_ANSWER_COVERAGE) {
    return { status: 'not_covered', reason: 'weak_match' };
  }
  if (scopeCoverage > 0 && scopeCoverage >= termCoverage) {
    return { status: 'not_covered', reason: 'explicitly_out_of_scope' };
  }
  if (termCoverage < MIN_ANSWER_COVERAGE) {
    return { status: 'not_covered', reason: 'weak_match' };
  }
  if (termCoverage >= FULL_ANSWER_COVERAGE || (steps >= 2 && termCoverage >= 0.5)) {
    // A runbook that names part of the question as out of scope never answers it
    // completely, however well the rest matches.
    return scopeCoverage > 0
      ? { status: 'partially_covered', reason: 'partial_coverage' }
      : { status: 'covered', reason: 'verified_citations' };
  }
  return { status: 'partially_covered', reason: 'partial_coverage' };
}

export const STATUS_COPY = {
  covered: {
    lozenge: 'success',
    label: 'Covered',
    headline: 'The runbooks cover this',
    subline: 'Every step below is quoted from the page and was re-checked against its current version.',
  },
  partially_covered: {
    lozenge: 'warning',
    label: 'Partly covered',
    headline: 'Only part of this is in the runbooks',
    subline: 'The quoted parts are verified. The rest is missing from the runbooks and is not filled in from general knowledge.',
  },
  not_covered: {
    lozenge: 'neutral',
    label: 'Not covered',
    headline: 'The runbooks do not cover this yet',
    subline: 'No verified sentence answers this question, so the answer is left empty instead of guessed.',
  },
};

export const REASON_COPY = {
  explicitly_out_of_scope: 'A runbook states that this topic is out of scope for it.',
  weak_match: 'The closest runbook only brushes the question, so it is not treated as an answer.',
  no_match: 'No runbook section matched the question.',
  partial_coverage: 'Part of the question is covered by verified sentences; the rest is not.',
  verified_citations: 'Every step is quoted from the page.',
};

export function buildAnswerView({
  question,
  status,
  reason = 'verified_citations',
  primary,
  steps = [],
  guardrails = [],
  scopeStatements = [],
  citations = [],
  dropped = [],
  missingTerms = [],
  examined = [],
  recheck = null,
}) {
  const copy = STATUS_COPY[status] ?? STATUS_COPY.not_covered;
  // Show the question's own words rather than the internal stems.
  const surfaces = surfaceMap(question);
  return {
    status,
    statusReason: reason,
    statusExplanation: REASON_COPY[reason] ?? '',
    question,
    headline: copy.headline,
    subline: copy.subline,
    lozenge: copy.lozenge,
    statusLabel: copy.label,
    primary: primary
      ? {
          pageId: primary.pageId,
          pageTitle: primary.pageTitle,
          heading: primary.heading,
          headingPath: primary.headingPath,
          version: primary.version,
          spaceKey: primary.spaceKey ?? null,
        }
      : null,
    steps,
    guardrails,
    scopeStatements,
    citations,
    droppedQuotes: dropped,
    missingTopics: [...new Set(missingTerms.map((term) => surfaces.get(term) ?? term))],
    examined,
    recheck,
    emptyAnswerIsTheAnswer: status === 'not_covered',
    generatedAt: new Date().toISOString(),
  };
}

export { uniqueByText };
