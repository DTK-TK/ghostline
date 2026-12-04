# Kiro evidence

Reports saved from the Kiro sessions that reviewed, planned and audited Ghostline, plus the detection evaluation. Each is dated inside. The story around them, with commits and decisions, is in [`../../KIRO_LOG.md`](../../KIRO_LOG.md).

- [`01-spec-review.md`](01-spec-review.md): a read-only review of all specs against the steering docs; found five features coded without specs and the safe word not wired into any live route.
- [`02-inventory.md`](02-inventory.md): a codebase inventory of what was really wired; found the live call path still ran a stub engine and alerts and reports were never triggered.
- [`03-mvp-replan.md`](03-mvp-replan.md): splitting every task list into "MVP (build now)" and "Deferred" for the Dec 4 deadline, with one ordered build list.
- [`04-completion-audit.md`](04-completion-audit.md): the completion audit after the 14 MVP items; tests and types passed but `npm run build` failed with 19 errors, which led to the build fix.
- [`05-full-software-audit.md`](05-full-software-audit.md): a 12-section audit of the whole product (flows, telephony, scoring, security, data, UI, reliability, deployment) with a severity-ranked issue list.
- [`06-detection-eval.md`](06-detection-eval.md): before and after numbers for scam detection on 70 fixtures plus 10 news-based calls, rules-only and with Gemini, with the caveats.
- [`07-mcp-schema-check.md`](07-mcp-schema-check.md): the read-only Supabase MCP server setup, and the live schema compared with migrations 0001-0008 and the zod schemas (done over REST because no token was available; says what still needs MCP).
- [`07-mcp-docs-check.md`](07-mcp-docs-check.md): docs pulled through the Context7 MCP server (Next.js 16, Twilio TwiML, supabase-js) and checked against the voice webhooks, TwiML, proxy, `after()` and the database client; found and fixed a `<Record>` with no action that asked callers to leave a message again in a loop.

The documents are kept as they were written, so older ones describe the project as it was then (for example, the judge fields they call unfilled are filled in the root README now).
