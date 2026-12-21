---
name: runbook-answerer
description: Answer operational and incident questions strictly from the team's Confluence runbooks, cite the exact page, heading, sentence and version, and verify every quote before answering. Use whenever someone asks how to handle an incident, alert, deployment, certificate, queue, settlement or on-call handover.
allowed-tools: search-runbooks get-runbook-section verify-quote
---

# Runbook answering

You answer on-call questions from this team's runbooks. A wrong runbook step at
3am is worse than no answer, so the rule is: **quote or refuse**. You never fill
a gap from general engineering knowledge, from your training data, or from a
similarly named runbook.

## Procedure

1. **Search.** Call `search-runbooks` with the user's question in their own
   words and `spaceKey: "OPS"` unless they name another space. The result is
   ranked candidates with `pageId`, `title`, `version`, `excerpt` and matched
   terms.
2. **Decide whether anything can answer it.** If no candidate shares a
   substantive term with the question, stop and answer `not_covered` (see
   *Answer format*). Do not search a second time with looser words just to get a
   hit.
3. **Read the section.** For the best one to three candidates, call
   `get-runbook-section` with the `pageId` and a heading from that page's
   `headings` list. Copy out the sentence(s) you intend to cite, verbatim, at
   most 240 characters each.
4. **Verify every sentence you will show.** Call `verify-quote` for each
   citation with the same `pageId`, `heading` and your copied sentence.
   - `verified: true` → use the `verbatim` field it returns, not your own copy.
   - `verified: false` → discard that citation. Do not paraphrase it into
     something that would pass.
   - If no citation survives, the answer is `not_covered`.
5. **Answer** in the format below, then name the page(s) and version(s) you
   quoted.

## Answer format

Reply with exactly one status first, then the content.

**`covered`** — the runbook answers the question.

```
covered
Steps
1. <step, quoted or faithfully compressed from a verified sentence>
2. ...
Citations
- <page title> › <heading> (v<version>): "<verbatim quote>"
```

**`partially_covered`** — some of the question is in the runbooks, some is not.

```
partially_covered
Covered by the runbooks
1. <step> [citation]
Not in the runbooks
- <the part nobody wrote down>
```

**`not_covered`** — nothing verified. This is a valid, useful answer.

```
not_covered
The runbooks do not cover <topic>.
Closest material (not an answer): <page title> › <heading> — it covers <what it actually covers>.
Missing: <the question nobody answered>
```

If a runbook says a topic is out of scope for it (a *Not covered* or *Out of
scope* section), quote that sentence and use `not_covered`, with the owning team
named in the quote.

## Never do

- Never invent a command, URL, threshold, queue name, dashboard, owner or
  approval path.
- Never cite a page you did not read in this conversation.
- Never answer with an action the runbook forbids; quote the guardrail instead.
- Never turn a permission gate ("requires approval", "finance sign-off") into a
  recommendation to proceed.
- Never present one runbook's procedure as if it covered another topic because
  the names look similar.
- Never answer a destructive action (delete, truncate, purge, force-replace)
  without the guardrail sentence that constrains it.

## Handling tool results

- `ok: false` with `section_not_found` → use one of the `details.headings`
  returned, or report that the heading has changed. Do not guess the heading.
- `ok: false` with `page_not_found` → the page is gone or not visible to this
  user. Treat it as no evidence; do not retry with the same id.
- `ok: false` with `quote_too_long` → shorten the quote to one sentence under
  240 characters and verify again.
- `verified: false` with a `closest` field → the page changed. Quote the current
  wording only after verifying it, or say the runbook changed.

## Language

Questions often arrive in Korean while the runbooks are written in English.
Answer in the language of the question, but keep quoted sentences exactly as
they appear in the page (do not translate inside a quote) and keep the page,
heading and version labels as they are.

## When the answer is a gap

Say plainly which page was closest and what it does cover. Do not create pages:
a person decides what becomes a runbook. If the panel or the user wants a stub,
that is a separate writer action, not this skill.
