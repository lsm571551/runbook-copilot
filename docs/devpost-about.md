## Inspiration

Every incident channel has the same 3 a.m. conversation: someone asks "how do we handle this?", an AI assistant answers confidently, and nobody knows whether the steps are their team's agreed procedure or a plausible reconstruction. We write runbooks precisely so the answer is written down once, reviewed, and maintained. An assistant that paraphrases them throws that away.

So we built the opposite: an assistant whose only power is to find, quote and prove. If the sentence is not on the page right now, it is not in the answer.

## What it does

Inside a Jira Service Management incident, a responder asks a question in the **Runbook Copilot** issue panel and gets one of three states:

- **Covered** — numbered steps, each one a sentence quoted from the Confluence runbook, with a receipt: page, heading, section version and the verification result. The runbook's guardrails ("Do not rotate the signing secret again during an incident") come along with the steps, quoted.
- **Partly covered** — the verified part, plus the topics no runbook mentions (listed as terms), plus a button that opens a draft page recording the gap for the owning team.
- **Not covered** — an empty answer. No steps, no guess. If a runbook explicitly excludes the topic, that exclusion is quoted as the reason, naming the team that owns it.

The same retrieval core answers through three surfaces: the incident panel, a Rovo agent with the `runbook-answerer` skill, and read-only `rovo:mcp` tools that any MCP client (Claude, Cursor) can call with the user's own permissions.

## How we built it

A deterministic core, with the model kept at the edge:

1. **Search** — CQL against the `OPS` space as the *user* (`asUser()`), so page permissions are the product's permissions. Stub pages are excluded in the query itself so an unanswered question can never become its own answer.
2. **Section** — the page body (storage XHTML or ADF) is parsed into blocks, then split into addressable sections by heading. Steps come from ordered lists first, then bullets, then instruction-shaped sentences.
3. **Verify** — every sentence is re-checked against the section's current text: NFKC normalisation, quote folding, whitespace collapsing, and an index map so a match returns the page's *own* characters. A near-miss reports the closest current sentence instead of silently passing.
4. **Classify** — the share of the question's terms the section actually talks about decides `covered` / `partly` / `not_covered`. A weak match is refused, and a runbook that excludes part of the question can never be fully covered.
5. **Re-check** — the page is read again before answering. If it changed, each quote is re-verified against the new version; stale steps are dropped and the panel reports the version change.

The panel uses no LLM at all. In the Rovo path the model decides wording only: the skill tells it to call `search-runbooks`, then `get-runbook-section`, then `verify-quote` for every citation, and to drop anything that fails. Korean questions are supported against English runbooks through bilingual keyword lines in each page; quotes stay in the page's original language.

## How it meets the main technology requirement

Runbook Copilot is a **Forge app** (`manifest.yml` declares `app` id, runtime `nodejs24.x`, `permissions` and `modules`) that integrates with **Jira Service Management** (incident issue panel), **Confluence** (runbook search, section read, and draft page creation), and **Rovo** (`rovo:agent`, `rovo:skill`, `rovo:mcp`). It uses UI Kit for the panel, Forge functions and resolvers for the handlers, `asUser()` product APIs for every Atlassian request, and no external egress at all — `permissions.external.fetch.backend` is empty because no model or third-party API is called.

**Category:** Apps for Software Teams — the app gives an on-call engineer the team's context at the moment of triage, and its whole design is about shipping with confidence rather than with fluency.

