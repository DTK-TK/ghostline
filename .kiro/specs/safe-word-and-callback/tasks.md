# Tasks: safe-word-and-callback

Status was checked by reading the code and imports, not from earlier notes.

Rule for `[x]`: the code fully does it AND an `app/api/voice/*` route reaches
it. `app/api/dev/phone/*` does not count. Nothing in the safe-word or callback
behaviour meets that bar today, so only a documentation task is checked.
The previous version of this file checked R9 (`combineScores` order) and cited
a proof that does not exist and a wrong expected value (60). The code returns
at least 100 for a denied callback, and no live route passes `callbackDenied`.

What exists but is not wired: `households.safe_word_hash` and the demo seed,
`family_members.is_callback_target` and `getCallbackTargets()`, the event types
`safe_word_attempt`, `callback_started`, `callback_result`,
`TelephonyProvider.startCallbackCall` (Twilio and Mock), `combineScores`
(denied and safe-word branches), `bcryptjs` in `package.json`, the report and
alert text that reads these results, and the dev-only
`/api/dev/phone/callback-answer`.

Re-planned for the hackathon MVP due Dec 4, 2026. Every task is kept. Decisions are in design.md under "Re-plan decisions".

---

## MVP (build now)

Reason: Everything the Dec 4, 2026 demo needs: a real call through the real engine, safe word and callback checks, the alert and fraud report, and the dashboard to watch it.

- [x] **4a. Note in design.md on bcryptjs vs pgcrypto hash compatibility.**
  Written (section "Hash compatibility: bcryptjs and pgcrypto"). Facts checked:
  bcryptjs 3 verifies `$2b$`, `$2a$` and `$2y$`; pgcrypto emits `$2a$`.
  - _Proof: read that section of design.md._
  - _MVP, done: Already written in design.md._

- [x] **4b. Prove it against the real seed.** Add a test that bcryptjs
  verifies the same hash under the `$2a$`, `$2b$` and `$2y$` prefixes. Run the
  seed on Supabase and confirm `left(safe_word_hash, 4)` and a successful
  "pumpkin" on the dev phone.
  - _Proof: test in `tests/safe-word.test.ts`; manual check noted in the PR._
  - _MVP, build item 5: The demo word must verify against the pgcrypto hash in the real seed._

- [x] **6. `lib/safe-word.ts`.** `normalise`, `stripLeadIn`, `checkSafeWord`
  with `bcryptjs`. Max 2 compares per attempt, invalid hash returns false and
  logs without the hash.
  - _Proof: `tests/safe-word.test.ts` with a real cost-4 hash: "PUMPKIN ",
    "Pumpkin!", "pumpkins", "it's pumpkin" match; "pumpkin pie", "pump" do not._
  - _MVP, build item 5: The safe word is the product's defence._

- [x] **7. Engine: challenge and attempts.** Ask "What's the family word?" on a
  family claim, detect the challenge phase from the last system transcript,
  redact the attempt (event `attempt: "[redacted]"`, transcript "[safe word
  attempt]", nothing sent to Gemini; the rules layer sees a failed attempt in
  memory only, see 7b), apply -40 / +50, move
  to `verified` or the HIGH flow. Requires conversation-and-scoring tasks 1, 2,
  8 and 14.
  - _Proof: `tests/safe-word.test.ts`: correct word gives `verified`; two wrong
    words give `time_wasted` (TWE on) or `scam_blocked` (TWE off); the Gemini
    mock is not called on the attempt turn; no stored event or reply contains
    the word._
  - _MVP, build item 5: Ask the challenge, check the word, redact the attempt._
  - _Re-plan: Safe-word score effects (-40 / +50) come from conversation-and-scoring tasks 14 (this item) and 2 and safe-word task 5 (build item 6), so the verified-state proof completes after item 6._

