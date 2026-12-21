/**
 * The service layer: one place where retrieval, verification and answer
 * composition are wired together, independent of Forge.
 *
 * Every side effect goes through an adapter ({@link ./adapters/fixture.js} for
 * offline tests and the evaluation run, {@link ./adapters/forge.js} inside the
 * app), so the same code that answers a judge's question in Jira is the code
 * the test suite exercises.
 */

import { bodyToBlocks } from './core/blocks.js';
import { buildCql, cleanExcerpt, rankCandidates } from './core/search.js';
import {
  MAX_CITATIONS,
  buildAnswerView,
  buildSectionAnswer,
  classifyAnswer,
  extractGuardrails,
  extractScopeStatement,
  isOutOfScopeSection,
  scopeCoverageOf,
} from './core/answer.js';
import { buildSections, findSection, isQuotableSection, listHeadings } from './core/sections.js';
import { corpusTokensOf, coverage, tokenize } from './core/terms.js';
import { normalizeText } from './core/text.js';
import { MAX_QUOTE_LENGTH, verifyQuote } from './core/verify.js';

export const DEFAULT_SPACE = 'OPS';
export const STUB_LABEL = 'runbook-stub';
export const STUB_TITLE_PREFIX = '[Runbook stub]';
export const STUB_MARKER_LINE = 'Status: RUNBOOKSTUB - the runbooks do not cover this yet.';

const MIN_SECTION_COVERAGE = 0.2;
const MAX_PAGES_READ = 3;

/** Headings that usually hold the procedure a responder came for. */
const PROCEDURE_HEADING =
  /(triage|first 5 minutes|steps?|fix|fixes|mitigation|resolution|runbook|playbook|procedure|rollback|checklist|rotation|handoff|recovery)/iu;

/** The section that carries a page's bilingual search keywords. */
const KEYWORDS_HEADING = /^keywords?$/iu;