**Bonus — Best Agents (Rovo / assignable agents):** the app declares a `rovo:agent` (`runbook-copilot`), a `rovo:skill` (`runbook-answerer`, a `SKILL.md` following the Agent Skills format) and four `rovo`-invokable `action` modules. The skill is the product: it encodes "quote or refuse", the three answer formats, the rule that a failed verification drops the citation, and the errors an agent will hit (`section_not_found` returns the page's real headings; `quote_too_long` returns the 240-character limit). Any other agent can reuse these actions as tools.

**Bonus — Best app with Atlassian MCP:** the app declares a `rovo:mcp` module exposing three read tools (`search-runbooks`, `get-runbook-section`, `verify-quote`) at `https://mcp.atlassian.com/forge/<appId>`. The write action is intentionally not exposed: an external agent should not create pages in the team's space. The `SKILL.md` is reusable by third-party agents, and `docs/install-and-config.md` documents the admin step that turns external exposure on (off by default, set per installation).

## Try it out — installation link and setup

**Installation link (Distribution → Sharing):**
https://developer.atlassian.com/console/install/3b7f39cb-8368-4af9-9127-cc3ecf53b15b?signature=AYABeNl4x5SyMc%2FccaNJczeXzG8AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB%2BfyXWNtXXMrdbbd2Yk%2BiKgAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDN0WOeaXdyNWpbUYmgIBEIA7sFXi%2FETMVLk9%2B42J8KGjDpWxAHFJrwnS8qTCk0BOEIfaVl3v3YG%2FMmaAGDhBEd5f00PqlIsItUQ64pYAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFAm4%2BcqAi%2BDlU0GeWTx0%2BeAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMZnUIX5ASlTCVU9ZfAgEQgDvU1HxU91DxfcFBFsHJ8SFdIaiZYGVz8zfHhRn65Q2Uz5qJ65hQMkH6gby2TWRs6U2abtQjUSS1J3GMAAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAXyAqditEO5u0p4%2FpBJDzqwAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAypRwTp7TWU7jMZhJ8CARCAOwQbvU4Q2PR0XZldUNc9v8jWxbf0wyNGdqiRekeB3AOvtfaDaEtXOX8BUirppMwbj%2B7wB2e6jX4B6DDdAgAAAAAMAAAQAAAAAAAAAAAAAAAAANNaoEgWmbTpMdC%2F1BxCBbL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIeDHphlPzyATlxL3mrcsxfN0g1vPQZcZXu3UMP7Xv09uRiwVdGeU7XiYIdywC2pSVygZeFykPJo788oUMhU5thwio%3D

The app is installed on the demo site `one-atlas-npog.atlassian.net` (Jira + Confluence) with the `OPS` space seeded. To test on your own site (about five minutes):

1. **Install** — open the installation link as a **site admin**; review the scopes (`read:page:confluence`, `read:space:confluence`, `search:confluence`, `read:jira-work`, `write:page:confluence` used only by *Request this runbook*) and press Accept. No configuration is required after install: the app reads the `OPS` space by default.
2. **Create the runbook space and pages** — the repo ships ten realistic runbooks and an idempotent seeding script:
   `CONFLUENCE_BASE_URL=https://your-site.atlassian.net CONFLUENCE_EMAIL=you@example.com CONFLUENCE_API_TOKEN=... node scripts/seed-confluence.mjs --space OPS`
   (`--dry-run` prints the storage XHTML for pasting by hand.)
3. **Open the panel** — open any Jira work item (or create an incident), click the **•••** menu → **Runbook Copilot**, and ask `Payment webhook deliveries are failing with HTTP 500. What do we check first?` to see the Covered state. Then ask `How do we restore a deleted S3 bucket from an older backup?` to see Not covered.
4. **Try the Rovo agent (optional)** — open Rovo chat, pick the Runbook Copilot agent, and ask `What does our runbook say about payment webhook 500s?`. It calls `search-runbooks` → `get-runbook-section` → `verify-quote`.
5. **Connect an external MCP client (optional)** — Administration → Apps → Sites → your site → Connected apps → Runbook Copilot, turn on the three read tools, then add `https://mcp.atlassian.com/forge/3b7f39cb-8368-4af9-9127-cc3ecf53b15b` as a remote MCP server.

Full instructions, troubleshooting and the maintainer deploy steps are in the repository's [docs/install-and-config.md](https://github.com/lsm571551/runbook-copilot/blob/main/docs/install-and-config.md).

## Challenges

- **Trust is a UI problem, not a model problem.** We had to design the empty answer as a first-class state, with the exclusion quoted — otherwise "we don't cover that" still reads like a failure.
- **Verification has to be exact.** Curly quotes, non-breaking spaces, and markdown-that-becomes-XHTML all broke naive string comparison, so we built a normaliser that maps back to the original characters and returns the page's verbatim sentence.
- **Making the panel work without AI.** Keeping the LLM out of the panel path meant writing real retrieval, section splitting and classification — and it is why the demo never depends on a model provider being up.
- **Proving it.** We wrote an answer key by hand (26 questions, English and Korean) and an offline evaluation that fails the build when accuracy drops or when a citation was not verified.

## Accomplishments

- 85 offline tests, including the drift case (page edited mid-answer), CQL escaping, ADF/storage/markdown parity, and the manifest itself validated against the Forge schema (plus the new `app.rovo` field checked separately).
- 26 graded questions: 18/18 questions the runbooks answer are answered, 3/3 empty answers are real gaps, and 0 of 83 citations were unverified.
- The four disagreements with the answer key are documented in docs/evaluation.md, not tuned away.

## What we learned

A "citation" is only worth something when it is checked at answer time against the version the reader is looking at. Most RAG interfaces cite a chunk; the chunk is not the sentence, and the version is not the current one.

## What's next

1. Semantic retrieval (Rovo search or embeddings) to replace bag-of-words relevance, which is the cause of the one false positive in our evaluation.
2. Cross-language exclusion matching, so a Korean question can be refused by an English "not covered" section.
3. A dashboard for gaps: every `not_covered` answer becomes a work item for the owning team, with the count per topic.

## AI disclosure

AI tools were used in the development of this project. The app itself uses no external AI service: the panel and the tools are deterministic, and the Rovo agent path uses Atlassian's own Rovo model through the platform. No third-party model endpoint is called, which is why `permissions.external.fetch.backend` is empty.

## Links

- Code (MIT): https://github.com/lsm571551/runbook-copilot
- Privacy policy: https://github.com/lsm571551/runbook-copilot/blob/main/PRIVACY.md
- Evaluation table: https://github.com/lsm571551/runbook-copilot/blob/main/docs/evaluation.md
- Setup steps: https://github.com/lsm571551/runbook-copilot/blob/main/docs/install-and-config.md