- [x] **7b. Scan failed attempts in memory.** When `checkSafeWord` returns
  false, run `scoreRules` and the payment/amount extractors on the attempt
  text in memory only. Add the flags to the score, store them as `red_flag`
  events with `quote: "[redacted]"`, and set `payment_method` and
  `requested_amount` on the call. A matched attempt is never scanned. The
  attempt text is never stored, logged or sent.
  - _Proof: `tests/safe-word-engine.test.ts`: "I need 3000 in gift cards right
    now" adds `payment_method` and `urgency`, sets `payment_method` and
    `requested_amount`, and no stored event contains the text; a correct
    answer that would trigger a rule is never scanned.
    `tests/simulate-e2e.test.ts`: the grandparent scenario sends the
    money-move checklist SMS to each family member._
  - _MVP, build item 5: The wrong answer is often the scammer's pitch; the payment method must reach the score, alert and checklist without storing the words. Decision in design.md._

- [x] **8. Redact before the transcript write.** Adjust
  `app/api/voice/turn/route.ts` (or move the write into the engine) so the
  safe-word turn is never stored as plaintext.
  - _Proof: `tests/voice-turn.test.ts`: during the challenge, `appendEvent` is
    never called with the spoken word._
  - _MVP, build item 5: The spoken word must never be stored in plain text._

- [x] **9. Deterministic family-claim fallback.** When the AI is unavailable,
  detect "grandson", "granddaughter", "it's me", "your son/daughter" and
  similar by pattern so the challenge still happens.
  - _Proof: `tests/conversation.test.ts`: Gemini mock throws, caller says
    "Grandma it's me, I need help"; the reply is the challenge._
  - _MVP, build item 5: The challenge must still happen when Gemini is down._

- [x] **10. `lib/callback.ts` and callback start.** `startCallback` (guard:
  once per call, needs a target and a clean name), `recordCallbackResult`,
  `holdDecision`, `maskPhone`. Start the callback from the engine and return
  hold TwiML (`Say` + `Pause 10` + `Redirect hold-check?n=1`).
  - _Proof: `tests/callback.test.ts`: one `callback_started`, one
    `startCallbackCall` with the sanitised name; second claim does not redial;
    no target or provider error gives `no_answer`._
  - _MVP, build item 6: Needed to start the callback and hold the caller._

- [x] **11. `POST /api/voice/callback`** (answer webhook) with the exact
  prompt text and `Gather numDigits=1`, `claimedName` sanitised. Repoint
  `statusCallback` in `TwilioTelephony.startCallbackCall` to
  `/api/voice/callback-result`.
  - _Proof: `tests/voice-callback.test.ts`: XML contains the exact sentence
    and `numDigits="1"`; name with markup or over 40 characters is cleaned;
    403 without a valid signature._
  - _MVP, build item 6: The family member hears the prompt and presses a digit here._
  - _Re-plan: Also repoints the Twilio statusCallback to /api/voice/callback-result._

- [x] **1. Build `POST /api/voice/hold-check` and `POST /api/voice/callback-result`.**
  Both call `validateTwilioRequest` (403 on failure), keep logic in
  `lib/callback.ts`, and return safe TwiML on error.
  `callback-result` handles `Digits` (1 = `denied`, 2 = `confirmed`) and
  status callbacks (no-answer, busy, failed, canceled, completed without a
  digit = `no_answer`), writes one `callback_result` event (first result wins),
  rescores, and sets the HIGH state on denial. `hold-check` reads `?n=` (1 to
  4), returns `Pause 10` + `Redirect` while pending, and records `no_answer`
  at n = 4.
  - _Proof: tasks 2 and 3 below; manual: dev phone with a gift-card + "I'm your
    grandson Sam" script, answer the callback with 1 and see the caller get the
    blocked or time-waster reply within one hold loop._
  - _MVP, build item 6: The hold-check and callback-result routes are the callback check._
  - _Re-plan: On denial, set HIGH through enterHighRisk() once time-waster tasks 5 and 12 land (build item 7); until then set the blocked state._

