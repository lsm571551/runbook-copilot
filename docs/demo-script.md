# Five-minute demo script

Record at 1080p, English narration, English captions. Every claim on screen is
reproducible with the seeded OPS space.

| Time | Screen | Say |
|---|---|---|
| 0:00–0:30 | An incident "Checkout webhook failures (OPS-142)" in Jira Service Management | "It's 3am. Checkout webhooks are failing with 500s. There are ten runbooks in the OPS space and the on-call engineer has never seen this one." |
| 0:30–0:50 | Ask a generic AI in another tab "how do I fix payment webhook 500s" | "A general assistant will answer this fluently in about four seconds. It just can't tell you whether those steps are your team's procedure." |
| 0:50–2:00 | Open the panel → ask "Payment webhook deliveries are failing with HTTP 500. What do we check first?" → **Covered** | "Same question, inside the incident. Three steps, each one a sentence from the runbook — and a receipt: page, heading, version. It re-read the page before answering, so the citation names the version it was checked against." |
| 2:00–2:30 | Scroll to guardrails | "The runbook's guardrails come with it. 'Do not rotate the signing secret again during an incident' — quoted, because the answer is worth nothing without the constraint around it." |
| 2:30–3:10 | Ask "How do we reverse a settlement and re-run the payout file?" → **Partly covered** | "Notice what changed: the re-run is covered and quoted, and the quote from the runbook's own *Not covered* section says reversals belong to finance. The missing words are listed — nothing is invented to fill the gap." |
| 3:10–3:40 | Ask "How do we restore a deleted S3 bucket from an older backup?" → **Not covered** → press *Request this runbook* | "This is the important state. No steps, no guess. One sentence: we don't cover it. The button records the gap as a draft page for the owning team — a placeholder, not a generated procedure." |
| 3:40–4:20 | Rovo chat → Runbook Copilot agent → same webhook question; show the tool calls | "The same core, through the Rovo agent. It called search, then the section, then verify-quote for each citation. If verification had failed, the skill tells it to drop the citation — not to rephrase it." |
| 4:20–4:45 | MCP client (Claude) calling `verify-quote` | "And because the tools are exposed over the Atlassian MCP server, another agent can use the same receipts — with the user's own Confluence permissions." |
| 4:45–5:00 | `manifest.yml`, `SKILL.md`, evaluation table | "Forge manifest, one skill, four actions, 85 tests, 26 graded questions. 18 of 18 answerable questions answered, three of three empty answers are real gaps, zero unverified citations." |

## Recording notes

- Seed before recording: `node scripts/seed-confluence.mjs --space OPS`.
- Have `npm run eval` output open in a terminal tab for the last shot.
- Blur the site URL in the browser chrome, not the page content.
- Show the MCP admin toggle once (Apps → Sites → Connected apps) so a judge can
  find it later; it is off by default.
