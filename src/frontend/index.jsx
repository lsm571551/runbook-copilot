/**
 * The incident panel (UI Kit).
 *
 * Three answer states, one screen: covered (steps + receipts), partly covered
 * (verified steps + what is missing + a request button) and not covered (the
 * gap itself, with the runbook that says so when there is one). The panel never
 * renders a sentence that did not come back verified from the page.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const EXAMPLES = [
  'Payment webhook 500s, what do we check first?',
  'How do we rotate a TLS certificate without dropping connections?',
  'Can I re-run the settlement batch?',
];

function statusAppearance(answer) {
  if (!answer) return 'neutral';
  if (answer.status === 'covered') return 'success';
  if (answer.status === 'partially_covered') return 'warning';
  return 'neutral';
}

function AnswerHeader({ answer }) {
  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={statusAppearance(answer)}>{answer.statusLabel}</Lozenge>
        {answer.primary ? (
          <Text size="small">
            {answer.primary.pageTitle} · {answer.primary.heading} · v{answer.primary.version}
          </Text>
        ) : null}
      </Inline>
      <Text weight="medium">{answer.headline}</Text>
      <Text size="small">{answer.subline}</Text>
    </Stack>
  );
}

function Steps({ steps, citations }) {
  const byId = useMemo(() => new Map(citations.map((citation) => [citation.id, citation])), [citations]);
  if (steps.length === 0) return null;
  return (
    <Stack space="space.100">
      {steps.map((step) => {
        const citation = byId.get(step.citationId);
        return (
          <Stack key={`${step.n}-${step.citationId}`} space="space.050">
            <Text>
              {step.n}. {step.text}
            </Text>
            {citation ? (
              <Text size="small">
                Receipt: {citation.pageTitle} › {citation.heading} (v{citation.pageVersion})
              </Text>
            ) : null}
          </Stack>
        );
      })}
    </Stack>
  );
}

function Guardrails({ guardrails, citations }) {
  const byId = useMemo(() => new Map(citations.map((citation) => [citation.id, citation])), [citations]);
  if (guardrails.length === 0) return null;
  return (
    <SectionMessage appearance="warning" title="Guardrails in this runbook">
      <Stack space="space.050">
        {guardrails.map((guardrail) => {
          const citation = byId.get(guardrail.citationId);
          return (
            <Text key={guardrail.citationId}>
              {guardrail.text}
              {citation ? ` (${citation.heading}, v${citation.pageVersion})` : ''}
            </Text>
          );
        })}
      </Stack>
    </SectionMessage>
  );
}

function ScopeNote({ scopeStatements }) {
  if (!scopeStatements || scopeStatements.length === 0) return null;
  return (
    <SectionMessage appearance="information" title="A runbook says this is out of scope for it">
      <Stack space="space.050">
        {scopeStatements.map((statement) => (
          <Text key={statement.citationId ?? statement.text}>
            {statement.text}
            {statement.pageTitle ? ` (${statement.pageTitle} › ${statement.heading})` : ''}
          </Text>
        ))}
      </Stack>
    </SectionMessage>
  );
}

function MissingTopics({ answer }) {
  if (!answer.missingTopics || answer.missingTopics.length === 0) return null;
  return <Text size="small">Not in the runbooks: {answer.missingTopics.join(', ')}</Text>;
}

function Recheck({ answer }) {
  const recheck = answer.recheck;
  if (!recheck || recheck.status === 'skipped') return null;
  if (recheck.status === 'unchanged') {
    return (
      <Text size="small">
        Re-read page v{recheck.pageVersion} before answering: {recheck.quotesRechecked} quotes still match.
      </Text>
    );
  }
  if (recheck.status === 'changed') {
    return (
      <SectionMessage appearance="warning" title="The runbook changed while answering">
        <Text>
          {recheck.kept} step(s) still verify in v{recheck.toVersion}; {recheck.dropped} were dropped because the
          wording moved from v{recheck.fromVersion}.
        </Text>
      </SectionMessage>
    );
  }
  if (recheck.status === 'section_removed') {
    return (
      <SectionMessage appearance="warning" title="The cited section is no longer there">
        <Text>
          The section that was read as v{recheck.fromVersion} is gone in v{recheck.toVersion}, so no citation is shown.
        </Text>
      </SectionMessage>
    );
  }
  return null;
}

function StubRequest({ answer, issueKey }) {
  const [state, setState] = useState({ status: 'idle' });

  const request = useCallback(async () => {
    setState({ status: 'saving' });
    const result = await invoke('proposeStub', {
      title: answer.question.slice(0, 120),
      context: answer.question,
      issueKey,
      spaceKey: answer.spaceKey,
    });
    if (result?.ok) setState({ status: 'saved', page: result });
    else setState({ status: 'error', message: result?.error?.message ?? 'The draft page could not be created.' });
  }, [answer.question, answer.spaceKey, issueKey]);

  if (state.status === 'saved') {
    return (
      <SectionMessage appearance="success" title="Draft runbook page created">
        <Text>
          {state.page.pageTitle} — visible at {state.page.url}. It is a placeholder: the owning team writes the
          procedure, the panel only records the gap.
        </Text>
      </SectionMessage>
    );
  }

  return (
    <Stack space="space.100">
      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={request} isDisabled={state.status === 'saving'}>
          Request this runbook
        </Button>
        <Text size="small">Creates a draft page in the OPS space with the question and no invented procedure.</Text>
      </Inline>
      {state.status === 'error' ? <Text size="small">{state.message}</Text> : null}
    </Stack>
  );
}

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    if (!issueKey) return () => {};
    invoke('issueContext')
      .then((result) => {
        if (cancelled || !result?.issue?.summary) return;
        setQuestion((current) => current || result.issue.summary);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [issueKey]);

  const ask = useCallback(
    async (asked) => {
      const text = (asked ?? question).trim();
      if (!text) return;
      setBusy(true);
      setError(null);
      try {
        const result = await invoke('runbookAnswer', { question: text, issueKey });
        if (result?.ok && result.answer) setAnswer(result.answer);
        else {
          setAnswer(null);
          setError(result?.error?.message ?? 'The answer could not be produced.');
        }
      } catch (invokeError) {
        setAnswer(null);
        setError(invokeError?.message ?? 'The answer could not be produced.');
      } finally {
        setBusy(false);
      }
    },
    [issueKey, question],
  );

  return (
    <Box padding="space.200">
      <Stack space="space.200">
        <Stack space="space.050">
          <Text weight="semibold">Runbook Copilot</Text>
          <Text size="small">
            Answers come from the OPS runbooks with the page, heading and version quoted. If the runbooks do not cover
            it, this panel says so instead of guessing.
          </Text>
        </Stack>

        <Stack space="space.050">
          <Text weight="medium">What is happening?</Text>
          <Textfield
            placeholder={EXAMPLES[0]}
            value={question}
            onChange={(event) => setQuestion(event?.target?.value ?? (typeof event === 'string' ? event : ''))}
          />
        </Stack>

        <Inline space="space.100" alignBlock="center">
          <Button appearance="primary" onClick={() => ask()} isDisabled={busy || question.trim().length === 0}>
            Ask the runbooks
          </Button>
          {busy ? <Spinner size="small" /> : null}
          {!answer && !busy
            ? EXAMPLES.slice(1).map((example) => (
                <Button key={example} appearance="subtle" onClick={() => ask(example)}>
                  {example}
                </Button>
              ))
            : null}
        </Inline>

        {error ? (
          <SectionMessage appearance="error" title="The runbooks could not be searched">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}

        {answer ? (
          <Stack space="space.200">
            <AnswerHeader answer={answer} />
            <Steps steps={answer.steps} citations={answer.citations} />
            <MissingTopics answer={answer} />
            <Guardrails guardrails={answer.guardrails} citations={answer.citations} />
            <ScopeNote scopeStatements={answer.scopeStatements} />
            <Recheck answer={answer} />
            {answer.status !== 'covered' ? <StubRequest answer={answer} issueKey={issueKey} /> : null}
            <Text size="small">
              {answer.statusExplanation} Sources examined: {(answer.examined ?? []).length}. Every quote is checked
              against the page before it is shown.
            </Text>
          </Stack>
        ) : null}
      </Stack>
    </Box>
  );
};

export default App;

// UI Kit needs the entry to render itself; the module in manifest.yml points here
// with `render: native`.
ForgeReconciler.render(<App />);
