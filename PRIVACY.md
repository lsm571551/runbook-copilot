# Privacy Policy — Runbook Copilot

_Last updated: 2026-12-21_

Runbook Copilot is a Forge app for Jira Service Management and Confluence. This
policy explains what the app does with data when it is installed on an
Atlassian site.

## What the app reads

When a user asks a question in the Runbook Copilot incident panel (or through
the Rovo agent / MCP tools the app exposes), the app:

- searches the Confluence space chosen for runbooks (default: `OPS`) and reads
  the pages and sections that match the question, using the calling user's own
  permissions (`asUser()`);
- reads the Jira issue from which the question was asked, so the answer can be
  attached to that incident.

## What the app stores

The app has no external database and no external servers. It does not copy
runbook content or issue content outside Atlassian:

- Runbook content stays in the customer's Confluence. The app reads it on each
  request and re-checks the page version before answering.
- When a user explicitly presses **Request this runbook**, the app creates a
  draft page in the same Confluence space recording the unanswered question.
  The user can edit or delete that page like any other Confluence page.
- Forge's platform storage keeps only what Forge itself stores for the app.

## What the app sends outside Atlassian

Nothing. The app's manifest declares no external `fetch` permissions
(`permissions.external.fetch.backend: []`). The incident panel and tools use a
deterministic retrieval core with no third-party AI service or model provider.
No data is sold, shared, or used for advertising or model training.

## Your controls

- Site admins can uninstall the app at any time, which removes its access to
  the site.
- Confluence page permissions apply to everything the app reads, because every
  read is made as the calling user.
- The write scope (`write:page:confluence`) is used only by the
  "Request this runbook" action that creates a draft page.

## Contact

Questions about this policy: open an issue at
https://github.com/lsm571551/runbook-copilot/issues or contact
lsm571551@gmail.com.
