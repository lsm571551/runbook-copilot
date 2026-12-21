# Runbook Copilot — answers with receipts

A Forge app for Jira Service Management that answers on-call questions from the
team's own Confluence runbooks, and **refuses to answer when the runbooks do not
cover the question**.

Every sentence it shows is quoted from a page that was read in this request and
re-checked against that page's current version. The citation carries the page,
the heading, the section version and the check that was run. When the page
changed between the read and the answer, the stale steps are dropped and the
panel says so.

> Built for **Codegeist 2026** (category: Apps for Software Teams; bonus
> entries: Best Agents, Best app with Atlassian MCP).

---

## Why this exists

Retrieval-augmented assistants answer incident questions fluently and cite
nothing. At 3am that is worse than silence: a plausible step that is not your
team's agreed procedure sends an on-call engineer down the wrong path, and the
postmortem cannot tell whether the procedure was wrong or the assistant was.

This app takes the opposite position:

| | Typical "ask the docs" assistant | Runbook Copilot |
|---|---|---|
| Where the answer comes from | model + retrieved chunks | the page's own sentences |
| Citation | optional, unchecked | mandatory, verified against the current page version |
| When the docs do not cover it | a fluent guess | `not_covered` + the closest page and what is missing |
| When the docs changed while answering | silent | steps dropped, version change reported |
| Same answer outside Jira | no | Rovo agent (skill) and MCP tools for third-party agents |

## What it does

Three states, one panel, inside the incident:

1. **Covered** — numbered steps, each one quoted from the page, with a receipt
   (`page › heading, v7`) and the guardrails the runbook puts around the action.
2. **Partly covered** — the verified part, plus the topics no runbook mentions
   ("Not in the runbooks: merchant, notify"), plus a button that creates a draft
   page recording the gap.
3. **Not covered** — an empty answer. If a runbook explicitly excludes the
   topic, that exclusion is quoted as the reason.

The same retrieval core is exposed three ways:

```
Confluence OPS runbooks
        │  CQL search (as the user, so page permissions apply)
        ▼
  deterministic core (no LLM): search → section → verify → classify
        │
        ├─▶ JSM incident panel (UI Kit)          src/frontend/index.jsx
        ├─▶ Rovo agent + skill                    skills/runbook-answerer
        └─▶ Rovo MCP tools (Claude, Cursor, …)    rovo:mcp module
```

The LLM only decides *how to say it* in the Rovo agent path; it never decides
*what is true*. The panel does not use an LLM at all, so it works — and demos —
when every model provider is down.

## Modules used

| Module | Key | What it adds |
|---|---|---|
| `jira:issuePanel` | `runbook-panel` | the incident panel (UI Kit, three states) |
| `function` ×5 | `src/index.js`, `src/resolvers/index.js` | action handlers + panel resolver |
| `action` ×4 | `search-runbooks`, `get-runbook-section`, `verify-quote`, `propose-runbook-stub` | the agent-facing tools |
| `rovo:skill` | `runbook-answerer` | the "quote or refuse" procedure, `skills/runbook-answerer/SKILL.md` |
| `rovo:agent` | `runbook-copilot` | Rovo chat / automation agent using the skill |
| `rovo:mcp` | `runbook-mcp` | read-only tools at `https://mcp.atlassian.com/forge/<appId>` |
| `app.rovo` | — | discovery metadata required from 2027-01-05 |

Permissions are the minimum: `read:page:confluence`,
`read:space:confluence`, `search:confluence`, `read:jira-work`, and
`write:page:confluence` used only by the stub action. The granular Confluence
scopes are required: `/wiki/api/v2` endpoints (page body, space lookup) do not
authorise with the legacy `read:confluence-content.*` scopes. No external
`fetch` egress at all — there is no model call and no third-party endpoint.

## Repository layout

