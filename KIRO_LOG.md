# How we used Kiro

Evidence for Kiroween 2026, Resurrection category. Everything below comes from the git history, `.kiro/`, `tests/`, `docs/` and the saved Kiro chat reports in `docs/kiro-evidence/`. Last updated 2026-12-02 (see "Wrap-up" at the end).

## Timeline (git log, all 2026-11-26, times -0500)

| Time | Commit | Message |
| --- | --- | --- |
| 01:09 | e8929d6 | Initial commit |
| 01:39 | ef86b27 | Kiro steering docs and Next.js scaffold |
| 01:41 | e83bd6b | Merge branch 'main' |
| 02:26 | c2c1d8e | Code for specs 3-7 (pre-spec), review findings |
| 03:05 | 2af71d4 | specs |
| 03:53 | a431342 | Voice route tests (33 passing), vite dev dependency |
| 04:23 | a9804f8 | Full specs |
| 04:29 | 6556e33 | MVP plan: specs split into MVP and deferred |
| 04:51 | 6ba84a0 | Item 1 + item 10: real engine, silence fix, 30 fixtures, property tests |
| 04:57 | 2fcf934 | Task 16 |
| 05:02 | 3817f8e | Courier rule needs money context; fixtures updated |
| 05:30 | 63884b2 | Items 2, 4, 11, 12: shared turn code, RLS + passcode, Live and Calls pages |
| 05:59 | 281c7e7 | Items 1b, 3, 9: no first-turn connect, report page, report on HIGH |
| 06:27 | 7f984c1 | Item 5: safe word check, redaction, family-claim detection |
| 06:32 | 89da7fe | Scan failed safe word answers for red flags; amount extractor fix |
| 07:44 | 60d76f6 | Items 6 + 7: callback check, time-waster limit |
| 08:15 | a398b64 | ASCII-only SMS and prompts; fix corrupted Gemini prompt |
| 11:38 | 7a14bc3 | ASCII-only SMS and prompts; fix corrupted Gemini prompt |
| 11:48 | 0289eae | Item 14: startup guard, dev tools gate, dev phone fixes |
| 11:51 | acc8238 | Callback score effect tests |
| 12:04 | dded36c | Fix production build; tick finished tasks; ignore local SQL |

The commit dates show the whole project in one calendar day. The submission deadline in the specs is Dec 4, 2026.

## Specs

