/**
 * Question/coverage tokens.
 *
 * The judge-facing demo is English but the app is used by a Korean team, so
 * tokenisation covers both scripts:
 *
 *  - Latin words are lowercased and lightly stemmed (release/releases,
 *    rotate/rotation, hitting/hit) so a question and a runbook meet.
 *  - Korean/Japanese/Chinese runs are split into character bigrams, which is
 *    how substring search works for agglutinative text without a morphological
 *    analyser. Because endings ("-가", "-해요") create tokens that mean nothing
 *    on their own, a CJK token that appears nowhere in the corpus is treated as
 *    noise rather than as a topic the question is asking about.
 */

import { normalizeText } from './text.js';

const STOPWORDS = new Set(
  `a an and are as at be been before after while during but by can could did do does for from had has have how i if in into is it its
   me my no not of on or our should so some than that the their them then there these this to too us was we were what
   when where which who why will with would you your please tell show find whats about need want again still just also only very
   much more most any each every other another same own few both all over gone`
    .split(/\s+/u)
    .filter(Boolean),
);

const CJK_STOPWORDS = new Set(
  '안 좀 뭐 왜 더 못 잘 그 저 것 수 등 및 때 분 개 위 내 외 전 후 중 듯 듯이'.split(/\s+/u).filter(Boolean),
);

const LATIN_TOKEN = /[a-z0-9][a-z0-9'’.+_]*/gu;
const CJK_RUN = /[\uac00-\ud7af\u4e00-\u9fff\u3040-\u30ff]+/gu;

const LATIN_SUFFIXES = ['ings', 'ing', 'ions', 'ion', 'ments', 'ment', 'als', 'al', 'ies', 'es', 'ed', 's'];

export function stem(word) {  let token = word.replace(/['’.]/gu, '');
  if (token.length <= 3) return token;

  for (const suffix of LATIN_SUFFIXES) {
    if (token.length - suffix.length >= 4 && token.endsWith(suffix)) {
      token = token.slice(0, -suffix.length);
      if (token.endsWith('i')) token = `${token.slice(0, -1)}y`;
      break;
    }
  }
  // hitt -> hit, runn -> run
  if (token.length > 3 && token[token.length - 1] === token[token.length - 2] && /[bdgklmnprt]/u.test(token[token.length - 1])) {
    token = token.slice(0, -1);
  }
  // reverse -> revers, rotate -> rotat, settle -> settl
  if (token.length > 4 && token.endsWith('e')) token = token.slice(0, -1);
  return token;
}

const CJK_TAIL_NOISE =
  /(이|가|은|는|을|를|에|에서|에게|께|도|로|으로|와|과|의|만|부터|까지|보다|처럼|라고|라는|이나|랑|이랑|해|해요|했어|합니다|됩니다|어요|아요|습니다|니다|다|요|지|고|서|면|니까|는데|지만|나|까|죠|네|냐|니|자)$/u;

export function cjkStem(run) {
  let value = run;
  for (let i = 0; i < 2 && value.length > 2; i += 1) {
    const stripped = value.replace(CJK_TAIL_NOISE, '');
    if (stripped.length >= 2 && stripped !== value) value = stripped;
    else break;
  }
  return value;
}

export function isCjkToken(token) {
  return /[\uac00-\ud7af\u4e00-\u9fff\u3040-\u30ff]/u.test(token);
}

/**
 * @param {string} text
 * @returns {Set<string>} query tokens (no stopwords, no single characters)
 */
export function tokenize(text) {
  const norm = normalizeText(text);
  const tokens = new Set();

  for (const match of norm.matchAll(LATIN_TOKEN)) {
    const token = stem(match[0]);
    if (token.length < 2) continue;
    if (STOPWORDS.has(token)) continue;
    tokens.add(token);
  }

  for (const run of norm.match(CJK_RUN) ?? []) {
    const trimmed = cjkStem(run);
    const chars = [...trimmed];
    if (chars.length === 1) {
      if (!CJK_STOPWORDS.has(chars[0])) tokens.add(chars[0]);
      continue;
    }
    for (let i = 0; i < chars.length - 1; i += 1) tokens.add(chars[i] + chars[i + 1]);
  }

  return tokens;
}

/**
 * Maps each internal stem back to the word the person actually typed, so an
 * answer can say "Not in the runbooks: bucket, backup" instead of "bucket, backup"
 * built out of stems like "restor".
 */
export function surfaceMap(text) {
  const norm = normalizeText(text);
  const map = new Map();
  for (const match of norm.matchAll(LATIN_TOKEN)) {
    const stemmed = stem(match[0]);
    if (!map.has(stemmed)) map.set(stemmed, match[0]);
  }
  for (const run of norm.match(CJK_RUN) ?? []) {
    const trimmed = cjkStem(run);
    const chars = [...trimmed];
    for (let i = 0; i < chars.length - 1; i += 1) {
      const bigram = chars[i] + chars[i + 1];
      if (!map.has(bigram)) map.set(bigram, bigram);
    }
  }
  return map;
}

const PREFIX_MIN = 4;

function tokenMatches(questionToken, textToken) {
  if (questionToken === textToken) return true;
  const shorter = questionToken.length <= textToken.length ? questionToken : textToken;
  const longer = shorter === questionToken ? textToken : questionToken;
  if (shorter.length < PREFIX_MIN) return false;
  return longer.startsWith(shorter);
}

/**
 * How much of the question the text actually talks about.
 *
 * @param {Set<string>|string} questionTokens
 * @param {string} text
 * @param {{domainTokens?: Set<string>}} [options] when supplied, CJK question
 *   tokens the corpus has never seen (particles, endings) are left out of the
 *   denominator instead of counting as missing topics.
 */
export function coverage(questionTokens, text, options = {}) {
  const tokens = questionTokens instanceof Set ? [...questionTokens] : [...tokenize(questionTokens)];
  const textTokens = tokenize(text);
  const domainTokens = options.domainTokens ?? null;
  const denominator = [];

  for (const token of tokens) {
    if (domainTokens && isCjkToken(token) && !domainTokens.has(token)) continue;
    denominator.push(token);
  }

  const effective = denominator.length > 0 ? denominator : tokens;
  if (effective.length === 0) return { ratio: 0, matched: [], missing: [] };

  const matched = [];
  const missing = [];
  for (const token of effective) {
    let hit = false;
    for (const candidate of textTokens) {
      if (tokenMatches(token, candidate)) {
        hit = true;
        break;
      }
    }
    if (hit) matched.push(token);
    else missing.push(token);
  }
  return { ratio: matched.length / effective.length, matched, missing };
}

/** Every token the runbook corpus knows about (used to filter CJK noise). */
export function corpusTokensOf(texts) {
  const all = new Set();
  for (const text of texts) {
    for (const token of tokenize(text)) all.add(token);
  }
  return all;
}
