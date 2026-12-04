# Tasks: alerts-and-report

Status was checked by reading the code and imports, not from earlier notes.

Rule for `[x]`: the code fully does it AND it is wired (an `app/api/voice/*`
route or a page that builds reaches it). The previous version of this file
checked about ten items and cited `tests/alerts.test.ts` and
`tests/report.test.ts`, which do not exist. One of those marks even said
"pending a test". Those marks were removed.

What exists but is not wired: `sendAlerts`, `buildAlertSms`,
`buildChecklistSms` in `lib/alerts.ts` (nothing outside the file imports them);
`buildAndStoreReport`, `loadReport`, `buildCafcText` in `lib/report.ts` (only
the report page imports `loadReport` and `buildCafcText`, and that page does
not compile); `getAlertRecipients`, `getFraudReport`, `createFraudReport` in
`lib/db.ts`; the `fraud_reports` table; `MockTelephony.sendSms`.
`app/reports/[id]/page.tsx` exists but cannot build without `report-client.tsx`.

Re-planned for the hackathon MVP due Dec 4, 2026. Every task is kept. Decisions are in design.md under "Re-plan decisions".

---

## MVP (build now)

Reason: Everything the Dec 4, 2026 demo needs: a real call through the real engine, safe word and callback checks, the alert and fraud report, and the dashboard to watch it.

