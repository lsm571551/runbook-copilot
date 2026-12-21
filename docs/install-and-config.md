# Install and configuration (judge instructions)

This is the checklist a judge needs to get Runbook Copilot working end to end.
It takes about five minutes on a fresh Atlassian Cloud site.

## 1. Install from the sharing link

1. Open the installation link from the Devpost submission ("Install" / "Try it").
2. Sign in as a **site admin** of the site you want to test on.
3. Review the scopes — Confluence page read (`read:page:confluence`), space read
   (`read:space:confluence`), Confluence search, Jira work read, and Confluence
   page write (`write:page:confluence`, used only when you press *Request this
   runbook*) — and press **Accept**.

No configuration is required after install: the app reads the `OPS` space by
default. If your space has a different key, that is a per-request option (the
panel and the tools accept `spaceKey`).

## 2. Create the runbook space and pages

The app answers from Confluence, so it needs runbooks to read. The repository
ships ten realistic ones plus a seeding script.

**Option A — run the script (recommended)**

```bash
# from the repository root
CONFLUENCE_BASE_URL=https://your-site.atlassian.net \
CONFLUENCE_EMAIL=your-email@example.com \
CONFLUENCE_API_TOKEN=your-api-token \
node scripts/seed-confluence.mjs --space OPS
```

Create an API token at <https://id.atlassian.com/manage-profile/security/api-tokens>.
The account must be able to create pages in the space. The script is idempotent:
it looks each page up by title and updates it (bumping the version) or creates it.

**Option B — paste the pages by hand**

`node scripts/seed-confluence.mjs --dry-run` prints the storage XHTML for every
page. Create a space with key `OPS`, then paste each page's XHTML into the
Confluence editor's *Insert → Markup* dialog. Keep the `Keywords` section: it is
what lets a Korean question find an English runbook.

Check that each page renders with headings (`Summary`, `When to use`,
`Triage (first 5 minutes)`, …). The sections are the unit the app cites; a page
without headings cannot be quoted.

## 3. Open the panel

1. Create an incident in a Jira Service Management project (or any Jira work item).
2. Open the work item, click the **•••** menu → **Runbook Copilot** (or the panel
   button in the issue's apps row).
3. Ask one of the sample questions, for example
   `Payment webhook deliveries are failing with HTTP 500. What do we check first?`

You should see three numbered steps, each with a `Receipt:` line naming the page,
the heading and the version, plus the runbook's guardrails.

Ask `How do we restore a deleted S3 bucket from an older backup?` to see the
other side of the product: **Not covered**, no invented steps, and a
*Request this runbook* button.

## 4. Try the Rovo agent

1. Open the Rovo chat panel (top navigation → **Chat**).
2. Pick **Runbook Copilot** from the agent list (the app must be installed in the
   site where you are chatting).
3. Ask `What does our runbook say about payment webhook 500s?`

The agent should call `search-runbooks`, then `get-runbook-section`, then
`verify-quote`, and answer with the page, heading and version. If a sentence
fails verification the agent drops it — the skill file
`skills/runbook-answerer/SKILL.md` is what instructs it to do so.

## 5. Connect an external agent over MCP (optional)

External MCP exposure is **off by default** and is enabled per app installation:

1. Go to **Administration → Apps → Sites → your site → Connected apps**.
2. Find **Runbook Copilot** (the app that declares the `rovo:mcp` module).
3. Open its details and turn on the tools you want exposed:
   `search-runbooks`, `get-runbook-section`, `verify-quote`.

The server endpoint is:

```
https://mcp.atlassian.com/forge/<the UUID part of app.id in manifest.yml>
```

Add that URL as a remote MCP server in your client (Claude, Cursor, or any MCP
client). The client opens an OAuth consent screen: choose the site, review the
scopes, approve. Tools execute with the invoking user's own Confluence
permissions — a connected agent can never see a runbook page the user cannot.

The write action (`propose-runbook-stub`) is deliberately **not** exposed over
MCP: an external agent should not be able to create pages in the team's space.

## For the maintainer: mint the app id and deploy

The repository ships with a placeholder `app.id`. Forge binds an app id to the
account that creates it, so the id must come from your own Atlassian account:

```bash
npm install
npm run build:uikit            # UI Kit panel -> static/frontend

forge login
# An app must belong to a Developer Space. Create one once, then register this
# repository's manifest against it (the placeholder id is replaced in place).
forge developer-spaces create "Codegeist 2026"
forge register runbook-copilot --developer-space-id <the id it prints> --accept-terms

forge lint                     # now that the app is registered, lint runs for real
forge deploy -e production
forge install --site <your-site>.atlassian.net --product Jira --confirm-scopes
forge install --site <your-site>.atlassian.net --product Confluence --confirm-scopes
```

Notes from the live deploy (2026-12-15):

- `bundle: manual@2026` is why `npm run build:uikit` comes first. If the panel
  source changes and the build is stale, the deployed panel is the old one.
- A scope change makes `forge deploy` ask for approval of a major version
  upgrade: `forge deploy --approve MAJOR_VERSION_RULE`, then
  `forge install --upgrade` for Jira and Confluence so the site gets the new
  scopes.
- The demo site from `forge site provision` is active for about 90 days and is
  enough to install the app on both Jira and Confluence.

Then `forge site provision` (or any existing site) gives you the demo site, and
`Distribution → Sharing` in the developer console produces the installation link
that goes into the Devpost submission.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Panel says "The runbooks could not be searched" | the OPS space does not exist, or the user cannot read it | create the space / check page permissions; the error names the failing call |
| `not_covered` for everything | pages have no headings, or the space is not `OPS` | check the pages render with `##`-style headings; pass `spaceKey` |
| MCP tools missing in the client | external exposure is off for this installation | step 5 above |
| Agent answers without a citation | it did not load the skill | start a new conversation and name the agent explicitly |
| `app.rovo` deploy error | Forge CLI older than 16.x | upgrade the CLI, then `forge deploy` |
