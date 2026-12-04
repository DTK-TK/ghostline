> Snapshot from before agent hooks, MCP (Context7) and the README judge fields were added. Current state: README.md and KIRO_LOG.md.

# 05 - Full software audit (Kiro report)

**Date:** 2026-11-27
**What happened:** an exhaustive 12-section audit (health checks, specs vs code, end-to-end flows, telephony, scoring, security, data, UI, reliability, code quality, deployment, submission). It found issues that only appear with real services: the household was looked up and dialled by the same phone column (real calls could never connect), zod rejected Supabase's +00:00 timestamps (every real database read would fail), and the webhook 10-second budget could be exceeded. These were fixed in audit batches 1-3.

Kiro's report, verbatim:

---

The earlier full vitest run ran out of memory on this machine, so I'm re-running it with fewer workers. I'm also finishing the remaining health checks and spot-checking the key findings from the sub-agent reports myself.# Ghostline audit report

I changed no files. Checks are marked **verified** if I ran or read them myself, and **agent-read** if a sub-agent read the code. Items I couldn't confirm without live services are marked **needs live check**.

**Ready to deploy: NO**
**Ready to submit: NO**

The main blockers:
- Real Twilio calls can't find the household (#1).
- Every real Supabase row would fail zod parsing (#2).
- `docs/kiro-evidence/` and `.kiro/hooks` are missing even though the HEAD commit message claims them (#4).

## Scorecard

| # | Section | Status | Summary |
|---|---|---|---|
| 1 | Health checks | GREEN | 661 tests pass, 0 tsc errors, build succeeds, 0 vulnerabilities, no secrets in history. |
| 2 | Specs vs code | YELLOW | Core MVP is built and tested. Several ticks and stale checklists are wrong, and a few requirements have no test. |
| 3 | End-to-end flows | RED | Flows work in mock mode, but flows a and d can't work with real Twilio (#1). Silence during the challenge (#9) and the demo callback path (#15) are broken. |
| 4 | Telephony | RED | Household lookup and dial use the same column. The 10 s budget can be exceeded, and a URL mismatch gives a bare 403. |
| 5 | Scoring and AI | YELLOW | Weights and bands match the steering docs. There are false-positive risks and a duplicated utterance in the prompt. |
| 6 | Security and privacy | YELLOW | RLS, secrets, SMS sanitising and safe-word handling are solid. There is no unlock rate limit, and a signature bypass on previews. |
| 7 | Data and migrations | RED | `datetime()` zod schemas reject Supabase timestamps (#2). The seed isn't re-runnable. |
| 8 | Dashboard UI | YELLOW | Accessible and well structured. `/live` stops polling after one call, the unread dot is missing, and some text is under 16 px. |
| 9 | Reliability | YELLOW | No in-memory state. Gaps are races, retries and lost failed alerts. |
| 10 | Code quality | GREEN | No TODOs, and the dead code found is minor. |
| 11 | Deployment | YELLOW | The env table is complete. The production guard is incomplete and covers production only. |
| 12 | Submission | RED | The evidence folder and hooks are missing, the README judge fields are unfilled, and the specs have uncommitted edits. |

## Section 1: Health checks (verified)

- **vitest:** 46 files passed, 661 tests passed, 0 failed, 6 expected-fail (667 total).
  - The 6 are the 3 `knownGap` fixtures, run as `it.fails` in both `tests/fixtures.test.ts:41` and `tests/fixtures-engine.test.ts:134`.
  - There are no skipped, todo or `.only` tests.
  - A plain `npx vitest run` crashed on this machine with "JavaScript heap out of memory / paging file too small". It passes with `--maxWorkers=2`. This is a local resource limit, not a test failure.
- **tsc --noEmit:** 0 errors.
- **build:** success. `/` and `/_not-found` are static. Every other route is dynamic:
  - 15 API routes: `/api/{calls,live,simulate,simulate/step,unlock}`, `/api/dev/phone/{callback-answer,inbox,start,turn}`, `/api/voice/{callback,callback-result,hold-check,incoming,status,turn}`.
  - 6 pages: `/calls`, `/calls/[id]`, `/dev/phone`, `/live`, `/reports/[id]`, `/unlock`.
  - `proxy.ts` is also built. I saw no warnings in the filtered output.
- **lint:** not configured (no `lint` script, no ESLint config). There are no counts.
- **npm audit --omit=dev:** 0 vulnerabilities.
- **git:**
  - Uncommitted: `.kiro/specs/safe-word-and-callback/tasks.md` and `.kiro/specs/time-waster/tasks.md`, 29 changed lines each.
  - Last 15 commits: HEAD is `63b9402`, "README, KIRO_LOG, kiro evidence, hooks", then `dded36c` back to `6556e33`.
  - Secrets across all 22 commits: no `sb_secret`, `sb_publishable`, Twilio SID (`AC…`) or `AIza` key.
    - The one `eyJ` hit is a `package-lock.json` integrity hash.
    - One test hash `$2b$12$…` is in `tests/helpers/voice.ts`.
    - The `GEMINI_API_KEY=` hits are placeholders in tests.
    - Every `+1` number is in a `555` exchange or `+1000…`, so all are fictional.
  - `.env.example` is the only env file ever tracked.
  - `.gitignore` covers `.env`, `.env.local` and `*.local.sql`.

## Issues, sorted by severity

### CRITICAL

1. **The household is found by the Twilio number and the same column is dialled.**
   - `lib/db.ts:264-271` matches `households.senior_phone = To`. `app/api/voice/incoming/route.ts:43,59` and `app/api/voice/turn/route.ts` then dial `household.senior_phone`. The schema has no Twilio-number column (`0001_initial_schema.sql:17`).
   - With real Twilio, either no household matches and every caller gets the voicemail fallback, or the call dials its own number.
   - Mock mode hides this, because `/dev/phone` and the simulator pick the household by `is_demo`.
   - Fix: add `households.twilio_number` (unique) in a new migration and match on it. Keep `senior_phone` as the dial target. Update the zod schema and the seed. Use `TWILIO_PHONE_NUMBER` or `+15555550100` for the seed value.
2. **zod `datetime()` rejects Supabase timestamps.**
   - `lib/db.ts:47,129,130,202,216` use `z.string().datetime()`.
   - I checked that it accepts `…Z` and rejects `…+00:00`. PostgREST returns `+00:00` (general knowledge; **needs live check** with one real row).
   - If so, the first real `getHousehold`, `getCallBySid` or event read throws. That includes mock-telephony runs against real Supabase.
   - No test fixture contains `+00:00` (0 matches), so the suite can't catch it.
   - Fix: use `z.string().datetime({ offset: true })` in all those places and add a fixture with a PostgREST-style timestamp.
3. **Submission evidence is missing.**
   - `docs/kiro-evidence/` and `.kiro/hooks/` don't exist, in the working tree or in git. Commit `63b9402` is titled "README, KIRO_LOG, kiro evidence, hooks" but changed only `tech.md`, `KIRO_LOG.md` and `README.md`.
   - `KIRO_LOG.md` lines 3, 52 and 138 point to the missing folder. A judge sees a broken trail and a misleading commit message.
   - Fix: commit the saved reports under `docs/kiro-evidence/` with the names the log uses, or remove the references. Don't rewrite history.

### HIGH

4. **The seed breaks if run twice.** `supabase/seeds/demo.sql:35` inserts with no conflict guard, and `senior_phone` isn't unique. A second run creates a duplicate household, and `.maybeSingle()` (`db.ts:269`) then errors on two rows. The seed's `current_setting('app.seed_*')` reads Postgres settings, not env vars, and an empty-string setting defeats `COALESCE`. Fix: add a unique key, guard the insert, and use `set_config` in the generated script.
5. **The 10 s webhook budget can be exceeded.**
   - One turn does about 10 to 35 sequential DB reads. Gemini can take up to 6 s (`lib/providers/ai.ts:114`). `alertCall` sends SMS serially inside the request (`conversation.ts:579-587`, `alerts.ts:178-193`). A callback start awaits a Twilio REST call (`callback.ts:178`).
   - There is no timeout on Supabase or Twilio, and no `maxDuration`. Twilio drops the call, and its retry repeats the transcript append.
   - Fix: run alerts and reports with `after()` (from `next/server`). Cut the Gemini timeout to about 4 s, add a hard overall deadline that returns fallback TwiML, and time out the callback REST call.
6. **Unsigned webhooks are accepted outside production.** `lib/twilio-validate.ts:67-72` skips the signature when `MOCK_TELEPHONY=true` and `VERCEL_ENV !== "production"`, which includes Vercel previews. `assert.ts:20` guards only production. Don't expose a mock-mode deployment publicly. Fix: bypass only when `NODE_ENV === "development"`.
7. **A URL mismatch gives a bare 403.** `twilio-validate.ts:82-84` signs `PUBLIC_BASE_URL + path` with no trailing-slash normalisation. Any difference from the URL in Twilio's console (host, scheme, slash) makes every route return an empty 403, so the caller hears "application error". It also builds `//api/voice/turn` in TwiML (`twiml.ts:23,137`). Fix: strip trailing slashes and log which URL was rejected.
8. **`/live` stops polling after the first call ends.** `lib/use-polled-call.ts:62-76` locks onto the call id and stops after 2 ended fetches. Nothing restarts it, so a second Simulate in the same session shows nothing. Fix: on `/live`, keep polling at a slower interval, or reset after the call ends.
9. **A silent turn in the safe-word challenge counts as a failed attempt.** `lib/turn.ts:79-89` stores any turn in the challenge phase as a safe-word attempt, even empty speech (agent-read: the engine then scores it +50). Two Gather timeouts push a real grandchild to HIGH. Fix: treat `speech === ""` as silence and re-ask.
10. **Live page never shows "safe word asked" during a real call.** `lib/live-status.ts:122-127` tests `/\b(safe|secret)\s+word\b/`. The real line is "What's the family word?" (`safe-word-phase.ts:11`), which doesn't match. `tests/live-status.test.ts:47` passes only because it uses a made-up line. Fix: use `isChallengeLine`.
11. **Callback is silently skipped without a clean claimed name.** `lib/callback.ts:152-153` returns "skipped" when `cleanName` is empty, so "Grandma it's me" may get no callback in the demo. Also, the family-claim regex is used only when Gemini is down (`conversation.ts:553`). Fix: default the name to "someone" and always OR the regex in.
12. **Checklist SMS has no `SIMULATED:` prefix.** `lib/alerts.ts:120-141,175`. Only the risk SMS is prefixed (`alerts.ts:79`). A real family member could take a simulated checklist as real. Fix: pass `is_simulated` and prefix it.
13. **The status webhook mislabels calls.**
    - `lib/voice-status.ts:15-28` sends `in-progress`, `ringing`, `queued` and `initiated` to `completed`.
    - A mid-screen hang-up gets outcome `transferred`.
    - `lib/finalize-call.ts:24-27` overwrites `scam_blocked` and `verified` with `completed`.
    - Fix: ignore non-terminal statuses, derive the outcome from the stored state, and never overwrite a terminal state.
14. **A failed alert SMS is lost.** `lib/alerts.ts:208-221` claims the alert row, then sends. If the send throws, the claim stays and nothing retries. The `status` field (`db.ts:191`) is never set. Fix: set status to sent or failed, and release the claim on failure.
15. **Fraud report can be frozen at denial time.** `callback.ts:353-364` builds it at denial, and `report.ts:145-146` returns that row unchanged, so it misses the persona transcript. Reports for the wrong-word path are built only by `finalizeCall`, which needs the Twilio status callback set. Fix: refresh at finalize.
16. **The latest caller line is sent twice to scoring and Gemini.** `lib/turn.ts:81` stores it, then `conversation.ts:415-425` appends it again, and `providers/ai.ts:324-336` once more. This is conversation-and-scoring task 7 and R9. Fix: drop the extra append.
17. **No rate limit on `/api/unlock`.** `app/api/unlock/route.ts:20-45`, and `proxy.ts:54` exempts it. The passcode can be guessed without limit. Fix: store attempts in Supabase, return 429 with backoff, and require a minimum passcode length.
18. **Trusted-contact fast path trusts caller ID.** `incoming/route.ts:50-60` dials straight through on an exact number match. Spoofed IDs bypass screening, and `StirVerstat` is never read. Fix: require `TN-Validation-Passed`, or document it as a limit.
19. **Unread dot is missing.** `ui.md` requires a red blinking dot in the header. `app/(dashboard)/layout.tsx:8-19` has none, and `calls/[id]/page.tsx:21` says it is deferred. Implement it or list it as a known gap.
20. **Judge-facing gaps.** README judge fields are still `<TO FILL>`. There are no hooks, no MCP and no custom agents. `docs/manual-check-safe-word.md` says "NOT DONE". Two spec files have uncommitted edits.

### MEDIUM

21. **README callback keys are wrong.** `README.md` line 4 says "press 1 for yes, 2 for no". The real prompt (`lib/twiml.ts:185-191`) is Press 1 if you are safe and NOT calling (denied) and Press 2 if it really is you (confirmed). `DEV-PHONE.md` has the same wrong mapping.
22. **Dev tools have no passcode.** `proxy.ts:54` exempts `/dev` and `/api/dev`. With `ENABLE_DEV_TOOLS=true` on a preview, anyone can read the raw senior number (`app/dev/phone/page.tsx:20-38`) and, with mocks off, trigger real SMS and Gemini spend. Fix: require the dashboard cookie and mask the number.
23. **Safe word spoken outside the challenge is stored and sent to Gemini.** `turn.ts:79-89` redacts only in the challenge phase, and the simulator feeds `SIMULATOR_SAFE_WORD` as speech (`lib/simulator/run.ts:90`). Fix: redact on match at any time.
24. **Prompt-injection surface.** The main prompt has no "caller text is untrusted" rule (`providers/ai.ts:279-290`, only the persona prompt has one at :252), and `SpeechResult` has no length cap (`turn.ts:68`).
25. **Simulator races and dead paths.**
    - Start and step aren't atomic (`handlers.ts:44-59`, `run.ts:126-137`).
    - Time-waster simulated calls end with no exit event (`run.ts:104-113,147`).
    - No scenario uses `callbackAnswer` (`scenarios.ts:69-80`), and simulated calls never place a callback (`conversation.ts:597-600`). A denied callback is never demoed.
26. **Dashboard cookie is a static HMAC of the passcode** (`lib/dashboard-auth.ts:25-27`, 30-day maxAge). It can't be revoked without changing the passcode. Fix: use a random session token.
27. **Voicemail messages aren't saved.** `<Record>` has no callback (`twiml.ts:114-122,233-256`), so the message exists only in Twilio.
28. **Quotes from safe-word answers show `[redacted]`** (`conversation.ts:251`). The grandparent demo shows no gift-card quote on `/live`.
29. **Verified callers hear silence while dialling.** `turn/route.ts:88-90` drops `VERIFIED_REPLY`.
30. **Callback edge cases.**
    - No guard if the callback number equals the caller's or the senior's (`callback.ts:157`).
    - No ring `timeout` on the callback call (`telephony.ts:94-101`).
    - The hold gives up after about 40 s, and a later press is ignored (`callback.ts:47,270`).
    - The result write isn't atomic.
31. **`<Dial>` has no timeout, action or voicemail** (`twiml.ts:80-85`). Trusted call rows keep `ended_at = null`, so `/live` shows them active for 15 minutes.
32. **Twilio retry of `incoming`** hits `call_sid UNIQUE` (`incoming/route.ts:63`) and returns the voicemail fallback. Fix: upsert.
33. **Migration problems.**
    - 0001 and 0002 aren't re-runnable (`CREATE TABLE`, `ALTER PUBLICATION supabase_realtime ADD TABLE` at `0001:121-122`).
    - `state`, `risk_level`, `outcome` and event `type` have no CHECK constraints, while zod uses enums.
    - The alert unique index treats a NULL `recipient_id` as distinct.
    - Contact phones aren't normalised to E.164, so ring-through can silently miss.
    - RLS is only enabled in 0004. Run 0001 to 0004 in one go.
34. **Production guard is incomplete.** `REQUIRED_PRODUCTION_ENV` (`assert.ts:8-14`) omits `TWILIO_ACCOUNT_SID`, `TWILIO_PHONE_NUMBER` and `NEXT_PUBLIC_SUPABASE_URL`, and the whole guard returns when `VERCEL_ENV !== "production"`. If it throws on boot, every webhook fails with a non-TwiML 500.
35. **`proxy.ts:54` matcher exemptions are prefix matches with no boundary.** Anchor each with `(/|$)`. `.env.production` is not ignored (`.gitignore`; confirmed). Use `.env*` with `!.env.example`.
36. **UI.**
    - Text under 16 px: `live/transcript.tsx:47`, `components/ui/input.tsx:11` (`md:text-sm`), `button.tsx:6` and the unlock button.
    - `/unlock` and `/reports/[id]` have no cassette header or back link.
    - The `/calls` table has 8 columns on mobile, and `/calls` never refreshes.
    - `call-details.tsx:138` uses an unguarded `toLocaleTimeString`, which risks hydration warnings.
    - There is no `loading.tsx`, `error.tsx` or `not-found.tsx`, and the `not_found` poll state has no UI.
37. **Steering contradictions.**
    - Business logic sits in route files: `incoming/route.ts:42-68`, `turn/route.ts:80-108`.
    - `structure.md` lists a `lib/gemini.ts` that doesn't exist.
    - `SAFE_WORD_FAIL_POINTS = 50` is duplicated (`conversation.ts:91`, `callback.ts:50`).
    - The callback-confirmed -40 credit isn't in `scam-rules.md`.
38. **Rules false-positive risks** (checked with a probe against `rules.ts`):
    - Bare "bank", "police" and "court" score 30 alone.
    - "crypto-free", "cryptographic" and "etransfer arrived" score 40.
    - Several patterns lack `\b`, and matching spans turns because it runs on the joined transcript.
    - A real grandchild saying "hospital … tonight" scores 45 (MEDIUM). The fixtures stay LOW only because `safeWordCorrect` is set.
39. **Gemini output may be truncated.** `providers/ai.ts:106-116` sets `maxOutputTokens: 512` with default thinking on, and no `thinkingBudget`. Truncated JSON would silently fall back to rules-only. **Needs live check.**
40. **Specs are stale or wrong in places.**
    - The headers and requirement checklists in several `tasks.md` and `design.md` files say "not wired" and "no code".
    - Call-handling task 10 is unticked but done.
    - Dashboard task 9 ("marks the call viewed") is ticked but not implemented.
    - Safe-word task 4b is ticked, but its manual half has no evidence.
    - Safe-word R7.5 allows `.` in `cleanName` (spec says letters, spaces, hyphens, apostrophes).
    - Alerts R3 claims GSM-7, but `cleanSmsText` allows `` ` [ ] { } \ ^ ~ | ``.
    - There is no direct test for `twiml.ts`, `twilio-validate.ts`, the `db.ts` helpers, the 7 s engine budget or the 10 s webhook budget.
41. **`KIRO_LOG.md` gaps.** The commit table lacks the HEAD row. Commits `a398b64` and `7a14bc3` share a message and the log doesn't explain why.

### LOW

42. **Dead and duplicate code.** Unused exports in `lib/db.ts` (`createBrowserClient`, `getContactsForHousehold`, `getFamilyMembers`, `updateCallState`, `getRecentCalls`, several types). A duplicate zod schema at `lib/scoring/ai.ts:23`. Duplicated `riskDisplay`, connection-indicator and "session expired" blocks.
43. **Cosmetic.**
    - Stale comment about Cache Components at `app/reports/[id]/page.tsx:16-18`.
    - Unused `public/*.svg` files.
    - A BOM at the start of `app/unlock/page.tsx`.
    - Non-ASCII characters: an ellipsis in a string at `providers/ai.ts:211`, arrows in `console.log` in `telephony.ts:127,137,150`, and emoji in `phone-client.tsx`. No SMS, Gemini prompt or TwiML text is affected.
    - Large files: `phone-client.tsx` (776 lines), `conversation.ts` (576), `db.ts` (523), `callback.ts` (434).
44. **Other.**
    - `.env.example` documents `NEXT_PUBLIC_SUPABASE_ANON_KEY`, which nothing reads.
    - There is no per-number safe-word lockout across calls.
    - SMS text strips URLs but not digit runs.
    - `package.json` has no `description`, `license` or lint script.
    - The 17 simulator-race and callback-race items above are rare cases.

## Verified OK

- **RLS:** `0004_dashboard.sql:12-18` enables it on all 7 tables with no policies and no grants, so the anon key reads and writes nothing. Reading the SQL is the proof. To confirm, call `/rest/v1/households` with the anon key and expect `[]`.
- **Passcode gate:**
  - Fails closed when `DASHBOARD_PASSCODE` is unset.
  - Constant-time compare.
  - Cookie is `httpOnly`, `sameSite=lax`, `secure` in production.
  - `safeNextPath` blocks open redirects.
  - `/reports/*`, `/calls/*` and `/api/live` need the cookie.
- **Safe word:**
  - Stored as a bcrypt hash. Attempts are stored as `[redacted]` and the hash is never selected for a browser.
  - Logs hold only fixed strings, and the safe word never goes into an SMS.
- **SMS:** ASCII only, capped at 320 characters, link appended last and never cut, caller text sanitised of URLs.
- **Phone masking** in logs and in `/api/live`, `/api/calls` and the inbox. Full numbers appear only on the passcode-protected report and details pages.
- **Injection and XSS:** no raw SQL, `dangerouslySetInnerHTML`, or unvalidated ids. TwiML goes through the Twilio builder, which escapes XML. Every voice webhook validates the signature first.
- **State** is in the database keyed by `CallSid`, with no module-level mutable state.
- **Scoring:** weights and bands match `scam-rules.md` exactly. `combineScores` takes the max, only raises, applies the two -40 credits once, and a denial is never cancelled. The Gemini prompts are ASCII, validated by zod, with a 6 s timeout and a rules-only fallback.
- **The three `knownGap` fixtures:**
  - `scam-bank-2` scores 50 (MEDIUM) because a card number and PIN request has no flag.
  - `scam-tech-1` scores 60 (MEDIUM) because authority plus remote access with no payment or urgency stops short.
  - `scam-tech-3` scores 30 (LOW) because "do it now" isn't an urgency pattern and "support team" isn't an authority pattern.
- **Flows:**
  - Known contact fast path, CRA reaching HIGH on turn 2 (score 90), one silence continuing and two ending, and Gemini fallback logic are OK in code.
  - Doctor ends LOW with no alert, and the dev phone shares the real `processTurn`.
  - Simulator: all five scenarios reach their expected levels. `ENABLE_SIMULATOR`, `is_demo`, the rate limit (30 s and 50 per 24 h) and step ordering (409) are enforced, and the client can't inject text.
- **Submission basics:** `.kiro/` is tracked and not ignored (33 files). `LICENSE` is MIT. The `origin` remote is `github.com/DTK-TK/ghostline`; I can't verify it is public. 20 test files use `fc.assert`.
- **README claims:** migration list, env table, versions and simulator limits match the code, apart from #21.

## Manual checks needing real services

1. **Supabase:** run `apply-all` on a fresh project (once the schema is fixed), log one raw row's timestamp format (#2), and call the anon key against `/rest/v1/households`. Run `select left(safe_word_hash,4)` and confirm `$2a$`, then run the seed twice.
2. **Twilio:**
   - Place a real call to the Twilio number, with `PUBLIC_BASE_URL` matching the console URL exactly.
   - Set the status callback to `/api/voice/status`.
   - Test a trusted contact, a doctor, and the grandparent flow with a real callback to a verified number (press 1 and press 2).
   - Check the trial prefix on SMS and calls, and that outbound goes only to verified numbers.
   - Time a turn against the 10 s budget.
3. **Gemini:** run a real turn with `GEMINI_API_KEY`, check the JSON isn't truncated (#39), the reply guard passes, the persona line fits, and the fallback triggers on a bad key.
4. **Dashboard:** run `docs/manual-check-simulate.md` with a screen recording, run `docs/manual-check-safe-word.md`, and confirm the second Simulate run appears on `/live` (#8).
5. **Vercel:** deploy with the required env vars and confirm production refuses `MOCK_TELEPHONY`. Keep a Supabase project active (the free tier pauses after about 7 days).

## Top 5 next steps

1. Add `households.twilio_number` (new migration `0007`), change the lookup in `lib/db.ts` and the seed, and fix the `datetime({ offset: true })` schemas (#1, #2, #4). Re-run the tests with a `+00:00` fixture.
2. Run the safe-word and simulator manual checks on real Supabase in mock mode. Fix #8 (`/live` polling), #9 (silence in the challenge), #10 (safe-word "asked") and #11 (callback skip) while the demo flow is in view.
3. Move alerts and reports out of the webhook path and add timeouts (#5), then normalise `PUBLIC_BASE_URL` (#7) and restrict the signature bypass to `NODE_ENV=development` (#6).
4. Commit `docs/kiro-evidence/`, add at least one hook (for example an ASCII check on `lib/alerts.ts`), fix the README and `DEV-PHONE.md` press-1/press-2 text (#21), commit the spec tick changes, and refresh the stale spec checklists (#3, #20, #40).
5. Fill the README `<TO FILL>` fields, add the unread dot or list it as a known gap (#19), add unlock rate-limiting (#17), and make the demo scenarios exercise the callback path (#25).