- [x] **16. Access control for the report and call links.** Follow the
  dashboard-and-simulator decision. Until then the id is the only protection.
  - _Proof: decision recorded in that spec; test or manual check once chosen._
  - _MVP, build item 4: One passcode in proxy.ts protects the report and call links._
  - _Re-plan: Decision: covered by DASHBOARD_PASSCODE in proxy.ts (/reports/* and /calls/*). Signed SMS tokens are deferred; the SMS carries the plain link and the passcode page returns to it._

- [x] **1. Create `app/reports/[id]/report-client.tsx` so `npx tsc --noEmit` passes.**
  A `"use client"` default export taking `{ cafcText: string }` (add the time
  fields from task 14 later). A read-only textarea with the CAFC text, a
  shadcn `Button` "Copy for CAFC report" (clipboard with a toast on success and
  a visible message on failure), a shadcn `Button` "Print" (`window.print()`),
  both `print:hidden`. 16 px minimum text, dark theme. Either implement the
  `?print=1` behaviour promised in the page header comment or delete that
  sentence.
  - _Proof: `npx tsc --noEmit` exits 0 (today the only error is
    `Cannot find module './report-client'`). Manual: open `/reports/{id}`, click
    Copy, paste into a text editor and see the full CAFC block._
  - _MVP, build item 3: The report page does not compile without it._

- [x] **2. Add `alert_type` to the `alert_sent` payload schema in `lib/db.ts`.**
  `alert_type: z.enum(["risk", "checklist"])`. Also add the optional fields the
  new flow uses: `level`, `recipient_id`, `status` (`sending`, `sent`,
  `failed`). `lib/alerts.ts` already sends `alert_type`.
  - _Proof: `tests/alert-event-schema.test.ts`: `CallEventPayloadSchema` accepts
    a risk and a checklist payload and rejects a payload with no `alert_type` or
    with `alert_type: "other"`; `npx tsc --noEmit` passes._
  - _MVP, build item 8: The alert event schema needs alert_type._

- [x] **6. Persist amount and payment method.** Migration `0003`: add
  `calls.requested_amount` and `calls.payment_method`. Add them to `CallSchema`
  and `CallInsertSchema`. The engine writes the latest non-empty AI value, with
  a rules-based extraction when the AI is down, and never overwrites with an
  empty value. `report.ts` reads them instead of `null`. Needs
  conversation-and-scoring task 1.
  - _Proof: `tests/conversation.test.ts`: "send $500 in gift cards" sets both;
    a later turn without them keeps them; a Gemini failure still sets the
    payment method._
  - _MVP, build item 8: Amount and payment method must be stored for the alert and report._

- [x] **7. Red-flag quotes.** `scoreRules` returns `matches: { flag, quote }[]`;
  the engine writes `quote` on each `red_flag` event (instead of "rules-only" or
  "ai+rules"); the report uses `quote`. Update the zod schemas.
  - _Proof: `tests/scoring-rules.test.ts` (quote contains the matched phrase,
    cut to 200 characters) and `tests/report.test.ts` (report flags carry
    quotes; CAFC text shows them)._
  - _MVP, build item 8: Red-flag quotes are stored evidence._

- [x] **9. SMS body.** New template, per-field limits (40, 20, 20), cleaning of
  URLs, control and non-GSM characters, link never cut, ASCII `...`, `pending`
  callback value.
  - _Proof: `tests/alerts.test.ts` with fast-check: for any strings, body is at
    most 320 characters, contains the dashboard link and the level tag, and
    contains no `http`, `www.` or character outside GSM-7 from the inputs; the
    example from R3 matches exactly._
  - _MVP, build item 8: SMS body with capped fields; the link is never cut._
  - _Re-plan: Per-field caps 40 / 20 / 20 as written; total at most 320 characters._

- [x] **10. Money-move checklist.** Rewrite `buildChecklistSms` as steps chosen by
  payment method, naming the callback target from `getCallbackTargets()`, at
  most 320 characters, no caller text. Send only when `payment_method` is set.
  - _Proof: `tests/alerts.test.ts`: four payment branches, contact named,
    fallback "a family member", `paymentMethod: null` sends no second SMS._
  - _MVP, build item 8: Money-move checklist SMS for HIGH calls._

- [x] **8a. At-most-once sending (unique index only).** Migration: unique index on `call_events` for `alert_sent` (call, alert_type, recipient_id). In `lib/alerts.ts`: insert the `alert_sent` row first and send only if the insert succeeds (a unique violation means it was already sent), with a per-recipient `try/catch` so one failure does not stop the others.
  - _Proof: `tests/alerts-once.test.ts` case (b); a failing `sendSms` for one recipient still sends to the other._
  - _MVP, build item 8: Keeps the unique index so an alert is never sent twice._

- [x] **15. Privacy of logs.** Add or reuse `maskPhone`. `sendAlerts`,
  `alertCall` and `MockTelephony` log no full numbers and no SMS bodies.
  - _Proof: `tests/alerts.test.ts`: spy on `console.log`/`console.error` during
    a send with a real-looking number; no call contains the number or the body._
  - _MVP, build item 8: Privacy rule: no full numbers or SMS bodies in logs._

- [x] **5. Wire the triggers.** Add `lib/alert-call.ts` (`alertCall(callId)`) and
  call it when a call becomes HIGH (engine, callback-result, hold-check), when a
  MEDIUM call takes a message, and from `/api/voice/status` on call end, which
  also calls `buildAndStoreReport(call.id)` for HIGH calls. Alert and report
  failures are caught and never change the response. Check Next.js
  `after()` in `node_modules/next/dist/docs/` first, as `AGENTS.md` requires.
  - _Proof: `tests/alert-call.test.ts` (HIGH now, MEDIUM waits for end, LOW none,
    no recipients is fine) and `tests/voice-status.test.ts` (alerts for medium
    and high, report only for high, 204 even when alerting throws)._
  - _MVP, build item 8: Triggers send the alerts._
  - _Re-plan: Decision: HIGH sends immediately; MEDIUM sends at message-taken or call end; never a second alert per call. The report-on-call-end part belongs to build item 9._

- [x] **4. Test: alerts are sent only once per call, even if HIGH is reported on several turns.**
  `tests/alerts-once.test.ts`. Mock `@/lib/providers` so `getTelephony()`
  returns `{ sendSms: vi.fn() }`. Mock `@/lib/db` with a stateful fake
  (`appendEvent` stores events, `getCallEvents` returns them,
  `getAlertRecipients` returns two members with `gets_alerts: true`,
  `getHousehold` returns the household).
  (a) Call `sendAlerts` with a HIGH context three times (three turns): the
  mock has been called exactly 4 times in total (2 recipients x risk and
  checklist), and each (recipient, type) pair once. With `paymentMethod: null`
  it is 2 calls.
  (b) `Promise.all([sendAlerts(ctx), sendAlerts(ctx)])` sends each pair once
  (needs task 8).
  (c) Through `alertCall(callId)` three times with a HIGH call, then once more
  from the status route path: still the same total (needs task 5).
  - _Proof: `npx vitest run tests/alerts-once.test.ts`. Case (a) passes against
    today's code once the file is importable; (b) and (c) fail until tasks 8
    and 5 land._
  - _MVP, build item 8: Proves alerts are sent once._
  - _Re-plan: Case (b) needs 8a; case (c) needs task 5._

- [x] **3. Replace the dynamic `import()` calls in `lib/report.ts` with static imports.**
  Import `adminDb`, `CallSchema` and `FraudReportSchema` at the top. Remove the
  unused `getCallBySid` and `getHousehold` imports. Optionally add
  `getCallById()` to `lib/db.ts` instead of the inline query.
  - _Proof: `Select-String lib\report.ts -Pattern 'await import\('` finds
    nothing; `npx tsc --noEmit` passes; `tests/report.test.ts` mocks
    `@/lib/db` with `vi.mock` and `buildAndStoreReport` returns a report built
    from the mocked call and events._
  - _MVP, build item 9: Static imports so the report code builds and mocks cleanly._

- [x] **12. Unique report per call.** Migration: `UNIQUE` index on
  `fraud_reports(call_id)`; insert with conflict handling that returns the
  existing row.
  - _Proof: `tests/report.test.ts`: two concurrent `buildAndStoreReport` calls
    return the same row id and create one row (stateful fake)._
  - _MVP, build item 9: A repeated status callback must not create a second report._

- [x] **13. Report page to the UI rules.** Dark theme on screen, white in print,
  base text 16 px or larger, shadcn `Card`/`Badge`, risk colours green-500,
  amber-500, red-500 with text labels, quotes shown, invalid or unknown id gives
  `notFound()`, `noindex`, `force-dynamic`.
  - _Proof: manual: `/reports/not-a-uuid` shows 404; print preview is white with
    no buttons; `Select-String "app\reports" -Pattern "text-sm|bg-white"` finds
    nothing outside `print:` variants._
  - _MVP, build item 9: A working /reports/[id] page in the theme._
  - _Re-plan: Dark on screen, white in print, 16 px minimum, notFound() on a bad id. The full accessibility audit is deferred._

- [ ] **17. End-to-end check.** Simulate a HIGH call with a gift-card script and
  two alert recipients: each gets one risk SMS and one checklist SMS (dev inbox
  or real teammate numbers), a repeated status callback sends nothing more, the
  report exists once, and the page prints and copies correctly.
  - _Proof: manual run recorded in the PR._
  - _MVP, build item 9: End-to-end proof of alert and report._

- [x] **18. Audit fix #12: the checklist SMS carries the "SIMULATED:" prefix on simulated calls.**
  `buildChecklistSms` takes a `simulated` option and counts the prefix in the 320-character budget;
  `sendAlerts` passes `call.is_simulated`, like the risk alert.
  - _Proof: `tests/audit-12-checklist-simulated.test.ts`._
  - _MVP, audit fix #12: a simulated call sent a real-looking "GHOSTLINE STEPS" text with no marker._
- [x] **19. Audit fix #15: the fraud report is rebuilt at `finalizeCall`.** `buildAndStoreReport(callId, { rebuild: true })`
  rewrites the stored report from the final events, so it holds the whole transcript including the persona part.
  A report created earlier (at a callback denial or HIGH alert) no longer freezes a partial transcript.
  - _Proof: `tests/audit-15-report-rebuild.test.ts`._
  - _MVP, audit fix #15: the report was built once, mid-call, and never updated._
- [x] **20. Audit fix #14: alert rows record "sent" or "failed", and a failed send can be retried once.**
  `sendAlerts` claims each alert as `status: "sending", attempts: 1`, then marks it `sent` or `failed` through
  `setAlertStatus`. A row that is `failed` after one attempt can be taken over by the next trigger (`claimAlertEvent`
  updates it to `sending`, `attempts: 2`, only if it still matches `failed` and `attempts 1`, so racing triggers
  cannot both win). A second failure is final. The risk SMS and the checklist SMS are tried separately, so one
  failing does not skip the other. The call timeline says "Alert could not be sent" for a failed row.
  - _Proof: `tests/audit-14-alert-status.test.ts` (in-memory Supabase fake running the real `claimAlertEvent`, `setAlertStatus` and `sendAlerts`); `tests/claim-alert-event.test.ts`._
  - _MVP, audit fix #14: a failed SMS left a row that looked sent and blocked every retry._
---

## Deferred (post-hackathon)

Reason: Not needed to show the demo (the demo household is seeded with SQL), so these wait until after the hackathon.

- [x] **8b. Claim statuses and retry.** The rest of original task 8: `sending`/`sent`/`failed` status on the claim row, compare-and-set retry of failed claims, `Promise.allSettled` over recipients.
  - _Proof: a failing `sendSms` leaves a `failed` claim that a later call retries once._
  - _Deferred: The claim statuses and retry are not needed; the unique index already prevents a second send._
  - _Done later as task 20 (audit fix #14): claim rows go `sending` then `sent`/`failed`, a failed claim is retried once by compare-and-set, and each recipient is sent in its own try/catch (same isolation as `Promise.allSettled`). Proof: `tests/audit-14-alert-status.test.ts`, `tests/claim-alert-event.test.ts`, `tests/alerts-once.test.ts`._

- [ ] **11. One scam-type heuristic.** `lib/scam-type.ts` with whole-word
  matching; delete the dead copy in `alerts.ts` and the old one in
  `report.ts`.
  - _Proof: `tests/scam-type.test.ts`: each category; identities "Jason",
    "Kirsten" and "Crabtree" are not impersonation scams._
  - _Deferred: Scam-type module refactor; the current heuristic is enough for the demo._

- [ ] **14. Time zone.** Show the viewer's local time and UTC on the page, and
  ISO with zone in `buildCafcText`.
  - _Proof: `tests/report.test.ts`: CAFC text date matches `/\d{4}-\d{2}-\d{2}T.*Z/`._
  - _Deferred: Report time-zone polish._

---

## Requirement checklist (checked against the code)

_Audit checklist from 2026-11-26 (codebase inventory, `docs/kiro-evidence/02-inventory.md`). Items fixed by the tasks above are ticked; anything still open is a known gap._

_A requirement whose tasks are all deferred is deferred with them. Task placement is in the two sections above._

- [x] **R1** Triggers. Nothing calls `sendAlerts`. Task 5.
  - _Fixed: `alertCall()` is the one entry point, called from the engine, `finalizeCall()` and the callback result. Proof: `tests/alert-call.test.ts`, `tests/simulate-e2e.test.ts`._
- [x] **R2** Recipients. `getAlertRecipients` exists in `lib/db.ts` and
  `sendAlerts` uses it and returns on an empty list, but it is not wired and
  untested. Tasks 4, 5.
  - _Fixed: every `gets_alerts` member gets each SMS; an empty list sends nothing. Proof: `tests/alerts-once.test.ts`, `tests/simulate-e2e.test.ts`._
- [x] **R3** Risk SMS. Builder exists, but truncation cuts the link and caller
  text is not cleaned. Task 9.
  - _Fixed: caller text cleaned to ASCII with no links, at most 320 characters, link appended last and never cut. Proof: `tests/alerts.test.ts` (`npm run check:sms`)._
- [x] **R4** Checklist SMS. Current text is a reminder, not steps. Task 10.
  - _Fixed: numbered steps chosen by payment method, SIMULATED: prefix on simulated calls. Proof: `tests/alerts.test.ts`, `tests/audit-12-checklist-simulated.test.ts`._
- [x] **R5** At most once. Read-then-send, racy. Tasks 4, 8.
  - _Fixed: claim first (unique index `call_events_alert_once`), send only if the claim won. Proof: `tests/alerts-once.test.ts`, `tests/claim-alert-event.test.ts`._
- [x] **R6** Alert events. No `alert_type` in the schema. Tasks 2, 8.
  - _Fixed: `alert_sent` payload has `alert_type`, `recipient_id`, `status`, `attempts`. Proof: `tests/alert-event-schema.test.ts`._
- [x] **R7** Failure isolation. One failure aborts the loop. Tasks 5, 8.
  - _Fixed: one recipient or one SMS failing does not stop the others. Proof: `tests/alerts-once.test.ts`, `tests/audit-14-alert-status.test.ts`._
- [x] **R8** Evidence. No amount or payment columns, no quotes. Tasks 6, 7.
  - _Fixed: `requested_amount` and `payment_method` on `calls` (latest non-empty value kept), `quote` on every `red_flag`. Proof: `tests/conversation.test.ts` ("requested_amount and payment_method", red-flag quotes)._
- [x] **R9** Fraud report. Builder exists, never called, dynamic imports,
  amount and payment always `null`. Tasks 3, 5, 6, 7, 11, 12.
  - _Fixed: built at denial and rebuilt at call end from the final events, with amount, payment and scam type. Proof: `tests/report.test.ts`, `tests/audit-15-report-rebuild.test.ts`, `tests/scam-type.test.ts`._
- [x] **R10** CAFC text. `buildCafcText` exists and is used by the page, but the
  page does not compile and the text lacks quotes and time zone. Tasks 1, 7, 14.
  - _Fixed: `buildCafcText()` returns every field in order, ending with the CAFC URL, and the page compiles. Proof: `tests/report.test.ts`._
- [ ] **R11** Report page. Does not build; breaks the UI rules. Tasks 1, 13, 14, 16.
  - _Still open: the page and CAFC text show UTC only; the viewer's local time (task 14) is not done._
- [x] **R12** Never submit automatically. No code in `lib/report.ts`,
  `lib/alerts.ts` or any route sends report data to an external service (no
  `fetch` or HTTP client in those files; the only outbound path is the
  telephony provider's SMS to family members).
  - _Proof: `Select-String lib\report.ts, lib\alerts.ts -Pattern 'fetch\(|axios|http\.request'`
    finds nothing; the page footer states nothing is submitted._
- [x] **R13** Privacy. `MockTelephony` logs full numbers and bodies. Task 15.
  - _Fixed: telephony logs masked numbers and body lengths only. Proof: `tests/log-privacy.test.ts`._
- [x] **R14** Verification. No alert or report tests exist. Tasks 2, 3, 4, 8, 9 to 12.
  - _Fixed: alert and report tests exist and pass. Proof: `tests/alerts.test.ts`, `tests/alerts-once.test.ts`, `tests/alert-call.test.ts`, `tests/report.test.ts`, `tests/report-view.test.ts`._
