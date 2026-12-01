# 04 - Completion audit (Kiro report)

**Date:** 2026-11-26, about 11:56 ET
**What happened:** after all 14 MVP build items were done, a full completion audit checked every MVP task, the end-to-end flows, safety rules and submission requirements. All tests passed and tsc was clean, but the audit ran `npm run build` and found the production build failed with 19 errors (Next.js 16 cacheComponents rejecting route segment config). Unit tests and tsc could not catch this. It was fixed the same day.

Kiro's report, verbatim:

---

**Build complete: NO.** `npm run build` fails, so the app can't be deployed to Vercel as it stands. Nothing was changed.

## 1. Commands
| Check | Result |
|---|---|
| `npx vitest run` | 46 files, 661 passed, 0 failed, 6 expected-fail |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | **FAILS** with 19 errors |
| `git status --short` | Clean, nothing uncommitted. Latest commit is `acc8238 Callback score effects tests`. |

The build uses Next.js 16.4.6 with `cacheComponents: true`, which rejects route segment config. The offending exports are `export const runtime = "nodejs"` in 15 API routes (including all `app/api/voice/*`) and `export const dynamic = "force-dynamic"` in 4 pages: `calls`, `calls/[id]`, `live` and `unlock`. They need removing, or `cacheComponents` turning off, and the pages then need a request-time data approach. The Next.js docs in `node_modules/next/dist/docs/` should say which. Vitest and tsc don't catch this.

## 2. MVP tasks
| Spec | Task | Status | Evidence |
|---|---|---|---|
| call-handling | 1-6 | DONE | Webhook routes and `lib/twiml.ts` exist and are tested. |
| call-handling | 7 | **DONE, unticked** | There is no `runTurn` stub left. `lib/conversation.ts` and `lib/turn.ts` are live. |
| call-handling | 11 | **DONE, unticked** | `tests/voice-turn.test.ts` has the silence ×2 and per-state TwiML tests. |
| data-model | 1-3 | DONE | Migrations 0001-0006, seed and `lib/db.ts` exist. |
| data-model | 5 (RLS) | **DONE, unticked** | Migration 0004 enables RLS on all 7 tables with no policies. |
| conversation-and-scoring | 1-17 | DONE | Ticked, with tests including fixtures and property tests. |
| safe-word-and-callback | 1-13, 15 | DONE | `lib/safe-word.ts`, `lib/callback.ts`, the three callback routes and tests exist. |
| time-waster | 1-14 | DONE | `time-waster-*` tests and engine tests exist. |
| time-waster | 16 | CODE DONE / MANUAL PENDING | It is marked `[~]`: a live call on the real number is still to do. |
| alerts-and-report | 1-16 | DONE | `alert-call`, `alerts-once` and `report` tests exist. |
| alerts-and-report | 17 | CODE DONE / MANUAL PENDING | `[ ]` is correct. |
| dashboard-and-simulator | 1-5, 7-9, 15-21, 25 | DONE | Pages, simulator routes and tests exist. |
| dashboard-and-simulator | 14 | **DONE, unticked** | Migration 0004 adds `is_simulated` and `is_demo`. The seed sets `is_demo`. |
| dashboard-and-simulator | 24 | CODE DONE / MANUAL PENDING | `docs/manual-check-simulate.md` exists. |

Task 17 and the real-service check on time-waster task 16 are the only ones that need real services. Task 24 needs a browser and a screen capture instead. The three stale ticks in the table, plus data-model task 5, are the mismatches. No task is ticked but not done. Every task has code.

## 3. Flows
| Flow | Result |
|---|---|
| a. Known contact | OK. `incoming` calls `isTrustedContact` and dials straight through. |
| b. Doctor | OK. `simulate-e2e` shows LOW, no alert SMS, no report. |
| c. Grandparent | Code OK. The tests cover the family claim, challenge, in-memory scan of wrong answers, denial, HIGH, persona, alerts sent once, one report and a SIMULATED prefix. The live route can't be confirmed because the build fails. |
| d. Real grandchild | OK. `simulate-e2e` shows verified, and no stored event contains the word. |
| e. CRA scam | OK by tests (`scoring-rules`, `scoring-properties`). I didn't read the case or its fixture. |
| f. Simulate button | OK. Task 24's manual check is still pending. |

## 4. Safety
- **RLS:** enabled on all 7 tables with no policies, so anon reads nothing.
- **Passcode:** `proxy.ts` fails closed and covers `/live`, `/calls`, `/reports` and `/api/*`. It excludes `/api/voice`, `/api/sms`, the dev routes and `/unlock`. All 6 voice routes call `validateTwilioRequest`.
- **Safe word:** stored as a bcrypt hash, and the redacted attempt test passes. The only safe-word logs are two fixed messages.
- **Secrets:** `.env.example` is blank apart from `TIME_WASTER_SECONDS=180` and the two `false` flags. `.env` and `.env.local` are ignored. No env file is tracked. `*.local.sql` is not in `.gitignore`.
- **Startup guard:** `instrumentation.ts` calls `assertProductionProviders`, and the dev routes use `devToolsEnabled()`. This is tested in `providers.test.ts` and `dev-gate.test.ts`.

## 5. Submission
- `.kiro` is at the repo root and not ignored. OK.
- `LICENSE` is MIT. OK.
- `README.md` is still the create-next-app default. **Missing.**
- No `KIRO_LOG.md` or `docs/kiro-evidence/`. **Missing.**

## NOT DONE, fix first
1. Fix `npm run build` (the 19 route-config errors).
2. Rewrite `README.md`: what the app is, how to run it, env vars, and how judges test it (phone number, demo safe word, Simulate button).
3. Add `KIRO_LOG.md` or `docs/kiro-evidence/`.
4. Tick the four stale tasks above.
5. Add `*.local.sql` to `.gitignore`.
6. Optional: `tsconfig.tsbuildinfo` is ignored via `*.tsbuildinfo`, so no action is needed.

## Manual checks needing real services
- Alerts-and-report 17: a real alert SMS, checklist and report print.
- Time-waster 16: a live call to the real number with `TIME_WASTER_SECONDS=30`.
- Dashboard 24: Simulate in a browser, with a screen capture.
- Run migrations 0001-0006 and the seed on real Supabase.
- Confirm Twilio signatures with the real `PUBLIC_BASE_URL`.
- Real Gemini: the 10-second reply budget.
- Callback on a teammate's verified number.

## Submission items missing
README, the Kiro evidence write-up, and a deployed URL and demo number (not verifiable here).