- [x] **2. Tests for both routes, reusing `tests/helpers/voice.ts`.**
  `tests/voice-callback-result.test.ts` and `tests/voice-hold-check.test.ts`,
  mocking `@/lib/db` with `vi.hoisted` like `tests/voice-turn.test.ts`, using
  `twilioRequest`, `parseTwiml`, `householdFixture`, `callFixture`.
  Cases: bad signature gives 403; `Digits=1` writes `denied`; `Digits=2` writes
  `confirmed`; status `no-answer` and `busy` write `no_answer`; a second
  request does not write a second result; hold-check n=1..3 returns
  `Pause` + `Redirect` with the next `n`; n=4 writes `no_answer`; denied result
  returns block or time-waster TwiML; DB error returns safe TwiML.
  - _Proof: `npx vitest run tests/voice-callback-result.test.ts tests/voice-hold-check.test.ts` passes._
  - _MVP, build item 6: Tests for the two new routes._

- [x] **5. Fix `combineScores`.** Add `callbackConfirmed` (-40, floor 0, ignored
  when denied). Apply the floor to the gross score and credits after it, as in
  design.md. Coordinate with conversation-and-scoring, which owns the file.
  - _Proof: `tests/scoring-combine.test.ts` cases listed in task 3; property:
    `callbackDenied` is always HIGH._
  - _MVP, build item 6: combineScores must use the callback result._
  - _Re-plan: Coordinate with conversation-and-scoring, which owns the file._

- [x] **3. Scoring tests.** In `tests/safe-word.test.ts`,
  `tests/callback.test.ts` and `tests/scoring-combine.test.ts`:
  (a) a correct safe word lowers the score by exactly 40 (e.g. 45 to 5, 30 to 0),
  including a multi-turn case where the stored score is already 45;
  (b) a denied callback forces HIGH for any prior score and any
  `safeWordCorrect`;
  (c) `no_answer` leaves score and state unchanged.
  - _Proof: `npx vitest run tests/safe-word.test.ts tests/callback.test.ts tests/scoring-combine.test.ts`
    passes. Case (a), multi-turn, fails until task 5 lands._
  - _MVP, build item 6: Proves the score effects of the safe word and the callback._

- [x] **13. Phone number privacy.** Remove full numbers from `MockTelephony`
  `console.log` output (use `maskPhone`). Never log the hash or attempts.
  - _Proof: `tests/callback.test.ts`: spy on `console.log` and `console.error`
    while starting a callback with a real-looking number; no call contains it._
  - _MVP, build item 6: Privacy rule: no full phone numbers in logs._

- [x] **15. Alerts on denial.** A denied result triggers the family alert and
  report through the alerts-and-report spec.
  - _Proof: `tests/voice-callback-result.test.ts`: the alert function is called
    once on `denied` and not on `confirmed` or `no_answer`._
  - _MVP, build item 8: A denied callback must alert the family once._

- [x] **12. Align the dev harness.** In `/api/dev/phone/callback-answer` and
  `phone-client.tsx`: 1 = denied, 2 = confirmed, reuse `recordCallbackResult`,
  fix the `callId`/`callSid` header comment.
  - _Proof: manual: dev phone buttons match the spoken prompt; a confirmed
    answer lowers the score by 40._
  - _MVP, build item 14: The dev phone buttons must match the spoken prompt (1 = denied, 2 = confirmed)._

- [x] **16. Audit fix #23: redact the safe word whenever a caller turn matches it.** `processTurn` compares every
  non-empty caller turn outside the challenge with the stored hash. A match is stored, scored and sent to the AI
  as `[redacted]`, never as the spoken word. Challenge turns keep the `[safe word attempt]` placeholder.
  - _Proof: `tests/audit-23-redact-safe-word.test.ts`._
  - _MVP, audit fix #23: a caller who said the word before the challenge had it stored in the transcript and sent to Gemini._
