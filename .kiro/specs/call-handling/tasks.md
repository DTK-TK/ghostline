# Tasks — call-handling

Re-planned for the hackathon MVP due Dec 4, 2026. Every task is kept. Decisions are in design.md under "Re-plan decisions".

---

## MVP (build now)

Reason: Everything the Dec 4, 2026 demo needs: a real call through the real engine, safe word and callback checks, the alert and fraud report, and the dashboard to watch it.

- [x] **1.** Write `lib/twiml.ts`
  - `greetingTwiml(familyName, baseUrl)` — opening `<Gather>` + `<Redirect>` fallback
  - `replyTwiml(text, baseUrl)` — mid-conversation `<Gather>` + `<Redirect>` fallback
  - `connectTwiml(seniorPhone, twilioNumber)` — `<Dial callerId>` to senior
  - `blockTwiml()` — refusal `<Say>` + `<Hangup/>`
  - `messageTwiml()` — unable-to-connect `<Say>` + `<Record>`
  - `timeWasteTwiml(line, baseUrl)` — alias for `replyTwiml`, named for clarity
  - `silenceGoodbyeTwiml()` — goodbye `<Say>` + `<Record>`
  - `errorFallbackTwiml()` — safe fallback for any caught exception
  - _MVP, done: Already built and reachable from the live routes._

- [x] **2.** Write `lib/twilio-validate.ts`
  - `parseFormBody(text)` — decode `application/x-www-form-urlencoded` to plain object
  - `validateTwilioRequest(req)` — read body once, check `X-Twilio-Signature`, throw `TwilioSignatureError` on failure, return parsed params
  - `twimlResponse(xml)` — wrap XML in `Response` with `Content-Type: text/xml`
  - `TwilioSignatureError` class (status 403)
  - _MVP, done: Already built and reachable from the live routes._

- [x] **3.** Write `lib/conversation-engine.ts`
  - `TurnInput` / `TurnOutput` types
  - `runTurn()` stub — returns safe defaults, documented contract for spec 3
  - _MVP, done: Built, but the stub is replaced in build item 1._
  - _Note: `lib/conversation-engine.ts` was intentionally replaced by `lib/conversation.ts` (`engine()`), so the file no longer exists._

- [x] **4.** Write `app/api/voice/incoming/route.ts`
  - Validate Twilio signature; 403 on failure
  - Trusted contact → `createCall` (state=completed) + `connectTwiml`
  - Unknown caller → `createCall` (state=screening) + `greetingTwiml`
  - Error catch → `errorFallbackTwiml`
  - _MVP, done: Already built and reachable from the live routes._

- [x] **5.** Write `app/api/voice/turn/route.ts`
  - Validate Twilio signature; 403 on failure
  - Load call + household from DB
  - Append `transcript` event (always, including silent turns)
  - Silence check → `silenceGoodbyeTwiml` after 2 empty turns
  - `runTurn()` → persist `state_change` event + update `calls` row
  - `buildTwiml()` switch on `nextState` → correct TwiML verb
  - Error catch → `errorFallbackTwiml`
  - _MVP, done: Built; the silence rule is fixed in build item 1._

- [x] **6.** Write `app/api/voice/status/route.ts`
  - Validate Twilio signature; 403 on failure
  - Map `CallStatus` to internal state/outcome
  - Update `calls.state`, `calls.ended_at`, `calls.outcome` (if not set)
  - Respond 204; error catch → 500
  - _MVP, done: Already built and reachable from the live routes._

- [x] **7.** Replace `runTurn()` stub with Gemini implementation (spec 3)
  - _MVP, build item 1: Same work as conversation-and-scoring task 1; do it once, there._

- [x] **11.** Write `tests/voice-turn.test.ts`
  - Silence ×2: expect `silenceGoodbyeTwiml` body
  - Happy path each nextState: verify correct TwiML verb in body
  - Invalid signature: expect 403
  - _MVP, build item 1: Proves the silence fix and each next state on the live route._
  - _Re-plan: tests/voice-turn.test.ts already exists; extend it. One empty turn replies and keeps gathering; the call hangs up after two consecutive empty turns._

- [x] **12.** Audit fix #6: the Twilio signature bypass applies only when `NODE_ENV === "development"` (and `MOCK_TELEPHONY=true`).
  - _Proof: `tests/voice-incoming.test.ts` and `tests/twilio-validate.test.ts` show 403 for test, preview and production builds with `MOCK_TELEPHONY=true`._
  - _MVP, audit fix #6: the old `VERCEL_ENV !== "production"` check accepted unsigned webhooks on previews._
- [x] **13.** Audit fix #7: one helper (`lib/base-url.ts`) strips trailing slashes from `PUBLIC_BASE_URL`; `lib/twilio-validate.ts` and `lib/twiml.ts` use it. A signature rejection logs the path and the expected URL (no query string, no secrets).
  - _Proof: `tests/base-url.test.ts`, `tests/twilio-validate.test.ts` and the TwiML URL assertions in `tests/voice-incoming.test.ts`._
  - _MVP, audit fix #7: a trailing slash caused signature mismatches and `//api/voice/turn` URLs._