Seven specs live in `.kiro/specs/`, each with `requirements.md`, `design.md` and `tasks.md`. Five also have a `tasks.meta.json` (Kiro's task execution record): alerts-and-report, conversation-and-scoring, dashboard-and-simulator, safe-word-and-callback, time-waster.

| Spec | What it covers |
| --- | --- |
| data-model | Supabase schema, households, contacts, family members, calls, call events, fraud reports, the demo seed. |
| call-handling | The Twilio voice webhooks (incoming, turn, status), signature validation, the call state machine, TwiML. |
| conversation-and-scoring | The multi-turn screening conversation, the rules layer plus one Gemini call per turn, score combination. |
| safe-word-and-callback | The safe word challenge (R1-R13) and the callback to a family member. |
| time-waster | The grandmother persona on HIGH calls, 3-minute limit, disabled means BLOCK (R1-R14). |
| alerts-and-report | Risk SMS, money-move checklist SMS, fraud report and CAFC text. |
| dashboard-and-simulator | Live, Calls and Settings pages, the Simulate button, test mode and `/dev/phone`. |

### Spec-driven compared with vibe coding

What the history shows:

- **Vibe-coded first.** Commit c2c1d8e ("Code for specs 3-7 (pre-spec), review findings", 02:26) added 24 files and 3,215 lines of code (webhooks, scoring, alerts, report, db, TwiML) together with only two specs: call-handling and data-model. The other five specs did not exist yet.
- **The review.** The review ran in a Kiro chat session. Its report is saved in `docs/kiro-evidence/` (the spec review; the codebase inventory is saved there too). It found that five specs were missing and that the safe word was not wired into any live route (see below). The commit message records it as "review findings".
- **Back-filled specs.** 2af71d4 (03:05) added the five missing specs (conversation-and-scoring, safe-word-and-callback, time-waster, alerts-and-report, dashboard-and-simulator), 2,516 lines. a9804f8 ("Full specs", 04:23) rewrote all five.
- **Specs written from the code.** The new `tasks.md` files open with "Status was checked by reading the code and imports, not from earlier notes." A task is ticked only if the code does it and a route reaches it. The files list what existed but was not wired:
  - safe-word-and-callback: "Nothing in the safe-word or callback behaviour meets that bar today". The safe word hash, callback targets and event types existed, but no live route passed `callbackDenied`. An earlier version of the file had cited a proof that did not exist and a wrong expected value (60 instead of at least 100).
  - alerts-and-report: `sendAlerts`, `buildAlertSms`, `buildChecklistSms` and the report builder existed but nothing called them. The earlier version had ticked about ten items and cited `tests/alerts.test.ts` and `tests/report.test.ts`, which did not exist. The report page did not compile.
  - conversation-and-scoring: `app/api/voice/turn/route.ts` imported the stub `runTurn`, which always returned the same safe defaults, so a real call never reached the real engine.
  - dashboard-and-simulator: `createBrowserClient()`, the Realtime publication, and `MockTelephony` were unreachable.
- **Specs drove the fixes.** After the specs, commits are named by build item and map to spec tasks: Item 1 real engine (6ba84a0), Items 2/4/11/12 shared turn code, RLS and passcode, Live and Calls pages (63884b2), Items 1b/3/9 report page and report on HIGH (281c7e7), Item 5 safe word (7f984c1), Items 6/7 callback and time-waster limit (60d76f6), Item 14 startup guard and dev gate (0289eae). Each task in the specs carries a "Proof:" line naming the test that shows it works.

What we can say about the comparison: the vibe-coded pass produced a large amount of code fast, and the spec pass found that several parts did not connect (the stub engine, the unwired safe word and alerts, tests cited but missing). A codebase inventory then found one more real bug: scam calls were connected to the senior after one harmless first line (fixed as Item 1b in 281c7e7, "no first-turn connect"). Time spent in each mode is not recorded.

Items 8 and 13 have no commit of their own. Item 13, the simulator, was built in the "Items 2, 4, 11, 12" batch (63884b2, 05:30). Item 8 (alert quotes, SMS length limits, at-most-once alerts, `alertCall`) was built after Item 7 (60d76f6, 07:44); the nearest commits are the SMS work in a398b64 and 7a14bc3 ("ASCII-only SMS and prompts").

## Steering docs

Seven files in `.kiro/steering/`. Five are always included, two load only when matching files are in play.

| File | Inclusion | What it controlled |
| --- | --- | --- |
| `product.md` | always | What Ghostline is, who the users are, the hackathon category, and the rule never to promise deepfake detection (the safe word is the defence). |
| `tech.md` | always | The stack, Twilio signature validation on every webhook, Gemini with zod (the model was later changed to `gemini-3.5-flash-lite`, see "Gemini model retired silently"), state in the database keyed by CallSid, the 10-second webhook limit, and (added in a431342) "All external services go through lib/providers". It said Next.js 15 until we corrected it to Next.js 16 (installed: 16.4.6). |
| `structure.md` | always | File layout: webhooks under `app/api/voice/*`, "No business logic inside route files", one function per file, tests and fixtures in `tests/`. |
| `privacy.md` | always | Every screened call announces itself, safe word stored only as a bcrypt hash, no keys, tokens or full phone numbers in logs, fraud reports never auto-submitted, demo data uses fake names and teammates' verified numbers. Tests: `log-privacy.test.ts`, `safe-word.test.ts`. |
| `voice-persona.md` | always | The fixed opening line, short sentences (max 2 per turn, under 25 words), never accuse a caller, never reveal the safe word, the time-waster persona and its 3-minute cap. Tests: `reply-guard.test.ts`, `time-waster-*.test.ts`. |
| `scam-rules.md` | fileMatch `lib/scoring/**` | The red-flag table and weights, the LOW/MEDIUM/HIGH bands, "the AI may raise a score, never lower it", and the safe word and callback adjustments. Mirrored in `lib/scoring/rules.ts`. |
| `ui.md` | fileMatch `app/**/*.tsx` | Dark theme, risk colours with a text label (not colour only), 16px base text, header with cassette icon. |

The workspace also has an `AGENTS.md` block that tells the agent to read `node_modules/next/dist/docs/` before writing Next.js code. It was used when fixing the build (see Audit).

## Agent hooks
Added in the wrap-up (2026-12-02). Before that the repo had none, although the commit message of 63b9402 said "hooks". Five files in `.kiro/hooks/`, documented in the README:
| Hook file | Trigger | Action |
| --- | --- | --- |
| `detection-eval-on-scoring-save` | save in `lib/scoring/` | Agent prompt: run `npm run check:detection` (all 70 fixtures, rules only), fail loudly, name the scam that dropped below HIGH. |
| `persona-tests-on-save` | save of the time-waster, persona tactics, persona prompt or reply guard | Agent prompt: run `npm run check:persona`. |
| `sms-safety-on-save` | save in alerts, alert-call, sms-text, scam-type | Agent prompt: run `npm run check:sms` (ASCII, at most 320 characters, link last). |
| `secret-scan-before-commit` | before any shell command | Command: `scripts/hooks/secret-scan.mjs --hook`. For `git commit` or `git push` it scans the staged changes and exits 2 (block) on a secret. |
| `secret-scan-on-save` | save of any file | Command: the same scanner on that file. |
Limits, stated plainly: a save cannot be blocked (only `PreToolUse` can), so the on-save hooks report and the commit hook is the one that stops a leak. The three check hooks are agent prompts, so they only run when Kiro is active, not for a plain `git commit` in a terminal. The hooks load at the start of a Kiro session; I could not trigger them from inside the session that wrote them. What is verified: the scripts the hooks call run and are tested (`tests/kiro-hooks-and-secret-scan.test.ts`, including a real temporary git repo where a staged fake key makes the hook exit 2 without printing it), the matchers match the paths they should and no others, and a negative run worked: with `credential_request` weakened to 5 points, `npm run check:detection` failed and named six scams (for example `scam-bank-2` and `eval-scam-warranty-1`); the file was restored from git afterwards.
## MCP
One server, added in the pre-judging pass (2026-12-02): the Supabase MCP server in `.kiro/settings/mcp.json`, read-only, `database` tools only, scoped to one project, token from the `SUPABASE_ACCESS_TOKEN` environment variable (never in the repo). Before that there was none, in the workspace or at user level. See the "Pre-judging fixes" section and `docs/kiro-evidence/07-mcp-schema-check.md`.
## Property-based testing

Library: fast-check with vitest. 20 test files use `fc.assert`. The properties:

- **Scoring** (`scoring-properties.test.ts`, 4 properties, 200 runs each):
  - (a) the rules score never decreases when utterances are appended;
  - (b) payment plus urgency signals score at least 60 and at least MEDIUM;
  - (c) `callbackDenied` is always HIGH, even with a correct safe word;
  - (d) without a safe word, the combined score is at least `min(100, rulesScore)` and is monotonic in the AI score.
- **Score combination** (`scoring-combine.test.ts`): score stays within 0..100, is at least the prior score when that is 100 or less, and a denial is always HIGH for any prior score.
- **Callback** (`callback.test.ts`): a denial forces HIGH for any prior score; a confirmation lowers any stored score by exactly 40 with a floor of 0.
- **Rule quotes** (`scoring-rules.test.ts`): every quote is non-empty, at most 120 characters, and matches its flag.
- **Reply guard** (`reply-guard.test.ts`): any accepted reply is under 25 words and at most 2 sentences.
- **Safe word** (`safe-word.test.ts`): `normalise` is idempotent. Failed-attempt text and hashes are never logged.
- **Family claim** (`family-claim.test.ts`): the detector never throws and is deterministic.
- **Time-waster** (`time-waster-properties.test.ts`, `time-waster-engine.test.ts`): the call ends exactly when elapsed time reaches the limit.
- **Alerts** (`alerts.test.ts`): SMS text is ASCII, at most 320 characters, ends with the exact link, contains no other URL, and never includes the caller's payment text.
- **Privacy** (`log-privacy.test.ts`): `MockTelephony` never logs a body or a full number for any input.
- **Dashboard** (`dashboard-auth.test.ts`, `dev-gate.test.ts`): a token is valid only for its own passcode; the dev gate matches its rule for every env combination.
- **Dashboard data** (`calls-list.test.ts`, `live-poll.test.ts`, `live-format.test.ts`, `live-status.test.ts`, `call-id.test.ts`, `report-view.test.ts`, `simulate-routes.test.ts`): page size never exceeded; polled events are unique, sorted and idempotent; values clamp to 0..100; ids accept every generated uuid and reject others; the simulator rate limit holds.

Fixture tests: 30 scripted calls in `tests/fixtures/` (15 scams across grandparent, CRA, bank, tech and romance; 15 legitimate calls from doctors, pharmacies, deliveries, grandchildren and neighbours). `fixtures.test.ts` checks each against its expected level. A fixture marked `knownGap` runs under `it.fails`, so when the rules improve the test flips and prompts removal of the mark. `fixtures-engine.test.ts` replays every fixture turn by turn through the real engine with the mock AI.

### Bugs found

- **Bare "courier", "wire", "bank" and "install" over-flagged (3817f8e, 05:02).** The `scoring-rules` tests failed against requirement R3 (task 17). The rules treated a bare "courier will pick up", "wire", "bank" or "install" as a scam signal, so a real delivery could be scored MEDIUM. We changed R3 to require money context in the same caller turn. Tests now assert that "the courier is dropping off your parcel today", "your bank called about your appointment" and "I need to wire the new lamp in the hall" stay LOW, and that "wire the money tonight" and "a courier will pick up the cash" flag `payment_method`. This was found by the example-based `scoring-rules` tests and the fixtures, not by a property test.
- **Same change fixed a missed scam.** The bank fixture `scam-bank-3` ("withdraw cash and give it to our courier today", keep this secret) had been marked `knownGap` with the reason "only secrecy fires, score 30 (LOW)". The money-context rule moved it from LOW to HIGH, and the `knownGap` mark was removed.
- **Amount 3000 became 300 (89da7fe, 06:32).** `extractAmount` in `lib/extract-evidence.ts` cut "3000" to "300". The new safe-word engine test for scanning failed answers (task 7b, `tests/safe-word-engine.test.ts`) caught it. It was not a property test. The fix adds a plain-digits alternative to the pattern.
- **Failed safe word answers hid red flags (89da7fe).** A scammer's wrong "answer" can itself contain a payment request or amount. Decision: scan failed answers in memory for red flags and amounts, and never store the attempt text. The tests assert the scripted word is absent from every stored event.
- **Corrupted Gemini prompt (a398b64, 7a14bc3).** Em dashes in files were garbled by file encoding (PowerShell's default encoding). An ASCII-only check of the SMS strings exposed it. The Gemini prompt was then rewritten in plain ASCII and saved as UTF-8. `alerts.test.ts` asserts ASCII for every generated SMS.
- **`/dev/phone` frozen at build time (dded36c).** After the build fix, `/dev/phone` rendered as a static page. It now exports `dynamic = "force-dynamic"`.

Property tests guard the scoring, combine, callback, reply-guard, time-limit and alert-text invariants listed above. The bugs in this section were found by example tests, fixture tests and Kiro review sessions, not by a property failing.

## MVP re-plan

Commit 6556e33 (04:29, "MVP plan: specs split into MVP and deferred") re-planned all seven `tasks.md` files for the hackathon deadline of Dec 4, 2026. Every task is kept. Each file now has "## MVP (build now)" and "## Deferred (post-hackathon)" sections, and each `design.md` has a "Re-plan decisions" section.

- **MVP reason:** "Everything the Dec 4, 2026 demo needs: a real call through the real engine, safe word and callback checks, the alert and fraud report, and the dashboard to watch it."
- **Deferred reason:** "Not needed to show the demo (the demo household is seeded with SQL), so these wait until after the hackathon."
- **Decisions recorded in the design docs:**
  - `/api/voice/turn` calls the real engine through `processTurn()`, and the stub is removed.
  - One silent turn gets a reply and the call keeps listening; two silent turns in a row hang up. The count comes from `call_events`.
  - Realtime is replaced by 2-second polling.
  - Settings CRUD is deferred; the demo household is seeded with SQL.
  - Access uses one `DASHBOARD_PASSCODE` and RLS on every table with no policies. Supabase Auth, `family_members.user_id` and the read policies are deferred (see `0004_dashboard.sql`).
  - The twiml and twilio-validate unit tests and extra incoming tests (call-handling tasks 8, 9, 10) are deferred.
  - The simulator reads scenarios from the 30 fixtures and always labels its output SIMULATED. It needs `ENABLE_SIMULATOR`, a demo household and a rate limit.

## Full audit and the build failure

The full completion audit ran in a Kiro chat session and its report is saved in `docs/kiro-evidence/` (the full completion audit; the MVP re-plan report is saved there too). The fixes landed in dded36c (12:04, "Fix production build; tick finished tasks; ignore local SQL").

What the repo and history show:

- `npm run build` failed with 19 errors. `next.config.ts` had `cacheComponents: true`, and 15 API routes exported `runtime = "nodejs"` while 4 pages (calls, calls/[id], live, unlock) exported `dynamic = "force-dynamic"`. The Next.js docs in `node_modules/next/dist/docs/` (read as `AGENTS.md` requires) say Cache Components does not support the `runtime` export and removes `dynamic`.
- The fix turned off `cacheComponents` and `partialPrefetching` in `next.config.ts`, which this app does not need because every page must show fresh per-request data. No route exports were changed. The build then listed every API route and dashboard page as dynamic.
- The failure showed up only in `npm run build`, run during the audit. `vitest` and `tsc` do not run the Next.js build, so neither would report it.
- Final state at the last run: build succeeds, 46 test files, 661 tests passing plus 6 expected failures (667), `tsc --noEmit` with 0 errors.
- The same commit ticked the finished tasks: call-handling 7 and 11, data-model 5, dashboard-and-simulator 14, and added `*.local.sql` to `.gitignore`. Data-model task 5 is confirmed done: the intended MVP design is RLS on with no policies (the browser and anon role read nothing; the server uses the service role), plus a dashboard passcode checked in `proxy.ts`. Supabase Auth policies are deferred (see `0004_dashboard.sql`).

Manual checks, from `docs/`: `docs/manual-check-safe-word.md` is marked "NOT DONE" (needs a real Supabase project and the dev phone), and `docs/manual-check-simulate.md` needs a human with a browser and a screen recording. Their latest results are not recorded in the repo.

## Gemini model retired silently
- 2026-12-01: every reply on `/dev/phone` with `AI_PROVIDER=gemini` was the rules-only fallback, and the Gemini dashboard showed 0 usage. `gemini-2.5-flash` had been silently retired: it is still listed by the models API but `generateContent` returns HTTP 404 ("no longer available to new users"), so no request was ever billed. Found by direct REST calls outside the SDK (listing models succeeded; generating failed with 404 on both `v1beta` and `v1`). Switched the primary to `gemini-3.5-flash-lite` (10/10 ok, median 736 ms in a paced test) with one retry on `gemini-3.5-flash` after a fast failure (429, 503, ...), inside the 5.3 s AI hard stop and the 8 s route deadline.

## Detection eval loop
- 2026-12-01: detection was weak on naturally worded scams (an "extended warranty" caller who claimed to be with the CIA scored only MEDIUM 65 in an earlier dev-phone test). Built a measured loop: 40 new multi-turn fixtures in `tests/fixtures/eval/` (25 scams over 10 types, 15 legitimate calls including a real bank callback and a real relative who knows the safe word; 10 marked holdout and hidden during tuning) and `scripts/eval-detection.ts`, which replays all 70 fixtures through the real engine, rules-only and with Gemini, against an in-memory database. Before: rules-only 43% of scams >= MEDIUM, 38% HIGH; Gemini 98% HIGH but 7% false alarms (a real grandchild blocked as HIGH on turn 1, a real bank callback MEDIUM). Added six rule flags (card/PIN/SIN/code requests, legal threats, fees, agency names, prizes, account threats) and a scoring rubric with worked examples in the Gemini prompt. After: rules-only 100% >= MEDIUM, 95% HIGH, 0% false alarms; Gemini 100% HIGH, 0% false alarms; holdout 100% in both. The holdout is weak evidence because the same person wrote the calls and the rules. Full table: `docs/kiro-evidence/06-detection-eval.md`. Regression guard: `tests/detection-eval-fixtures.test.ts`.
## Audit fix batches (2026-11-30 to 2026-12-01)
Fixes for the full software audit (`docs/kiro-evidence/05-full-software-audit.md`): ba74811 batch 1 (a separate `twilio_number` so the dialled number is not the senior's phone, timestamps, seed, URL, retries), d417724 batch 2 (live page, callback demo, identity, simulator, status), 5b60b36 batch 3 (webhook timing, alert retry, Gemini output, startup guard), 1daa2bd and 5eb9b98 (Gemini model fallback, flash-lite primary, history cap, persona guard for household information). Tests named `audit-NN-*.test.ts` map to the issue numbers.

## Demo mode (8abfadf, 2026-12-01)
The judging site must not place real calls or texts, but the browser phone must work there.
- `DEMO_MODE=true` uses `MockTelephony` in production and relaxes only the `TWILIO_*` requirements in the startup guard. `AI_PROVIDER=mock|ollama` and `MOCK_TELEPHONY=true` are still refused; the passcode, Supabase and Gemini settings are still required. `PUBLIC_BASE_URL` stays required because the alert SMS link uses it.
- Audit item #22: `proxy.ts` no longer excludes `/dev` and `/api/dev`; the routes also check the passcode cookie themselves, so a matcher mistake cannot open them. The senior's number is masked on the page.
- Per-session limit of 30 browser-phone turns per 10 minutes protects the Gemini free quota. It lives in a table (`dev_phone_turns`, migration 0008) because serverless functions do not share memory, and it fails closed if the database is down.
- Banner on every page and a "Try a call" nav link. Four new test files; seven older tests that called the dev routes now send the passcode cookie.
Known limit: a visitor who clears cookies gets a fresh 30 turns. Fine for friendly judges; a hard cap would need a global counter.

## Talk-button fallback (8e6f17e, 2026-12-02)
The Talk button did nothing in Opera, Brave, Firefox and some Safari builds, because speech recognition is missing or never answers. Fix: a text box and Send are always there (Enter sends, same `/api/dev/phone/turn`); feature detection hides Talk with a "type instead" message; recognition errors, an empty end and an 8 second timeout reset the listening state with a short message; the transcript shows live while listening. Decision: Talk became tap-to-start, tap-to-stop, because hold-to-talk fired both the touch and the mouse event on phones and could start recognition twice. The project has no DOM test library, so the logic is in a framework-free module tested with a fake recognizer, and the input row is tested as rendered HTML. Clicking the real buttons is not tested.

## Judge-test fixes (e1f5d99, 2026-12-02)
A judge on the live site found six bugs. What the cause turned out to be:
1. **Doctor scenario ended empty.** An unknown caller is only finished after three caller turns, and the scenario had two lines, so it never completed on its own and the simulator forced it closed with outcome `unknown`. Separately, once a simulation ended, `/live` asked for the "active call" and was handed an older call that was never closed (an abandoned dev-phone session): no transcript, no score, "Screening the caller". Fixed with a third line, outcome `ended`, and a rule that an older call never replaces the one just watched. **Not reproduced:** the missing `/calls` row. In the database the app was pointed at, the doctor calls were stored and listed.
2. **Stale calls and 1518:33.** Nothing ever closed an abandoned call, so its time-wasted clock counted up for ever. Added a sweep (10 minutes quiet becomes `abandoned`, ended at its last activity), capped time wasted at the call length and `TIME_WASTER_SECONDS` + 30 s, and `npm run reset-demo`. A boundary test caught an off-by-one in my own first version (strict `<` in the query against `>=` in the check).
3. **Claimed identity "Still Waiting".** "I am still waiting" matched the name lead-in "I am" and "still" was not on the not-a-name list. Identity now comes only from explicit claims; rows already saved with a bad value are hidden at display. Three older tests had encoded the old behaviour (an AI-guessed name was always stored) and were changed on purpose.
4. **Report said "Safe word: not asked".** The report only read the attempt events; `/live` also reads the challenge line. Both now call the same function. Older stored reports are corrected when opened.
5. **Report said SYSTEM.** One shared label function now gives GHOSTLINE everywhere.
6. **Persona repeated "Did you say X? Marmalade...".** The prompt asked for a mishearing, the glasses and the cat every turn. The engine now owns the variety: it picks a different tactic each turn, tells the AI which, and replaces any reply that repeats a tactic, opening words or an exact line.

## Female voice (dc2efa0, 2026-12-02)
`/dev/phone` spoke with the OS default voice, a man on many Windows machines. A tested module picks a female English voice in a fixed order, waits for the browser to load voices (with a 1 second fallback) and caches the choice, at rate 0.9 and pitch 1.1. On the real phone line every `<Say>` now uses one constant (`Polly.Joanna-Neural`). The browser voice and the Twilio voice are different voices, and Joanna sounds young; Twilio has no "older" setting. Not listened to on a real call.

## Wrap-up (2026-12-02)
- **Scam type label.** A grandparent call (emergency story plus a family claim) was labelled "upfront fee scam". Two causes: my own new `grandchild` identity label did not match the old `grandson|daughter|...` pattern, and that pattern had no word boundaries (it would have matched "Jason"). The label logic existed twice (the report, and an unused copy in `alerts.ts`); it is now one function, `lib/scam-type.ts`, used by the report, the Calls list (new "Scam type" column) and the alert SMS ("Looks like a grandparent scam."). A test runs the real grandparent scenario lines through it.
- **README.** Rewritten for judges. It had said the callback was "press 1 for yes, 2 for no", which is backwards: the code and the spoken prompt say Press 1 = not me (denied), Press 2 = it is me (confirmed). `DEV-PHONE.md` had the same mistake and is fixed too.
- **Evidence.** `docs/kiro-evidence/README.md` indexes the six reports.
- **Hooks.** Five hooks added (see Agent hooks).
- **Secret check.** The working tree and all 35 commits on every branch were scanned for `sb_secret_`, `AQ.`, `AIza`, JWTs, Twilio SIDs, key assignments with values and real-looking `+1` numbers: nothing found. The only key-like assignments are nine test stubs of 8 to 21 characters. `.env.local` was never tracked and is ignored. The scanner is committed (`scripts/hooks/secret-scan.mjs`) and tested.

## Pre-judging fixes (2026-12-02)
Judging runs Dec 16 2026 to Jan 29 2027, so the live site has to stay up for six weeks unattended.
- **Keep-alive.** A free-tier Supabase project pauses after a week without requests. `GET /api/health` does one cheap read (a HEAD select of one row of `households`) and returns only `{"ok":true}` or 503 `{"ok":false}`; it is outside the passcode gate (the matcher excludes exactly `/api/health`, not look-alikes), is never prerendered, and remembers a good answer for 10 seconds so a burst costs one read. `.github/workflows/keepalive.yml` calls it daily and on demand, with retries, and uses no secrets. Limit worth knowing: GitHub disables scheduled workflows in a public repo after 60 days without activity, which is close to the end of judging; any push resets it.
- **Alert SMS safe-word field.** It said "Safe word: not asked" while the transcript showed "What's the family word?", because `alert-call.ts` had its own function that read only the attempt events. It now uses the one function behind `/live` and the fraud report (`safeWordResultFrom`, over `deriveSafeWord`), and says asked, correct, wrong or not asked. A property test checks that the alert, `/live` and the report agree for any sequence of events, and a test runs the real grandparent scenario and compares the SMS with what `/live` showed when the alert went out. This is the third place the same safe-word logic had been written separately (the report, then this), which is how the "not asked" bug returned.
- **Supabase MCP.** Setting it up found that `npx @supabase/mcp-server-supabase` does not start (peer dependency `@modelcontextprotocol/server` is not installed by `npx`; 0.19 to 0.21 all fail), so the config names the peer and pins 0.21.0. **It was not used.** There was no access token in the session and MCP servers load when a session starts. The schema comparison was done over the database's own REST schema description instead, read-only: 8 tables and 51 columns match migrations 0001 to 0008 and the zod schemas, nullability matches, every live row and every event payload parses, and the anon key is refused on all 8 tables. My first run reported 25 problems that were all wrong assumptions in my checker (PostgREST lists NOT NULL columns as required whatever the default), which I fixed in the checker. The check cannot see indexes, unique and CHECK constraints, RLS flags or the realtime publication; the document lists them with the SQL to run through MCP. Side finding: `scripts/check-anon-rls.mjs` predated migration 0008 and did not cover `dev_phone_turns`; it does now.
- **A near miss, caught before it shipped.** While staging this pass, `git add -A` picked up a 616 MB `tsconfig.zip` that I did not create, a snapshot of the project folder dated that evening. Its entry list included `.env.local` and `node_modules`. It was never committed: I unstaged it, and GitHub would have refused it anyway. But the secret scanner had not caught it either, because it skips binary files and cannot read inside a zip. The scanner now flags any staged archive or file over 5 MB, `*.zip` is in `.gitignore`, and a test makes a real temporary repo, stages a fake zip and checks the commit hook exits 2. The zip itself is still on disk (not mine to delete). I do not know where it came from or whether it was uploaded anywhere; if it was shared or synced, treat the keys in `.env.local` as exposed and rotate them.

## Design polish for judges (2026-12-03)
- **Public landing page at `/`.** `/` used to redirect to `/live`, and the passcode gate then bounced a first-time visitor to a bare passcode box. It is now a public page: hero, the one-line pitch, a five-step strip (Screen, Safe word, Callback to the real grandchild, Time-waster grandma, Family alert + fraud report) with icons, a "Try the live demo" button to `/unlock`, and a footer link to GitHub. The proxy matcher excludes the exact root path only (`$` in the lookahead), so `/live`, `/calls`, `/reports` and `/dev` stay gated; a test covers each, and I checked the same against the built server: `/` 200, the four gated pages 307. Next only allows certain exports from a page file, so the GitHub URL lives in `lib/links.ts`.
- **The judges' passcode line is gated.** It shows only when `DEMO_MODE` is on and the dashboard passcode is exactly the published demo one. A family's own deployment (different passcode) can never print its passcode, even if someone sets `DEMO_MODE` by mistake, and a non-demo site that happens to reuse the passcode does not show it either.
- **`/unlock`** says what Ghostline is and has a "Back to home" link.
- **`/live`.** A finished call is labelled "Last call" above the result card instead of a box saying "No active call / Showing the last call below". The empty state (never any call) is unchanged. The HIGH/LOW label is now 48px bold and the score 30px.
- **Text size and contrast.** Every `text-xs` and `text-sm` (including inside the shadcn components and the browser phone) is now 16px; buttons, inputs and badges got taller to fit. The browser phone used `zinc-500` and `zinc-600` text, which are 2.6 to 3.7:1 on its panels (AA needs 4.5:1), so it now uses `zinc-400` (5.8:1 on the darkest panel it sits on). The theme's grey label colour went from 0.708 to 0.78 lightness (5.8:1 to 7.6:1 on the muted fill, 6.9:1 to 9.0:1 on the card; it already passed AA, this adds margin), and form-field borders from 15% to 40% white, which is the difference between 1.5:1 and 3.8:1 (WCAG asks for 3:1 for the edge of a field). The contrast tests compute the ratios from `app/globals.css` itself, so a theme change cannot quietly break them. Not checked: the result in a real browser at several widths; I could only check the markup and the built server.
- **Alert SMS safe-word field** was already done in the pre-judging pass (see above); this request repeated it. Its tests, `tests/alert-safe-word.test.ts` and the grandparent case in `tests/simulate-e2e.test.ts`, still pass.
## Redesign to the mockups (docs/design/redesign)

- Landing, /live and /dev/phone rebuilt from Landing/Live/TryCall.dc.html with CSS modules copying the mockup values; /calls, /reports and /unlock share the new header, fonts and colours.
- Demo banner, the "No active call" card and the always-on debug box are gone (debug shows with `?debug=1` during a call). On /dev/phone only the conversation panel scrolls.
- Found on the way: the Tailwind Turbopack loader rule in `next.config.ts` treated `*.module.css` as global CSS, so every module class was `undefined`. The rule now skips CSS modules.
- Checked with `scripts/design-compare.mjs` (headless Chrome, 1440px, mockup vs a fixture preview behind `DESIGN_PREVIEW=true`): no layout or style differences on text elements on all three pages.

## Context7 MCP: docs check (Next.js 16, Twilio TwiML, supabase-js)

- Added the Context7 MCP server to `.kiro/settings/mcp.json` next to the read-only Supabase one (no key). It connected after a reconnect in the Kiro MCP panel.
- Kiro resolved `/vercel/next.js`, `/websites/twilio` and `/supabase/supabase-js` and queried one concept at a time, passing our pinned versions (Next.js 16.4.6, supabase-js 2.119.2).
- **Found:** our three leave-a-message TwiML responses used `<Record>` without `action`. Twilio's default action is the current document URL, so after the caller left a message, the same webhook asked them to leave one again. Unit tests only checked the verbs, so they never caught it.
- **Fixed:** one `recordThenEnd()` builder: Record with `action="/api/voice/recorded"`, then `<Hangup/>`. `/api/voice/recorded` is a new signed webhook that hangs up. Tests in `tests/twiml-record-action.test.ts`.
- **Also:** `detectSessionInUrl: false` on the server Supabase client (the supabase-js server guidance). A stale comment claimed Cache Components was on; it is off.
- **No change needed:** `proxy.ts`, `after()` in `lib/defer.ts`, `<Gather input="speech">`, the Polly `<Say>` voice, `<Dial>`, and `upsertCall`. Details are in `docs/kiro-evidence/07-mcp-docs-check.md`.
