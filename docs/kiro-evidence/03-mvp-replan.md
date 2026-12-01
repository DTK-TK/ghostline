# 03 - MVP re-plan (Kiro report)

**Date:** 2026-11-26, about 04:29 ET
**What happened:** after writing all 7 specs, the open task list had grown to roughly 57 tasks with 8 days left. Kiro was asked to split every `tasks.md` into "MVP (build now)" and "Deferred (post-hackathon)" sections, record the scoping decisions in each `design.md`, and produce one ordered build list across all specs. Decisions given to Kiro: RLS on with no policies plus a dashboard passcode (instead of Supabase Auth), 2-second polling instead of Realtime, HIGH alerts immediately / MEDIUM at call end / never a second alert, time-waster ends as completed with outcome time_wasted, simulator scenarios from tests/fixtures.

Kiro's report, verbatim:

---

I changed only markdown under `.kiro/specs/`, and no code. Each `tasks.md` now has "MVP (build now)" and "Deferred (post-hackathon)" sections, and every task is kept. I haven't re-read the rewritten files in full, so please skim them. I checked that the counts match for every spec. Each `design.md` has a new "Re-plan decisions" section just under the title that records your decisions. Git shows only the 14 spec files as modified.

Each task carries a one-line reason (`MVP, build item N: ...` or `Deferred: ...`). Tasks whose scope changed also have a `Re-plan:` line.

## MVP build list

1. Real engine and silence fix.
   * conversation-and-scoring 1, 6, 9, 11
   * call-handling 7 (same work as conversation-and-scoring 1) and 11
2. processTurn() and finalizeCall().
   * dashboard-and-simulator 3
   * conversation-and-scoring 8, 10
3. report-client.tsx and theme tokens.
   * alerts-and-report 1
   * dashboard-and-simulator 1
4. RLS and passcode.
   * data-model 5
   * dashboard-and-simulator 2, 14
   * alerts-and-report 16
5. Safe word.
   * safe-word-and-callback 4b, 6, 7, 8, 9 (4a is already done)
   * conversation-and-scoring 14
6. Callback routes and scoring wire-up.
   * safe-word-and-callback 10, 11, 1, 2, 5, 3, 13
   * conversation-and-scoring 2
7. Time-waster.
   * time-waster 5, 10, 6, 7, 8, 9, 11, 12, then the tests 1-4
8. Alert triggers and stored evidence.
   * alerts-and-report 2, 6, 7, 9, 10, 8a, 15, 5, 4
   * conversation-and-scoring 12, 15
   * safe-word-and-callback 15
9. Fraud report at call end.
   * alerts-and-report 3, 12, 13, and the report-on-end part of 5
   * alerts-and-report 17 (end-to-end check)
   * time-waster 16
10. Fixtures and property tests.
   * conversation-and-scoring 3, 4, 5, 16, 17
11. Live page.
   * dashboard-and-simulator 4, 25, 5, 7
   * time-waster 14
12. Calls and details.
   * dashboard-and-simulator 8, 9
13. Simulator.
   * dashboard-and-simulator 15, 16, 17, 24
14. Startup guard, dev tools gate and dev phone fixes.
   * dashboard-and-simulator 18, 19, 20, 21
   * safe-word-and-callback 12
   * time-waster 13

## Deferred tasks

* Settings and unread dot: dashboard-and-simulator 10, 11, 12, 13 and safe-word-and-callback 14.
* Realtime: dashboard-and-simulator 6.
* Dev phone tests and accessibility audit: dashboard-and-simulator 22 and 23.
* Report and alert polish: alerts-and-report 8b, 11 and 14.
* Scoring and test cleanup: conversation-and-scoring 7 and 13, plus call-handling 8, 9, 10 and data-model 4.
* Time-waster toggle: time-waster 15.

## Changes and judgment calls to check

* Numbering and additions: I numbered the unnumbered tasks in call-handling and data-model. I added dashboard-and-simulator task 25 (the 2-second polling route and hook), because Realtime is deferred. I split alerts-and-report task 8 into 8a (unique index only, MVP) and 8b (claim statuses and retry, deferred).
* Time-waster toggle: I deferred it. It needs the Settings page, so it isn't cheap. For the demo, set `households.time_waster_enabled` with SQL. Say so if you want a standalone toggle route promoted.
* 8a, at-most-once sending: the `alert_sent` row is inserted first and the SMS goes out only if the insert succeeds. A failed send is not retried.
* Twilio routes: `/api/voice/*` and `/api/sms/*` stay outside the passcode and keep the signature check.
* Passcode cookie: it holds a value derived from the passcode, not the passcode itself.
* MEDIUM calls: I kept the existing default of up to 3 caller turns before taking a message.
* Alert rule: "never a second alert per call" means a MEDIUM alert followed by a HIGH on the same call sends nothing more.
* Order dependencies:
   * The verified-state proof in item 5 finishes only after item 6 (conversation-and-scoring 2 and safe-word-and-callback 5).
   * Denied callbacks in item 6 set the blocked state until item 7 adds `enterHighRisk()` (time-waster 12).
   * The alerts-once test case (b) needs 8a, and case (c) needs task 5.

I made a backup of the original specs at `%TEMP%\specs-backup`.

---

**Outcome:** the team accepted all judgment calls. The build list above was then followed item by item using "Start task" in each `tasks.md`.