export class AppError extends Error {
  constructor(code, message, { status = 400, details = null } = {}) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

function sectionsOfPage(page) {
  const blocks = page.blocks ?? bodyToBlocks(page.body);
  const sections = buildSections(blocks, {
    pageId: page.pageId ?? page.id,
    pageTitle: page.title,
    version: page.version ?? null,
  });

  // Runbooks carry a bilingual keyword line so a Korean question can reach an
  // English runbook. It is page metadata, not a quotable procedure.
  const keywordsSection = sections.find((section) => section.heading && KEYWORDS_HEADING.test(section.heading.trim()));
  const pageKeywords = keywordsSection?.text ?? '';

  return sections.map((section) => ({
    ...section,
    pageKeywords,
    spaceKey: page.spaceKey ?? null,
  }));
}

function bestSectionForQuestion(sections, questionTokens) {
  const keywordText = sections[0]?.pageKeywords ?? '';
  const keywordCoverage = keywordText ? coverage(questionTokens, keywordText).ratio : 0;
  let best = null;
  for (const section of sections) {
    if (!isQuotableSection(section)) continue;
    if (isOutOfScopeSection(section)) continue;
    const textCoverage = coverage(questionTokens, section.text);
    const headingCoverage = coverage(questionTokens, `${section.heading} ${section.headingPath}`);
    const procedureBonus = PROCEDURE_HEADING.test(section.heading) ? 0.1 : 0;
    const score = Number((textCoverage.ratio + headingCoverage.ratio * 0.5 + procedureBonus).toFixed(4));
    if (!best || score > best.score) {
      best = {
        section,
        score,
        coverage: Number(Math.max(textCoverage.ratio, keywordCoverage).toFixed(4)),
        sectionCoverage: Number(textCoverage.ratio.toFixed(4)),
      };
    }
  }
  return best;
}

function collectScopeStatements(sections) {
  const statements = [];
  for (const section of sections) {
    if (!isOutOfScopeSection(section)) continue;
    const quote = extractScopeStatement(section);
    if (!quote || !section.text.includes(quote)) continue;
    statements.push({
      pageId: section.pageId,
      pageTitle: section.pageTitle,
      heading: section.heading,
      headingPath: section.headingPath,
      version: section.version,
      quote,
    });
  }
  return statements;
}

/**
 * Keeps one citation per distinct quote and hands back the id remapping so a
 * step never points at a citation that was merged away.
 */
function mergeCitations(citations, scopeStatements) {
  const kept = [];
  const byQuote = new Map();
  const idMap = new Map();

  const add = (citation) => {
    const key = normalizeText(citation.quote);
    if (!key) return;
    const existing = byQuote.get(key);
    if (existing) {
      if (citation.id) idMap.set(citation.id, existing.id);
      return;
    }
    const copy = { ...citation, id: `c${kept.length + 1}` };
    kept.push(copy);
    byQuote.set(key, copy);
    if (citation.id) idMap.set(citation.id, copy.id);
  };

  for (const citation of citations) add(citation);
  scopeStatements.forEach((statement, index) => {
    add({
      id: `scope-${index + 1}`,
      kind: 'scope',
      pageId: statement.pageId,
      pageTitle: statement.pageTitle,
      heading: statement.heading,
      headingPath: statement.headingPath,
      quote: statement.quote,
      pageVersion: statement.version,
      verified: true,
    });
  });

  const list = kept.slice(0, MAX_CITATIONS);
  const valid = new Set(list.map((citation) => citation.id));
  const remap = (item) => {
    const mapped = idMap.get(item.citationId) ?? item.citationId;
    return valid.has(mapped) ? { ...item, citationId: mapped } : null;
  };
  const steps = (items) => items.map(remap).filter(Boolean);

  return { citations: list, steps };
}

export function createService(adapter, options = {}) {
  const defaultSpace = options.spaceKey ?? DEFAULT_SPACE;
  const now = options.now ?? (() => new Date().toISOString());

  function spaceKeyOf(value) {
    const key = String(value ?? '').trim() || defaultSpace;
    if (!/^[A-Za-z0-9_~]+$/u.test(key)) {
      throw new AppError('invalid_space_key', 'The space key may only contain letters, numbers, underscores and tildes.');
    }
    return key;
  }

  async function searchRunbooks({ query, spaceKey, limit = 10 } = {}) {
    const question = String(query ?? '').trim();
    if (!question) throw new AppError('missing_query', 'Ask a question first.');
    const space = spaceKeyOf(spaceKey);
    const cql = buildCql({ query: question, spaceKey: space });

    const results = await adapter.searchPages({ cql, limit: Math.min(Math.max(limit, 1), 25), spaceKey: space });
    const ranked = rankCandidates(
      results.map((item) => ({
        pageId: String(item.pageId ?? item.id),
        title: item.title ?? '',
        spaceKey: item.spaceKey ?? space,
        version: item.version ?? null,
        excerpt: cleanExcerpt(item.excerpt ?? ''),
        url: item.url ?? null,
      })),
      question,
      { limit: 5 },
    );

    return {
      query: question,
      spaceKey: space,
      cql,
      resultCount: ranked.length,
      candidates: ranked,
      next: 'Call get-runbook-section with a pageId and one of its headings, then verify the sentence you intend to quote.',
    };
  }

  async function getRunbookSection({ pageId, heading } = {}) {
    if (!pageId) throw new AppError('missing_page_id', 'A page id is required.');
    const page = await adapter.getPage({ pageId: String(pageId) });
    if (!page) throw new AppError('page_not_found', `No page with id ${pageId} is visible to you.`, { status: 404 });
    const sections = sectionsOfPage(page);
    const { section, match, candidates } = findSection(sections, heading);

    if (!section) {
      const headings = listHeadings(sections);
      throw new AppError(
        'section_not_found',
        candidates.length > 0
          ? `"${heading}" matches more than one section. Use the full heading path.`
          : `No section is headed "${heading}" in "${page.title}".`,
        { status: 404, details: { headings, candidates } },
      );
    }

    return {
      pageId: section.pageId,
      pageTitle: page.title,
      spaceKey: page.spaceKey ?? null,
      pageVersion: section.version,
      heading: section.heading,
      headingPath: section.headingPath,
      match,
      text: section.text,
      headings: listHeadings(sections),
      url: page.url ?? null,
    };
  }

  async function verifyQuoteAction({ pageId, heading, quote } = {}) {
    if (!pageId) throw new AppError('missing_page_id', 'A page id is required.');
    if (!quote) throw new AppError('missing_quote', 'A quote is required.');
    const length = [...String(quote)].length;
    if (length > MAX_QUOTE_LENGTH) {
      throw new AppError('quote_too_long', `Citations are limited to ${MAX_QUOTE_LENGTH} characters.`, {
        details: { length },
      });
    }
    const page = await adapter.getPage({ pageId: String(pageId) });
    if (!page) throw new AppError('page_not_found', `No page with id ${pageId} is visible to you.`, { status: 404 });
    const sections = sectionsOfPage(page);
    const { section, match, candidates } = findSection(sections, heading);
    if (!section) {
      throw new AppError('section_not_found', `No section is headed "${heading}" in "${page.title}".`, {
        status: 404,
        details: { candidates },
      });
    }

    const result = verifyQuote(section.text, quote);
    return {
      ...result,
      pageId: section.pageId,
      pageTitle: page.title,
      pageVersion: section.version,
      heading: section.heading,
      headingPath: section.headingPath,
      match,
      checkedAt: now(),
      guidance: result.verified
        ? 'Cite the verbatim text above, naming this page and heading.'
        : 'Do not cite this quote. If nothing else verifies, answer not_covered.',
    };
  }

  async function proposeRunbookStub({ title, context, spaceKey, issueKey } = {}) {
    const question = String(context ?? '').trim();
    if (!question) throw new AppError('missing_context', 'Describe the question the runbooks do not answer.');
    const cleanTitle = String(title ?? '').trim();
    const finalTitle = (cleanTitle.startsWith(STUB_TITLE_PREFIX) ? cleanTitle : `${STUB_TITLE_PREFIX} ${cleanTitle}`).slice(0, 240);
    const space = spaceKeyOf(spaceKey);

    const body = [
      `<p>${STUB_MARKER_LINE}</p>`,
      '<p><strong>Question asked</strong></p>',
      `<p>${escapeForStorage(question)}</p>`,
      ...(issueKey ? ['<p><strong>Raised from</strong></p>', `<p>${escapeForStorage(issueKey)}</p>`] : []),
      '<p><strong>What this page is</strong></p>',
      '<p>A placeholder created by Runbook Copilot because no runbook section answered the question. The procedure is deliberately empty: it is written and verified by the owning team, not generated.</p>',
      '<p><strong>Owner</strong></p>',
      '<p>Unassigned. The on-call lead assigns an owner at the next handover.</p>',
    ].join('\n');

    const page = await adapter.createPage({
      spaceKey: space,
      title: finalTitle,
      bodyStorage: body,
      labels: [STUB_LABEL],
    });

    return {
      created: true,
      status: 'draft_for_owner',
      pageId: page.pageId,
      pageTitle: page.title,
      url: page.url ?? null,
      spaceKey: space,
      labels: page.labels ?? [STUB_LABEL],
      note: 'The stub contains no procedure. It records the gap so the owning team can fill it in.',
    };
  }

  /**
   * The panel's answer: search, read the best section, verify every quote, then
   * re-read the page to catch a runbook that changed in between.
   */
  async function answerQuestion({ question, spaceKey, issueKey } = {}) {
    const asked = String(question ?? '').trim();
    if (!asked) throw new AppError('missing_question', 'Ask a question first.');
    const space = spaceKeyOf(spaceKey);
    const questionTokens = tokenize(asked);
    const cql = buildCql({ query: asked, spaceKey: space });
    const results = await adapter.searchPages({ cql, limit: 10, spaceKey: space });
    const ranked = rankCandidates(
      results.map((item) => ({
        pageId: String(item.pageId ?? item.id),
        title: item.title ?? '',
        spaceKey: item.spaceKey ?? space,
        version: item.version ?? null,
        excerpt: cleanExcerpt(item.excerpt ?? ''),
      })),
      asked,
      { limit: 5 },
    );

    const examined = [];
    const pageTexts = [];
    let best = null;

    for (const candidate of ranked.slice(0, MAX_PAGES_READ)) {
      let page;
      try {
        page = await adapter.getPage({ pageId: candidate.pageId });
      } catch (error) {
        examined.push({ pageId: candidate.pageId, title: candidate.title, error: error.code ?? 'read_failed' });
        continue;
      }
      if (!page) {
        examined.push({ pageId: candidate.pageId, title: candidate.title, error: 'page_not_found' });
        continue;
      }

      const sections = sectionsOfPage(page);
      pageTexts.push(`${page.title}\n${sections.map((section) => section.text).join('\n')}`);
      const chosen = bestSectionForQuestion(sections, questionTokens);
      const record = {
        pageId: candidate.pageId,
        title: page.title,
        spaceKey: page.spaceKey ?? space,
        version: page.version ?? candidate.version ?? null,
        score: candidate.score,
        sectionCoverage: chosen?.coverage ?? 0,
        sectionHeading: chosen?.section.heading ?? null,
        used: Boolean(chosen && chosen.coverage >= MIN_SECTION_COVERAGE),
      };
      examined.push(record);
      if (record.used && (!best || chosen.score > best.score)) {
        best = { page, section: chosen.section, score: chosen.score };
      }
    }

    if (!best) {
      return {
        ...buildAnswerView({
          question: asked,
          status: 'not_covered',
          reason: 'no_match',
          primary: null,
          steps: [],
          citations: [],
          scopeStatements: [],
          missingTerms: [...questionTokens],
          examined,
          recheck: { status: 'skipped' },
        }),
        cql,
        spaceKey: space,
        issueKey: issueKey ?? null,
      };
    }

    const domainTokens = corpusTokensOf(pageTexts);
    const sectionAnswer = buildSectionAnswer({
      question: asked,
      section: best.section,
      verify: (quote) => verifyQuote(best.section.text, quote),
      outOfScope: [],
      coverageText: `${best.page.title}\n${best.section.text}`,
      domainTokens,
    });

    const recheck = await recheckPage({
      question: asked,
      page: best.page,
      section: best.section,
      sectionAnswer,
      domainTokens,
    });
    // An exclusion only counts when it comes from the runbook being cited, read
    // at its current version.
    const sourcePage = recheck.page ?? best.page;
    const rawScopeStatements = collectScopeStatements(sectionsOfPage(sourcePage));
    const scopeEval = scopeCoverageOf({
      question: asked,
      scopeStatements: rawScopeStatements,
      coverageText: `${sourcePage.title}\n${best.section.text}`,
      domainTokens,
    });
    const scopeStatements = scopeEval.statements;
    // Guardrails are quoted from the same version the steps were checked against.
    const pageGuardrails = collectPageGuardrails(sourcePage);

    const merged = mergeCitations(
      [...(recheck.citations ?? sectionAnswer.citations), ...pageGuardrails.citations].filter(
        (citation) =>
          citation.kind !== 'scope' ||
          scopeStatements.some((statement) => normalizeText(statement.quote) === normalizeText(citation.quote)),
      ),
      scopeStatements,
    );
    const steps = merged.steps(recheck.steps ?? sectionAnswer.steps);
    const guardrails = merged.steps([
      ...(recheck.guardrails ?? sectionAnswer.guardrails),
      ...pageGuardrails.guardrails,
    ]);

    const { status, reason } = classifyAnswer({
      steps: steps.length,
      citationCount: merged.citations.length,
      termCoverage: sectionAnswer.termCoverage,
      sectionCoverage: sectionAnswer.sectionAnswerCoverage,
      scopeCoverage: scopeEval.ratio,
    });

    return {
      ...buildAnswerView({
        question: asked,
        status,
        reason,
        primary: { ...best.section, spaceKey: best.page.spaceKey ?? space },
        steps,
        guardrails,
        scopeStatements: scopeStatements.map((statement) => {
          const citation = merged.citations.find((entry) => normalizeText(entry.quote) === normalizeText(statement.quote));
          return { ...statement, citationId: citation?.id ?? null, text: statement.quote };
        }),
        citations: merged.citations,
        dropped: [...sectionAnswer.dropped, ...(recheck.dropped ?? [])],
        missingTerms: sectionAnswer.missingTerms,
        examined,
        recheck: recheck.report,
      }),
      cql,
      spaceKey: space,
      issueKey: issueKey ?? null,
      termCoverage: sectionAnswer.termCoverage,
      scopeCoverage: scopeEval.ratio,
    };
  }

  /** Guardrails live in their own section on most runbooks; quote them too. */
  function collectPageGuardrails(page) {
    const citations = [];
    const guardrails = [];
    const sections = sectionsOfPage(page);
    const section = sections.find((candidate) => candidate.heading && /^guardrails?$/iu.test(candidate.heading.trim()));
    if (!section) return { citations, guardrails };

    for (const quote of extractGuardrails(section, 2)) {
      const result = verifyQuote(section.text, quote);
      if (!result.verified) continue;
      const id = `g${citations.length + 1}`;
      citations.push({
        id,
        kind: 'guardrail',
        pageId: section.pageId,
        pageTitle: section.pageTitle,
        heading: section.heading,
        headingPath: section.headingPath,
        quote: result.verbatim,
        pageVersion: section.version,
        verified: true,
      });
      guardrails.push({ text: result.verbatim, citationId: id });
    }
    return { citations, guardrails };
  }

  async function recheckPage({ question, page, section, sectionAnswer, domainTokens = null }) {
    let fresh;
    try {
      fresh = await adapter.getPage({ pageId: page.pageId });
    } catch {
      return { report: { status: 'unavailable', checkedAt: now() } };
    }
    if (!fresh) return { report: { status: 'unavailable', checkedAt: now() } };

    const freshVersion = fresh.version ?? null;
    if (String(freshVersion) === String(page.version)) {
      return {
        page: fresh,
        report: {
          status: 'unchanged',
          pageVersion: freshVersion,
          checkedAt: now(),
          quotesRechecked: sectionAnswer.steps.length,
        },
      };
    }

    const freshSections = sectionsOfPage(fresh);
    const located = findSection(freshSections, section.headingPath);
    const freshSection = located.section ?? findSection(freshSections, section.heading).section;
    if (!freshSection) {
      return {
        page: fresh,
        report: {
          status: 'section_removed',
          fromVersion: page.version,
          toVersion: freshVersion,
          checkedAt: now(),
        },
        steps: [],
        citations: [],
        guardrails: [],
        dropped: sectionAnswer.steps.map((step) => ({ text: step.text, reason: 'section_removed' })),
      };
    }

    const rebuilt = buildSectionAnswer({
      question,
      section: { ...freshSection, pageId: fresh.pageId ?? page.pageId, pageTitle: fresh.title ?? page.title },
      verify: (quote) => verifyQuote(freshSection.text, quote),
      outOfScope: [],
      coverageText: `${fresh.title ?? page.title}\n${freshSection.text}`,
      domainTokens,
    });

    const kept = new Set(rebuilt.steps.map((step) => step.text));
    const dropped = sectionAnswer.steps
      .filter((step) => !kept.has(step.text))
      .map((step) => ({ text: step.text, reason: 'page_changed' }));

    return {
      page: fresh,
      report: {
        status: 'changed',
        fromVersion: page.version,
        toVersion: freshVersion,
        checkedAt: now(),
        kept: rebuilt.steps.length,
        dropped: dropped.length,
      },
      steps: rebuilt.steps,
      citations: rebuilt.citations,
      guardrails: rebuilt.guardrails,
      dropped,
    };
  }

  return {
    searchRunbooks,
    getRunbookSection,
    verifyQuote: verifyQuoteAction,
    proposeRunbookStub,
    answerQuestion,
    spaceKey: defaultSpace,
    adapter,
    _internal: { bestSectionForQuestion, collectScopeStatements, sectionsOfPage },
  };
}

function escapeForStorage(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export { verifyQuote };