- [x] **17. Audit fix #9: silence during the safe-word challenge is not an attempt.** An empty turn in the
  challenge is stored as silence (not `[safe word attempt]`), writes no `safe_word_attempt` and adds no +50.
  The first silence gets the re-ask line (`SAFE_WORD_RETRY`); two silences in a row end the call politely
  through the existing silence hang-up.
  - _Proof: `tests/audit-09-challenge-silence.test.ts` (engine and `processTurn`)._
  - _MVP, audit fix #9: a caller who said nothing was scored as a failed attempt (+50) and could reach HIGH._
- [x] **18. Audit fix #10: the Live page detects "safe word asked" from the real challenge line.**
  `deriveSafeWord` in `lib/live-status.ts` uses `isChallengeLine` from `lib/safe-word-phase.ts`. The old
  `/safe|secret word/` regex never matched "What's the family word?".
  - _Proof: `tests/audit-10-live-safe-word-asked.test.ts` uses `SAFE_WORD_CHALLENGE` and `SAFE_WORD_RETRY`._
  - _MVP, audit fix #10: the safe word row stayed "not asked" while the caller was being challenged._
- [x] **19. Audit fix #11: the callback never silently skips.** `startCallback` defaults the claimed name to
  "someone" (the family member hears "Someone claiming to be a family member"), and the engine ORs
  `claimsFamilyByPattern` with the AI's `claims_family` on every turn, not only when the AI is down.
  - _Proof: `tests/audit-11-callback-never-skips.test.ts`; `tests/callback.test.ts` now expects `started` with no name._
  - _MVP, audit fix #11: no clean name meant no callback, and an AI that missed the claim skipped the challenge._
- [x] **20. Audit fix #11b: claimed-identity extraction.** `lib/claimed-identity.ts` takes a name only after
  "it's", "this is", "I'm", "I am" or "my name is", and rejects words such as trouble, sorry, calling, here,
  okay, fine, scared, in, at, me. MockAI uses it, the engine drops AI values that are not names, and the Live
  and call details pages show "Claims to be family" when there is a family claim but no clean name.
  - _Proof: `tests/audit-11b-claimed-identity.test.ts`._
  - _MVP, audit fix #11b: "it's me, I'm in trouble" produced the name "in trouble"._
- [x] **21. Audit fix #29: a verified caller hears the verified line before being connected.** `connectTwiml`
  takes an optional `say`; the turn route passes `VERIFIED_REPLY` for `verified` and `transferring`, so the caller
  hears "Thank you. One moment while I connect you." before the dial.
  - _Proof: `tests/audit-29-31-dial.test.ts`; `tests/voice-turn.test.ts` expects Say, Dial, Number._
  - _MVP, audit fix #29: the caller heard silence, then ringing._
---

## Deferred (post-hackathon)

Reason: Not needed to show the demo (the demo household is seeded with SQL), so these wait until after the hackathon.

- [x] **14. Settings uses `normalise`.** The Settings page (dashboard spec)
  must hash the normalised word with `bcryptjs`. Add a unit test of the helper
  that the Settings code will call.
  - _Proof: `tests/safe-word.test.ts`: `hashSafeWord("Pumpkins!")` verifies
    against "pumpkin"._
  - _Deferred: Depends on the Settings page; the demo safe word is seeded with SQL._
- [x] **22. A confirmed callback connects (R14).** `recordCallbackResult`
  connects on `confirmed` unless any callback was denied or the call is
  ended, blocked or in the persona: stores the line, state and outcome
  `connected`, `recordConnectedCall` with reason "callback". `holdDecision`
  returns `connected` and hold-check answers `<Say>` + `<Dial>`; a turn on a
  connected call does the same; the dev phone's callback-answer returns
  `reply` and the state. `alertCall` never alerts a connected call. /live
  shows "Callback: confirmed" then "Connected"; the family phone's callback
  card shows "Alex pressed 2 · it's me".
  - _Proof: `tests/callback-confirmed.test.ts` (connects, one connected_call,
    no alert; denied still blocks and alerts; confirmed after a denial does
    not connect; hold-check dials; dev route returns the line; /live steps);
    `tests/voice-turn.test.ts` (a turn on a connected call dials);
    `tests/simulate-e2e.test.ts` (the grandchild scenario is put through, no alert)._