- [x] **14.** Audit fix #32: `/api/voice/incoming` is idempotent on Twilio retries.
  - `upsertCall` upserts on `call_sid` (ignore duplicates), so a retry returns the same TwiML instead of the voicemail fallback.
  - _Proof: `tests/voice-incoming.test.ts` sends the same CallSid twice and expects identical TwiML both times._
  - _MVP, audit fix #32: the unique `call_sid` made a retry throw and answer with voicemail._
- [x] **15. Audit fix #13: the status webhook is safe to repeat and reorder.** `handleCallStatus` ignores
  non-terminal statuses (queued, ringing, in-progress, ...), never changes the state or outcome of a call that is
  already `scam_blocked`, `verified`, `transferring` or `completed`, and derives the outcome from the stored state
  (blocked, transferred, time_wasted, else dropped) instead of assuming "transferred".
  - _Proof: `tests/audit-13-status-webhook.test.ts`; `tests/voice-status.test.ts` updated._
  - _MVP, audit fix #13: a late or early status callback overwrote "scam_blocked" with "completed/transferred"._
- [x] **16. Audit fix #31: `<Dial>` has a timeout and an action URL that ends the call row.** `connectTwiml`
  sets `timeout="25"` and `action=/api/voice/dial-complete`. The new route (signature checked) calls
  `handleDialComplete`, which sets `ended_at` through `handleCallStatus` (state and outcome kept) and answers with
  a hang-up, or with the leave-a-message reply when the senior did not pick up.
  - _Proof: `tests/audit-29-31-dial.test.ts`._
  - _MVP, audit fix #31: trusted and verified calls had no ended_at, so /live showed them active for 15 minutes._
- [x] **17. Audit fix #5: every voice webhook answers Twilio in under 10 seconds.** Read
  `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md` first (AGENTS.md): `after()` works in
  Route Handlers, runs for the route's `maxDuration`, and throws outside a request scope.
  - `lib/defer.ts` `deferWork()` runs alert sending and report building through `after()` (turn engine alerts,
    the denial alert and report, and `finalizeCall`); outside a request scope it runs inline, so scripts and unit
    tests still see finished work. A failure is logged by name only.
  - `lib/deadline.ts`: Gemini 4 s (`GEMINI_TIMEOUT_MS`, hard stop 4.3 s in `callGemini`), callback REST call 2.5 s
    (`CALLBACK_START_TIMEOUT_MS`, raced in `startCallback`; the Twilio client also has a 5 s request timeout), and
    an 8 s turn deadline (`VOICE_DEADLINE_MS`) on all seven `/api/voice/*` routes through `answerWithin()`.
    Past it the caller gets the leave-a-message reply (`errorFallbackTwiml`), the family-member legs get a
    hang-up, and the status webhook returns 500 so Twilio retries (`handleCallStatus` is safe to repeat).
  - `export const maxDuration = 30` on the voice routes, the simulator step route and the dev phone turn route.
  - A report rebuild now wins a race with the denial report (unique violation falls back to an update).
  - Measured with `PERF_TURN=1 npx vitest run tests/perf-process-turn.test.ts` (mock AI, real bcrypt cost 12):
    `processTurn` about 310 ms for an ordinary line (one safe word compare from #23, about 290 ms each), about
    570 ms when the line starts with a lead-in such as "it's" (two compares), 0 ms for silence.
  - _Proof: `tests/audit-05-deadlines.test.ts` (Gemini, the callback call and the alert SMS all hang; replies in about 4.3 s, about 6.8 s at worst, under 8 s; a hung database gets the fallback at exactly 8 s on every route); `tests/audit-39-gemini.test.ts`; `tests/perf-process-turn.test.ts`._
  - _MVP, audit fix #5: a slow Gemini, SMS or Twilio REST call could push a webhook past 10 s and the caller heard an error._
---

## Deferred (post-hackathon)

Reason: Not needed to show the demo (the demo household is seeded with SQL), so these wait until after the hackathon.

- [ ] **8.** Write `tests/twiml.test.ts`
  - Unit test every builder in `lib/twiml.ts`
  - Verify XML structure with a regex or string parse (no Twilio mock needed)
  - _Deferred: The builders are already exercised through the route tests._

- [ ] **9.** Write `tests/twilio-validate.test.ts`
  - `parseFormBody` — property-based tests with fast-check covering encoding edge cases
  - `validateTwilioRequest` — test 403 path with wrong/missing signature
  - `validateTwilioRequest` — test happy path with `getExpectedTwilioSignature`
  - _Deferred: The 403 path is covered by the route tests; the extra property tests can follow._

- [x] **10.** Write `tests/voice-incoming.test.ts`
  - Trusted contact path: expect `<Dial>` in response body
  - Unknown caller path: expect `<Gather>` in response body
  - Invalid signature: expect 403
  - Missing household: expect `<Record>` in fallback body
  - _Deferred: tests/voice-incoming.test.ts already exists and passes; extend it later._
  - _Done: trusted contact dials, unknown caller gathers, missing and wrong signature give 403, missing household falls back to Say + Record. Proof: `tests/voice-incoming.test.ts`._
