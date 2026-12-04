# Docs check through the Context7 MCP server

Date: 2026-12-03. Scope: are the voice webhooks, TwiML builders, proxy, deferred work and database client written the way the current docs say, for the versions we pin?

## Setup

- `.kiro/settings/mcp.json` (workspace level, committed) gained a second server next to the read-only Supabase one:
  `"context7": { "command": "npx", "args": ["-y", "@upstash/context7-mcp"] }`.
  No API key, token or `env` block. `tests/mcp-config.test.ts` checks that.
- The server connected in the Kiro MCP panel after a reconnect. Kiro then used its two tools, `resolve-library-id` and `query-docs`, in this session.

## Docs pulled through Context7

| Library (Context7 ID) | Version asked for | What was queried |
| --- | --- | --- |
| Next.js (`/vercel/next.js`) | 16.4.6 (we pin 16.4.6; Context7 served the v16.4.5 docs) | `proxy.ts` convention, named `proxy` export and `config.matcher`; `after()` from `next/server` in route handlers; route handler `request.formData()`, `maxDuration`, Cache Components and `dynamic` |
| Twilio Docs (`/websites/twilio`) | latest | `<Gather input="speech">` attributes (`speechTimeout`, `speechModel`); `<Say>` with Polly voices; `<Dial>` attributes and `DialCallStatus`; `<Record>` and its default `action` |
| Supabase JS (`/supabase/supabase-js`) | asked for 2.119.2 (we pin it); Context7 has no index for that version and served current docs | server `createClient` auth options; `upsert` with `onConflict` and `ignoreDuplicates`; `maybeSingle()` |

## What was checked, and what was found

| Area | Our code | Docs say | Result |
| --- | --- | --- | --- |
| Proxy | `proxy.ts`: named `export function proxy(request: NextRequest)`, `export const config = { matcher: [...] }` | Next.js 16 renamed Middleware to Proxy: `proxy.ts` at the root with a named or default `proxy` export and an optional `config.matcher` | No change needed |
| `after()` | `lib/defer.ts` wraps `after()` and runs the work inline when there is no request scope; routes that defer alerts export `maxDuration = 30` | `after(callback)` runs after the response, for the route's max duration, even when an error is thrown | No change needed. The inline fallback covers tests and scripts, where `after()` throws |
| Route handlers | `request.formData()` for Twilio's form posts, `export const runtime = "nodejs"`, `maxDuration` | Same APIs | No change needed |
| Cache Components | A comment in `app/reports/[id]/page.tsx` said Cache Components was on | Cache Components is the `cacheComponents` flag in `next.config.ts`, and pages that export `dynamic` are not allowed with it | **Comment was wrong:** `next.config.ts` has no `cacheComponents`. Comment corrected; no behaviour change |
| `<Gather input="speech">` | `speechTimeout="auto"`, no `speechModel`, explicit absolute `action` to `/api/voice/turn`, `method="POST"` | `speechTimeout="auto"` is valid unless a `speechModel` is set (errors 13327 and 13335) | No change needed |
| `<Say>` voice | `voice="Polly.Joanna-Neural" language="en-US"` on every `<Say>` | Twilio's TTS uses Amazon Polly voice names such as `Polly.Joanna`; `Joanna-Neural` is listed as a neural voice | No change needed |
| `<Dial>` | `callerId`, `timeout` (positive integer), `action` to `/api/voice/dial-complete`, `method="POST"`, nested `<Number>` | Same attributes; `DialCallStatus` goes to the action URL | No change needed |
| **`<Record>`** | `messageTwiml`, `silenceGoodbyeTwiml` and `errorFallbackTwiml` used `<Record maxLength="120" playBeep="true"/>` with **no `action`** | Twilio's default `action` for `<Record>`, `<Gather>` and `<Pay>` is a POST to the **current document URL** | **Bug, fixed (below)** |
| Supabase client | `createClient(url, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })` | For a Node backend, turn off `autoRefreshToken`, `persistSession` and `detectSessionInUrl` | Added `detectSessionInUrl: false`. No behaviour change on the server, but it now matches the guidance |
| `upsertCall` | `.upsert(row, { onConflict: "call_sid", ignoreDuplicates: true }).select().maybeSingle()`, then re-reads the row when `data` is null | `ignoreDuplicates` sends `Prefer: resolution=ignore-duplicates`, so a conflict returns no row; `maybeSingle()` gives `null` for zero rows and an error for more than one | No change needed. The re-read is exactly what the docs require |

## The `<Record>` bug

- **What happened:** "Please leave a message after the tone" was answered by a `<Record>` with no `action`. When the caller finished, Twilio posted the recording back to the URL that had sent the TwiML.
- **Where:** that URL was `/api/voice/turn` (completed calls and two silent turns), `/api/voice/dial-complete` (the senior did not answer), or `/api/voice/incoming` and `/api/voice/hold-check` (the error fallback).
- **Effect:** each of those answers a completed or unknown call with the same leave-a-message TwiML. So the caller was asked to leave a message again, in a loop, until they hung up. On `/api/voice/turn` every pass also stored an empty caller turn.
- **Why tests missed it:** every unit test checked the verbs (`Say`, `Record`), and none followed what Twilio does after `<Record>`. Only a real Twilio call shows the loop, and the demo runs on mock telephony.

**Fix:**
- All three prompts now go through one builder, `recordThenEnd()` in `lib/twiml.ts`: `<Say>`, then `<Record action="/api/voice/recorded" method="POST" maxLength="120" playBeep="true"/>`, then `<Hangup/>`.
- `app/api/voice/recorded/route.ts` is new. It validates `X-Twilio-Signature` like every voice webhook and answers `<Hangup/>`. The recording stays in Twilio; nothing is stored or logged.
- The action URL is relative on purpose. Twilio resolves it against the webhook that returned the TwiML; an absolute URL is only required for calls created with a `twiml` parameter, which Ghostline never does.
- `<Hangup/>` after `<Record>` ends the call if Twilio skips the action.

**Tests:**
- `tests/twiml-record-action.test.ts` (new):
  - Each of the three builders records with `action="/api/voice/recorded"`, ends with `<Hangup/>`, and never points the action back at `turn`, `incoming` or `dial-complete`.
  - The route hangs up and refuses a bad signature.
  - The path is outside the passcode proxy.
- **Updated verb lists:** the tests that list response verbs now expect `Say, Record, Hangup`. They are in `voice-turn`, `voice-incoming`, `voice-hold-check`, `audit-05-deadlines` and `audit-29-31-dial`.
- **Updated count:** `twiml-voice.test.ts` counts `.say(` calls in `lib/twiml.ts` to show its scan found them. The count went from 14 to 12, because three prompts now share one helper. Its real assertion is unchanged: every `.say(` passes `GHOSTLINE_VOICE`.

## Not checked

- **Twilio account settings:** the docs check cannot see the account (the voice configured per number, whether neural voices are enabled). None of this was run against a real Twilio call in this session.
- **Supabase docs version:** Context7 served the current supabase-js docs, not 2.119.2 specifically. The APIs used here are stable across 2.x.
