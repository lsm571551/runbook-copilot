# Devpost submission text — Runbook Copilot

Everything below is written for the Codegeist 2026 submission form. Copy each
section into the matching field.

---

## Project name

Runbook Copilot — answers with receipts

## Elevator pitch (one line)

On-call answers quoted from your own Confluence runbooks, verified against the
page's current version — and a plain "we don't cover that" when they aren't.

## Inspiration

Every incident channel has the same 3am conversation: someone asks "how do we
handle this?", an AI assistant answers confidently, and nobody knows whether the
steps are their team's agreed procedure or a plausible reconstruction. We build
runbooks precisely so that the answer is written down once, reviewed, and
maintained. An assistant that paraphrases them throws that away.

So we built the opposite: an assistant whose only power is to find, quote and
prove. If the sentence is not on the page right now, it is not in the answer.

## What it does

Inside a Jira Service Management incident, a responder asks a question and gets
one of three states:

- **Covered** — numbered steps, each one a sentence quoted from the runbook, with
  a receipt: page, heading, section version and the verification result. The
  runbook's guardrails ("never start a second settlement run") come along with
  the steps, quoted.
- **Partly covered** — the verified part, plus the topics no runbook mentions,
  plus a button that opens a draft page recording the gap for the owning team.
- **Not covered** — an empty answer. If a runbook explicitly excludes the topic
  ("reversals and refund batches are not covered by this runbook"), that
  sentence is quoted as the reason, naming the team that owns it.

The same core answers through three surfaces: the incident panel, a Rovo agent
with the `runbook-answerer` skill, and read-only `rovo:mcp` tools that any MCP
client (Claude, Cursor) can call with the user's own permissions.

## How we built it

A deterministic core, with the model kept at the edge:

1. **Search** — CQL against the `OPS` space as the *user* (`asUser()`), so page
   permissions are the product's permissions. Stub pages are excluded in the
   query itself so an unanswered question can never become its own answer.
2. **Section** — the page body (storage XHTML or ADF) is parsed into an
   intermediate block form, then split into addressable sections by heading.
   Steps come from ordered lists first, then bullets, then instruction-shaped
   sentences.
3. **Verify** — every sentence is re-checked against the section's current text:
   NFKC normalisation, quote folding, whitespace collapsing, and an index map so
   a match returns the page's *own* characters. A near-miss reports the closest
   current sentence instead of silently passing.
4. **Classify** — the share of the question's terms the section actually talks
   about decides `covered` / `partly` / `not_covered`. A weak match is refused.
   A runbook that excludes part of the question can never be fully covered.
5. **Re-check** — the page is read again before answering. If it changed, each
   quote is re-verified against the new version; stale steps are dropped and the
   panel reports the version change.

The panel uses no LLM at all. In the Rovo path the model decides wording only:
the skill tells it to call `search-runbooks`, then `get-runbook-section`, then
`verify-quote` for every citation, and to drop anything that fails.

Korean questions are supported against English runbooks through bilingual
keyword lines in each page; quotes stay in the page's original language.

## Challenges

- **Trust is a UI problem, not a model problem.** We had to design the empty
  answer as a first-class state, with the exclusion quoted — otherwise "we don't
  cover that" still reads like a failure.
- **Verification has to be exact.** Curly quotes, non-breaking spaces, and
  markdown-that-becomes-XHTML all broke naive string comparison, so we built a
  normaliser that maps back to the original characters and returns the page's
  verbatim sentence.
- **Making the panel work without AI.** Keeping the LLM out of the panel path
  meant writing real retrieval, section splitting and classification — and it is
  why the demo never depends on a model provider being up.
- **Proving it.** We wrote an answer key by hand (26 questions, English and
  Korean) and an offline evaluation that fails the build when accuracy drops or
  when a citation was not verified.

## Accomplishments

- 84 offline tests, including the drift case (page edited mid-answer), CQL
  escaping, ADF/storage/markdown parity, and the manifest itself validated
  against the schema the Forge CLI ships.
- 26 graded questions: 18/18 questions the runbooks answer are answered, 3/3
  empty answers are real gaps, and 0 of 83 citations were unverified.
- The four disagreements with the answer key are documented, not tuned away.

## What we learned

A "citation" is only worth something when it is checked at answer time against
the version the reader is looking at. Most RAG interfaces cite a chunk; the chunk
is not the sentence, and the version is not the current one.

## What's next

1. Semantic retrieval (Rovo search or embeddings) to replace bag-of-words
   relevance, which is the cause of the one false positive in our evaluation.
2. Cross-language exclusion matching, so a Korean question can be refused by an
   English "not covered" section.
3. A dashboard for gaps: every `not_covered` answer becomes a work item for the
   owning team, with the count per topic.

---

## How the project meets the main technology requirement

Runbook Copilot is a Forge app (`manifest.yml` declares `app` id, runtime
`nodejs24.x`, `permissions` and `modules`) that integrates with **Jira Service
Management** (incident issue panel), **Confluence** (runbook search, section
read, and draft page creation), and **Rovo** (`rovo:agent`, `rovo:skill`,
`rovo:mcp`). It uses UI Kit for the panel, Forge functions for the action
handlers, `asUser()` product APIs for every Atlassian request, and no external
egress at all — `permissions.external.fetch.backend` is empty because no model or
third-party API is called.

## Category

**Apps for Software Teams** — the app gives an on-call engineer the team's context
at the moment of triage, and its whole design is about shipping with confidence
rather than with fluency.

## Bonus write-up: Best Agents (Rovo / assignable agents)

The app declares a `rovo:agent` (`runbook-copilot`), a `rovo:skill`
(`runbook-answerer`, a `SKILL.md` following the Agent Skills format) and four
`rovo`-invokable `action` modules. The skill is the product: it encodes "quote or
refuse", the three answer formats, the rule that a failed verification drops the
citation, and the errors an agent will hit (`section_not_found` returns the
page's real headings; `quote_too_long` returns the 240-character limit). Any
other agent can reuse these actions as tools.

## Bonus write-up: Best app with Atlassian MCP

The app declares a `rovo:mcp` module exposing three read tools
(`search-runbooks`, `get-runbook-section`, `verify-quote`) at
`https://mcp.atlassian.com/forge/<appId>`. The write action is intentionally not
exposed: an external agent should not create pages in the team's space. The
`SKILL.md` is written to be reusable by third-party agents, and
`docs/install-and-config.md` documents the admin step that turns external
exposure on (it is off by default and is set per installation).

## Built with

Atlassian Forge, UI Kit (`@forge/react`), Forge functions and resolvers
(`@forge/api`, `@forge/resolver`, `@forge/bridge`), Rovo agent/skill/MCP modules,
Confluence REST v2 + CQL, Jira REST v3, Node.js 24, `node:test`.

## AI disclosure

AI tools were used in the development of this project, and the app itself uses
no external AI service: the panel and the tools are deterministic, and the Rovo
agent path uses Atlassian's own Rovo model through the platform. No third-party
model endpoint is called, which is why `permissions.external.fetch.backend` is
empty.
