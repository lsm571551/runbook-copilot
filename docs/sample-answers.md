# Three real answers

Output of `node tools/sample-answers.mjs` against the ten seeded runbooks: this
is what the panel and the agent receive, and nothing in it is written by a model.
Every sentence below exists in the page named after it.


### Payment webhook deliveries are failing with HTTP 500. What do we check first?

status: covered (verified_citations)
source: Payments: webhook 500s (RB-01) › Triage (first 5 minutes) (v1)
steps:
  1. Check `payments_webhook_http_5xx_ratio` over the last 15 minutes first, then count the failures with `grep -c "HTTP 500" /var/log/payments-webhook.log` to confirm the 500s are ours and not the provider retrying a healthy endpoint.
  2. Read the dead-letter queue depth with `queue.dlq_depth`; above 100 means the consumer is stuck rather than merely slow.
  3. Compare the signing secret id (not the value) in the consumer environment with the one shown in the provider portal; a rotated secret makes every delivery fail signature verification, which surfaces as HTTP 500.
guardrails:
  - The partner signing key is stored in Vault at `secret/payments/webhook`; on-call reads the path, never the value, and never pastes it into a ticket or a chat.
  - Do not rotate the signing secret again during an incident; every event already queued was signed with the old one.
re-check: unchanged (v1)
citations: 5, all verified: true

### How do we reverse a settlement and re-run the payout file?

status: partially_covered (partial_coverage)
source: Payments: daily settlement batch (RB-09) › Fixes (v1)
steps:
  1. Re-run the missing date with `python -m settlement.run --date 2026-12-12` only while `payout_file_sent=false`, then verify the payout file row count against the merchant count.
  2. If the job is still running, wait for it to finish instead of starting a second one.
  3. Record the re-run command and the file checksum in the finance channel.
guardrails:
  - Settlement runs are single-flight: never start a second run while the first is still active.
out of scope:
  - Reversals and refund batches are not covered by this runbook; refunds, chargebacks and reversals are handled by the finance team in the provider portal. (Payments: daily settlement batch (RB-09) › Not covered)
not in the runbooks: reverse
re-check: unchanged (v1)
citations: 5, all verified: true

### How do we restore a deleted S3 bucket from an older backup?

status: not_covered (no_match)
not in the runbooks: restore, deleted, s3, bucket, older, backup
re-check: skipped 
citations: 0, all verified: true