```
manifest.yml                  Forge manifest (validated offline, see below)
src/core/                     pure logic: blocks, sections, verify, search, answer
src/service.js                orchestration (adapter injected)
src/adapters/forge.js         the only file that calls Atlassian
src/adapters/fixture.js       in-memory Confluence for tests and the evaluation
src/index.js                  action handlers (return JSON, never throw)
src/result.js                 Forge payload/error helpers (no Forge imports, testable)
src/resolvers/index.js        UI Kit resolver
src/frontend/index.jsx        the incident panel
skills/runbook-answerer/      SKILL.md — the agent's procedure
resource/agent/prompts/       Rovo agent prompt (loaded as a resource)
fixtures/runbooks/            10 runbooks + index.json (demo seed data)
fixtures/questions.json       26 graded questions (English + Korean)
scripts/seed-confluence.mjs   creates/updates the OPS pages
tools/evaluate.mjs            offline evaluation, prints a table
tools/validate-manifest.mjs   schema + Forge rule validation without login
tools/sample-answers.mjs      prints three real answers for review
forge/                        manual UI Kit webpack config (npm run build:uikit)
docs/                         submission text, install steps, evaluation, demo script
tests/                        85 tests (node:test)
```

## Run it locally

```bash
npm install
npm test                      # 85 tests, no network, no Atlassian account
npm run eval                  # graded questions table + accuracy
npm run seed:check            # builds the 10 pages and checks the round trip
npm run validate:manifest     # schema + Forge rules
```

`npm test` needs Node 20+; the Forge CLI needs Node 22.23.4+ / 24.22.1+.

## Deploy it to a demo site

```bash
npm install && npm run build:uikit         # UI Kit panel -> static/frontend (manual@2026)
npx @forge/cli login                       # your Atlassian account
npx @forge/cli register runbook-copilot \  # writes a real app.id into manifest.yml
  --developer-space-id <your developer space> --accept-terms
npx @forge/cli deploy -e production
npx @forge/cli install --site <your-site>.atlassian.net --product Jira --confirm-scopes
npx @forge/cli install --site <your-site>.atlassian.net --product Confluence --confirm-scopes
```

The panel resource is pre-built (`bundler: manual@2026` in `manifest.yml`), so
`npm run build:uikit` must run after any change in `src/frontend/` and before
`forge deploy`; lint and deploy then ship `static/frontend/` as it is. The build
is a plain webpack config (`forge/native-ui.webpack.config.mjs`) with no source
maps and no minification, so it also works on a small build machine where
Forge's own UI Kit bundling step runs out of memory.

Then seed the pages (see [docs/install-and-config.md](docs/install-and-config.md)):

```bash
CONFLUENCE_BASE_URL=https://<site>.atlassian.net \
CONFLUENCE_EMAIL=you@example.com \
CONFLUENCE_API_TOKEN=... \
node scripts/seed-confluence.mjs --space OPS
```

For judges, sharing is `Distribution → Sharing` in the developer console; the
resulting link installs the app into their site as a site admin.

## Measured, not asserted

`npm run eval` runs 26 questions against the same 10 runbooks the demo seeds:

- **status accuracy 84.6%** (22/26) against a hand-labelled answer key
- **every question that the runbooks answer is answered** (18/18 `covered`)
- **no unverified citation is ever shown** (83 citations, 0 unverified)
- **empty answers are real gaps** — 3 of 3 `not_covered` answers are gaps a
  reader of the runbooks would also call a gap
- the weakest bucket is `partially_covered` (2/5), because a bag-of-words
  relevance score cannot see that "notify the merchant" is a different topic
  from "replay the queue"

The full table, the four disagreements and what they are is in
[docs/evaluation.md](docs/evaluation.md).

## Known limitations (stated, not hidden)

1. **Lexical retrieval.** A question whose words appear in an unrelated runbook
   can surface the wrong page ("fail over the primary region" → a runbook that
   happens to mention "database"). The panel always names the page and section
   it used, so the reader can see the mismatch immediately.
2. **Cross-language exclusions.** A Korean question against English runbooks is
   matched through the page's bilingual keyword line. A quote that *excludes* a
   topic is only recognised in the page's own language.
3. **Preview modules.** `rovo:skill` and `rovo:mcp` are Preview features; the
   panel path does not depend on them.
4. **`app.rovo` schema lag.** The published `@forge/manifest` JSON schema (13.10.0)
   does not yet include `app.rovo`, which Atlassian requires from 2027-01-05.
   `tools/validate-manifest.mjs` checks that field itself and says so.

## Licence

MIT. The demo runbooks are derived from the Cortensor runbook set written for
this project's sister submission.