---

## Requirement checklist (checked against the code)

_Audit checklist from 2026-11-26 (codebase inventory, `docs/kiro-evidence/02-inventory.md`). Items fixed by the tasks above are ticked; anything still open is a known gap._

_A requirement whose tasks are all deferred is deferred with them. Task placement is in the two sections above._

- [x] **R1** Challenge and prompt. No code. See tasks 7, 9.
  - _Fixed by tasks 7 and 9. Proof: `tests/safe-word.test.ts`, `tests/conversation.test.ts`._
- [x] **R2** Normalisation. No code. See task 6.
  - _Fixed by task 6. Proof: `tests/safe-word.test.ts`._
- [x] **R3** Comparison. No `lib/safe-word.ts`; nothing imports `bcryptjs`. Tasks 4b, 6.
  - _Fixed: `lib/safe-word.ts` compares with bcryptjs. Proof: `tests/safe-word.test.ts`._
- [x] **R4** Success. No code. Tasks 5, 7.
  - _Fixed. Proof: `tests/safe-word-engine.test.ts`, `tests/scoring-combine.test.ts`._
- [x] **R5** Failure. No code; `safe_word_fail` points not implemented. Task 7.
  - _Fixed: +50 per failed attempt, fixed retry line. Proof: `tests/safe-word-engine.test.ts`, `tests/safe-word.test.ts`._
- [x] **R6** Never exposed. Raw speech is stored and sent to Gemini today. Tasks 7, 8.
  - _Fixed: attempts stored as "[redacted]" and never sent to the AI. Proof: `tests/audit-23-redact-safe-word.test.ts`, `tests/safe-word-engine.test.ts`._
- [x] **R7** Callback initiation. Provider method exists, never called. Tasks 10, 11.
  - _Fixed, and the callback phones the claimed family member. Proof: `tests/callback.test.ts`, `tests/voice-callback.test.ts`, `tests/callback-target.test.ts`._
- [x] **R8** Results. Only a dev route, with reversed digits. Tasks 1, 5, 12.
  - _Fixed: 1 = denied, 2 = confirmed, first result wins. Proof: `tests/voice-callback-result.test.ts`, `tests/callback.test.ts`._
- [x] **R9** Hold loop. No route. Task 1.
  - _Fixed. Proof: `tests/voice-hold-check.test.ts`._
- [x] **R10** Webhook rules. The new routes do not exist. Tasks 1, 2, 11.
  - _Fixed: every route validates the signature and answers safe TwiML. Proof: `tests/voice-callback-result.test.ts`, `tests/voice-hold-check.test.ts`, `tests/voice-callback.test.ts`._
- [x] **R11** Score interaction. Hardcoded `false`; floor cancels credits. Tasks 5, 7.
  - _Fixed: inputs from `call_events`, credits applied after the floor. Proof: `tests/scoring-combine.test.ts`, `tests/callback.test.ts`._
- [x] **R12** Privacy. `MockTelephony` logs full numbers. Task 13.
  - _Fixed: masked numbers only in logs and stored events. Proof: `tests/log-privacy.test.ts`, `tests/callback.test.ts`._
- [x] **R13** Verification. No tests for any of this. Tasks 2, 3, 4b.
  - _Fixed. Proof: `tests/safe-word.test.ts`, `tests/callback.test.ts`, `tests/voice-callback-result.test.ts`._
- [x] **R14** A confirmed callback connects. Task 22.
