<img src="docs/assets/banner.svg" alt="Ghostline: the answering machine that fights back" width="100%">

> You've reached the Sun residence. This call is screened by Ghostline. Please say your name and why you're calling.

<p align="center"><img src="docs/assets/scam-call.gif" alt="A grandparent scam call: the family member presses 1 (not me), risk jumps to HIGH 100 and the family gets an alert" width="100%"></p>

![Kiroween 2026](https://img.shields.io/badge/Kiroween_2026-262626?style=flat) ![Resurrection](https://img.shields.io/badge/Resurrection-262626?style=flat) [![MIT](https://img.shields.io/badge/MIT-262626?style=flat)](LICENSE)

# Ghostline

Ghostline resurrects the answering machine as an AI call screener that protects seniors from phone scams.

Kiroween 2026, **Resurrection** category (dead tech brought back to life). Built by a team of students with Kiro.
Live site: https://ghostline-fmcr.vercel.app | Repo: https://github.com/DTK-TK/ghostline | License: MIT

**Demo video:** https://www.youtube.com/watch?v=ba0ydR0ICoE | **Devpost:** https://devpost.com/software/ghostline-the-answering-machine-that-haunts-scammers

## Try it (judges) 

<img width="1500" height="1000" alt="The Ghostline landing page" src="https://github.com/user-attachments/assets/12b0936a-f652-40ed-82d8-453fce5b7350" />


- **Live site:** https://ghostline-fmcr.vercel.app
- **Passcode:** `ghost-demo-2026`. The landing page is public: press **Try the live demo**, then enter it. (The landing page also shows it to judges, on this demo site only.)
- **Demo safe word:** `pumpkin`

1. **Watch a scam get caught.** Go to **Live**, pick **Grandparent scam**, press **Simulate a call**. Lines arrive about every 1.5 seconds. Watch the risk score climb, the red-flag chips quote the caller's own words, Ghostline ask for the family safe word, the callback check go out to a family member (who says "that is not me"), and then Grandma start stalling the scammer.
2. **Read the fraud report.** Open **Calls**, find the call (labelled SIMULATED, scam type "grandparent scam") and press **Report**. It has the transcript, the flags and a copy-ready text block for the Canadian Anti-Fraud Centre. Nothing is ever submitted for you.
3. **See a legitimate call stay calm.** Back on **Live**, pick **Legitimate doctor's office** and simulate it. It ends **LOW**, with no scam alert and no report. The family gets one text that passes on the clinic's message.
4. **See the real grandchild get through, two ways.** Pick **Real grandchild with the safe word**: nobody answers the callback, so the grandchild says the safe word and is put through. Then pick **Real grandchild (family confirms)**: the family member presses 2 ("it's me") and the call is put through before the safe word is needed. Neither one sends an alert.
5. **Play the scammer yourself.** Press **Try a call** in the top bar. Pick the household, press **Call**, and say or type what a scammer would say. Type in the box (Enter sends), or press **Talk** in Chrome or Edge to speak. Claim to be a grandchild and Ghostline asks for the family word: the demo safe word is `pumpkin`. A callback card lets you answer as the family member (Press 1 = not me, Press 2 = it is me).

**Demo mode vs the real thing.** The judging site runs with `DEMO_MODE=true`: the header shows a DEMO tag, and alert SMS go to the family phone on the Try a call page instead of real phones. The production build runs on real Twilio phone lines: the voice webhooks are in [`app/api/voice/`](app/api/voice) (incoming, turn, callback, callback-result, hold-check, dial-complete, status), each validating `X-Twilio-Signature`. Both modes run the same conversation engine, scoring and alert code.

## See it in action

<table width="100%">
<tr>
<td width="50%" valign="top">
<img src="docs/assets/grandma-stalls.png" alt="Try a call during a grandparent scam: the caller asks for bail money in gift cards while Ghostline answers as a slow, chatty grandmother. On the family phone, Alex pressed 1 (not me), a high-risk alert arrived, and a numbered list of steps to protect the money." width="100%">
<br><sub>Grandma stalls the scammer while the family gets steps to protect the money.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/assets/fraud-report.png" alt="The fraud report for a HIGH call: red flags such as emergency_story, callback_denied, payment_method and secrecy, each with the caller's exact words, followed by the full transcript." width="100%">
<br><sub>Every HIGH call gets a fraud report: red flags, exact quotes, full transcript.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/assets/real-grandson.png" alt="Try a call from the real grandchild: Hi Grandma, it's Alex. On the family phone, Alex pressed 2 (it's me), Ghostline says Alex confirmed and puts the call through, and a green card reads Call put through to Grandma. Risk stays LOW 0." width="100%">
<br><sub>The real grandson confirms with Press 2 and is put straight through.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/assets/clinic-low-risk.png" alt="The Live page during a simulated call from Maple Clinic confirming an appointment: Low risk, score 5 of 100, no warning signs, and Ghostline takes a message." width="100%">
<br><sub>A real clinic call scores LOW. Ghostline just takes a message.</sub>
</td>
</tr>
</table>

## Team

Ghostline was built for Kiroween 2026 by **Diana Sun**, **Vishakha Panicker**, and **Ella Yan**, first-year students at the University of Waterloo.

We developed the project together in a shared Kiro workspace, so all commits were pushed from a single GitHub account. The commit history doesn't reflect who wrote what: all three of us contributed to the specs, the code and the testing.

## How it works

Every call reaches Ghostline first.

1. **Known contacts ring through.** If the caller's number is a trusted contact, the call is dialled straight to the senior. Nothing changes for them.
2. **Unknown callers are screened.** Ghostline answers: "You've reached the [family] residence. This call is screened by Ghostline. Please say your name and why you're calling." Each turn is scored by a rules layer plus one Gemini call; the higher score wins and a score never goes down on its own. LOW is 0-39, MEDIUM 40-69, HIGH 70 and up. Ghostline never accuses anyone: it says "I'm not able to connect this call."
3. **Safe word for family claims.** A caller who claims to be family ("Grandma, it's me") is asked for the family safe word. It is stored only as a bcrypt hash and is never repeated or hinted at. A cloned voice can copy a voice but not a secret. (Ghostline does not claim to detect deepfake voices.)
4. **Callback check.** Ghostline phones a family member and asks: **Press 1 if you are safe and NOT calling. Press 2 if it really is you.** Press 1 = denied, which forces HIGH. Press 2 = confirmed: Ghostline tells the caller who confirmed and puts them straight through to Grandma, with no safe word needed and no alert. A denial from any family member always wins. No answer changes nothing.
5. **Time-waster persona.** On a HIGH call, a slow, chatty grandmother keeps the scammer talking for at most 180 seconds, changing her stalling tactic every turn (mishearing, lost glasses, the cat, the kettle, spelling their name, a long story, putting the phone down), then ends politely. With the setting off, a HIGH call is blocked.
6. **Alert SMS, money-move checklist and fraud report.** On MEDIUM or HIGH each family member gets one SMS (320 characters at most, ASCII, dashboard link last) that says what kind of scam it looks like. If a payment method came up, a second SMS gives four steps to protect the money. After a HIGH call Ghostline builds a report at `/reports/[id]` for the family to file.

```mermaid
flowchart TD
    call["Incoming call"] --> known{"Known contact?"}
    known -- "yes" --> ring["Ring through to Grandma"]
    known -- "no" --> screen["Screened and scored"]
    screen --> family{"Claims to be family?"}
    family -- "yes" --> check["Safe word and callback"]
    check -- "Press 2: it is me, or correct safe word" --> through["Put through to Grandma"]
    check -- "Press 1: not me, or wrong safe word" --> high["HIGH risk"]
    family -- "no" --> level{"Risk level"}
    level -- "HIGH" --> high
    level -- "LOW" --> message["Take a message"]
    high --> grandma["Grandma time-waster"]
    grandma --> alerts["SMS alerts + fraud report"]
```

## Detection results

Measured by replaying calls through the real engine (`scripts/eval-detection.ts`, full report in [`docs/kiro-evidence/06-detection-eval.md`](docs/kiro-evidence/06-detection-eval.md)). Two modes: **rules only** (Gemini unavailable) and **with Gemini**.

Fixtures: **30 core** calls (15 scams, 15 legitimate) + **40 eval** calls written without obvious keywords (25 scams over 10 types, 15 legitimate, 10 of them a hidden holdout) = **70 calls: 40 scams and 30 legitimate**. A further **10 calls modelled on 2026 police scam warnings** (6 scams, 4 legitimate) were run separately.

| 70 calls | Scams reaching HIGH | Scams at least MEDIUM | Legitimate calls flagged |
| --- | --- | --- | --- |
| Rules only | **95% (38/40)** | 100% (40/40) | **0% (0/30)** |
| With Gemini | **100% (40/40)** | 100% (40/40) | 3% (1/30), a MEDIUM, never HIGH |

- **Before and after the tuning loop:** rules only went from 38% to 95% of scams at HIGH; Gemini went from 7% to 3% false alarms (before tuning it blocked a real grandchild as HIGH on turn 1 and flagged a real bank callback).
- **News-based 10:** 6/6 scams HIGH and 0/4 false alarms, rules only and with Gemini, after a second tuning round.
- **Known gaps:** two scams (`scam-tech-3`, `eval-scam-romance-1`) reach only MEDIUM on rules alone; Gemini scores both HIGH. A test keeps them at MEDIUM or above.
- **Read the caveats.** One person wrote the calls and the rules, so a 100% holdout does not prove the rules generalise. The set is small and now saturated. Gemini is not fully deterministic (a repeat run can differ by a fixture). There is no blind set yet. The doc says all of this in more detail.
- A rules-only version of this check runs in the test suite (`tests/detection-eval-fixtures.test.ts`), so a rule change that drops a scam below HIGH fails the build.

Heard a scam Ghostline should catch? [Report a scam script](../../issues/new?template=missed-scam.yml). Reports become new test calls in the eval.

## How we used Kiro

Everything below is in this repo. The honest history, with commits and what went wrong, is in [`KIRO_LOG.md`](KIRO_LOG.md). The reports from Kiro sessions are saved, verbatim, in [`docs/kiro-evidence/`](docs/kiro-evidence/README.md).

**Specs** ([`.kiro/specs/`](.kiro/specs), each with requirements, design and tasks; five also keep Kiro's `tasks.meta.json`). We vibe-coded first, then a Kiro review found five features had no spec and the safe word was not wired to any live route. We wrote the specs from the code and let them drive the fixes. Each task has a "Proof:" line naming the test that shows it works.

| Spec | Covers |
| --- | --- |
| `data-model` | Supabase schema, households, contacts, calls, events, reports, the demo seed |
| `call-handling` | Twilio voice webhooks, signature validation, call state machine, TwiML |
| `conversation-and-scoring` | The screening conversation, rules plus Gemini scoring, score combination |
| `safe-word-and-callback` | The safe word challenge and the callback to a family member |
| `time-waster` | The grandmother persona, the 180 second cap, block when disabled |
| `alerts-and-report` | Alert SMS, money-move checklist, fraud report and CAFC text |
| `dashboard-and-simulator` | Live, Calls, the Simulate button, demo mode and the browser phone |

**Steering docs** ([`.kiro/steering/`](.kiro/steering)) loaded into every session, so the rules held across hundreds of edits:

| File | What it enforces |
| --- | --- |
| `product.md` | What Ghostline is and for whom. Never promise deepfake detection: the safe word is the defence. |
| `tech.md` | The stack, Twilio signature validation on every webhook, Gemini with zod, state in the database not memory, replies within 10 seconds, all services through `lib/providers`. |
| `structure.md` | Where files go, one function per file, no business logic in route files. |
| `privacy.md` | Every call announces it is screened, safe word only as a bcrypt hash, no keys or full numbers in logs, reports never auto-submitted, demo data uses fake numbers. |
| `voice-persona.md` | The fixed opening line, short kind sentences, never accuse a caller, never reveal the safe word, the persona and its 3 minute cap. |
| `scam-rules.md` (loads with `lib/scoring/**`) | The red-flag table, weights and bands. A test checks it matches the code. |
| `ui.md` (loads with `app/**/*.tsx`) | Dark theme, risk always shown with colour and a text label, 16px text. |

`AGENTS.md` also tells the agent to read the Next.js 16 docs in `node_modules` before writing code, which is how we found and fixed a production build failure.

**Agent hooks** ([`.kiro/hooks/`](.kiro/hooks)). Run by hand with the npm scripts shown.

| Hook | Trigger | What it does |
| --- | --- | --- |
| `detection-eval-on-scoring-save` | save in `lib/scoring/` | Replays all 70 fixtures rules-only (`npm run check:detection`). Every scam must stay HIGH. Fails loudly and names the scam. |
| `persona-tests-on-save` | save of the time-waster, persona tactics, persona prompt or reply guard | Runs the persona and reply-guard tests (`npm run check:persona`). |
| `sms-safety-on-save` | save in alerts, alert-call, sms-text or scam-type | Runs the SMS tests: ASCII, at most 320 characters, link last and never cut (`npm run check:sms`). |
| `secret-scan-before-commit` | before any shell command | If the command is `git commit` or `git push`, scans the staged changes and **blocks** it (exit 2) on a secret: `sb_secret_`, `AQ.`, `AIza`, JWT `eyJ...`, Twilio SIDs, `GEMINI_API_KEY` / `SUPABASE_SERVICE_ROLE_KEY` / `TWILIO_AUTH_TOKEN` values, a `+1` number outside 555, a staged archive (`.zip`, `.tar`, ...) or any file over 5 MB (they cannot be scanned and can hold `.env.local`). Never prints the value (`npm run scan-secrets`). |
| `secret-scan-on-save` | save of any file | Scans that file for the same things. A save cannot be blocked, so the commit hook is the one that stops a leak. |

The first three are agent prompts that tell Kiro to run the check and report failure loudly. The two secret scans are commands. All of them call scripts in `scripts/hooks/` that the tests exercise (`tests/kiro-hooks-and-secret-scan.test.ts`). `npm run scan-secrets:tracked` and `npm run scan-secrets:history` check every tracked file and every commit.

**MCP.** Two MCP servers are configured for this workspace in [`.kiro/settings/mcp.json`](.kiro/settings/mcp.json). Neither one has a secret in the file:

- **Context7** (`npx -y @upstash/context7-mcp`, no key). It gives Kiro the current docs for the exact versions we pin, instead of what the model remembers. Kiro pulled the Next.js 16.4 docs (proxy, `after()`, route handlers), Twilio's TwiML reference (`<Gather>`, `<Say>`, `<Dial>`, `<Record>`) and supabase-js, and checked our voice webhooks, TwiML builders, proxy, deferred work and database client against them. It found one real bug: our "leave a message" `<Record>` had no `action`, and Twilio's default posts back to the same webhook, which asked for a message again, in a loop. That is fixed and tested. The full check is in [`docs/kiro-evidence/07-mcp-docs-check.md`](docs/kiro-evidence/07-mcp-docs-check.md).
- **Supabase, read-only**, described below.
**MCP: Supabase, read-only** ([`.kiro/settings/mcp.json`](.kiro/settings/mcp.json)). The official Supabase MCP server is configured so Kiro can look at the live database while it works: `--read-only`, only the `database` tools, scoped to one project, every query shown for approval (`autoApprove` is empty). The access token comes from the `SUPABASE_ACCESS_TOKEN` environment variable and is never in the repo: the secret scanner recognises `sbp_` tokens and a test (`tests/mcp-config.test.ts`) fails if one is pasted in. The purpose is to check the live schema against `supabase/migrations/` and the zod schemas in `lib/db.ts` (the check below covered 0001-0008; 0009 was added later). What actually happened, in [`docs/kiro-evidence/07-mcp-schema-check.md`](docs/kiro-evidence/07-mcp-schema-check.md):
- Setting it up found that `npx @supabase/mcp-server-supabase` does not start on its own (a peer dependency is not installed), so the config names it explicitly and pins the version.
- No token was available in that session, and Kiro loads MCP servers at session start, so **the comparison was not run through MCP**. It was run over the database's own REST schema description (read-only): all 8 tables and 51 columns match the migrations and the zod schemas, nullability matches, every live row parses, and the anon key is refused on every table. That route cannot see indexes, unique and CHECK constraints, RLS flags or the realtime publication, so the document lists them, with the SQL and the prompt to run through MCP once a token is set. The most important one is the unique index that makes alerts send at most once.

**Eval-driven iteration loop.** We measured before changing anything: 70 fixtures, rules-only and Gemini, with a hidden holdout. The first run found rules-only caught 38% of scams at HIGH and Gemini blocked a real grandchild on turn 1. We added rules and a scoring rubric, re-measured, and kept the holdout unseen while tuning. A later news-based round and a repeat-run check on one flaky false alarm are written up, including where the evidence is weak.

**Audits.** Kiro sessions produced six saved reports, and two more documents record the MCP checks (the Supabase schema check and the Context7 docs check): a spec review, a codebase inventory, an MVP re-plan, a completion audit (which caught a production build that failed with 19 errors while every test passed), a 12-section full software audit (which found the senior's number was used both to look up the household and to dial), and the detection eval. After the judging site went live we fixed what a judge found: the doctor scenario, stale in-progress calls, a bogus claimed identity, the report's safe word and speaker labels, repeating persona lines, and the scam label. Every fix has a test.

## Tech stack
- Next.js 16.4.6 (App Router), React 19, TypeScript, on Vercel. API routes are the backend.
- Twilio Programmable Voice (TwiML `<Gather input="speech">`, `<Say>`, `<Dial>`) and REST for outbound calls and SMS. Every `<Say>` uses one shared female voice (`Polly.Joanna-Neural`).
- Google Gemini through `@google/genai`: `gemini-3.5-flash-lite` with one retry on `gemini-3.5-flash`, JSON output validated with zod.
- Supabase Postgres. Conversation state lives in the database keyed by Twilio CallSid. Row level security is on for every table with no policies.
- Tailwind CSS 4 and shadcn/ui components, dark theme, Inter and JetBrains Mono. The landing, Live and Try a call pages follow the mockups in `docs/design/redesign/` through CSS modules (12-15px labels there, as designed); every other page keeps text at 16px or more. Grey labels meet WCAG AA (4.5:1); `tests/ui-accessibility.test.ts` computes the contrast from the real theme tokens.
- Tests: vitest and fast-check (property-based tests).
- All external services go through `lib/providers`, which has mocks for telephony and AI. Production refuses to start with a mock AI provider.

## Run locally
Requirements: Node.js 20 or newer, npm, a Supabase project (free tier is fine). Twilio and Gemini are optional for a local trial.

1. Install:
   ```bash
   npm install
   ```
2. Create your env file, then fill in the values:
   ```bash
   cp .env.example .env.local
   ```
   `.env.local` is gitignored. Never commit it. The variables:

   | Variable | What it is |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Your Supabase project URL and anon key. The anon key reads nothing (RLS, no policies). |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key. Server only. |
   | `GEMINI_API_KEY` | Google Gemini API key. Not needed with `AI_PROVIDER=mock`. |
   | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Twilio credentials and number. Not needed with `MOCK_TELEPHONY=true`, or in production with `DEMO_MODE=true`. |
   | `PUBLIC_BASE_URL` | Public URL of the app (used in Twilio redirects and the SMS dashboard link). |
   | `DASHBOARD_PASSCODE` | Passcode for the dashboard. Required: the dashboard stays closed without it. |
   | `ENABLE_SIMULATOR` | `true` enables the Simulate a call button. |
   | `SIMULATOR_SAFE_WORD` | The safe word the simulator's scripted grandchild says. A demo value only. |
   | `DEMO_MODE` | `true` for the judging deployment (see Demo mode). |
   | `MOCK_TELEPHONY`, `AI_PROVIDER` | Local only. `MOCK_TELEPHONY=true` skips Twilio; `AI_PROVIDER=mock` or `ollama` skips Gemini. Production refuses both. |
   | `ENABLE_DEV_TOOLS` | `true` enables the browser phone outside local development (never in production; use `DEMO_MODE`). |
   | `TIME_WASTER_SECONDS` | Persona limit. Default and maximum 180. |

   A no-Twilio, no-Gemini trial: set `MOCK_TELEPHONY=true`, `AI_PROVIDER=mock`, `ENABLE_SIMULATOR=true`.
3. In the Supabase **SQL editor**, run the migrations in order:
   ```
   supabase/migrations/0001_initial_schema.sql
   supabase/migrations/0002_mock_messages.sql
   supabase/migrations/0003_call_evidence.sql
   supabase/migrations/0004_dashboard.sql
   supabase/migrations/0005_alert_unique.sql
   supabase/migrations/0006_fraud_report_unique.sql
   supabase/migrations/0007_twilio_number.sql
   supabase/migrations/0008_dev_phone_turns.sql
   supabase/migrations/0009_mock_connected_call.sql
   ```
4. Load the demo household by running `supabase/seeds/demo.sql` (household "Sun", two family members who get alerts, one trusted contact, a bcrypt-hashed demo safe word). It is safe to run twice. Unset values fall back to fake 555 numbers; use only teammates' verified numbers if you set real ones.
5. Start the app:
   ```bash
   npm run dev
   ```
   Open http://localhost:3000, enter your `DASHBOARD_PASSCODE`, and use **Live** to simulate a call, or **/dev/phone** to play the caller.
6. To take real calls, point your Twilio number's voice webhook at `POST <PUBLIC_BASE_URL>/api/voice/incoming` and its status callback at `<PUBLIC_BASE_URL>/api/voice/status`.

Check it works:
```bash
npm test               # vitest
npx tsc --noEmit       # type check
npm run build          # production build
```
Last run (2026-12-04): 98 test files, 1,697 tests passing plus 2 expected failures (documented known gaps, run with `it.fails`) and 1 skipped. Type check: 0 errors. `npm run build` succeeds.

### Reset the demo data

```bash
npm run reset-demo
```
Deletes the demo household's calls, turns (call events), fraud reports, alert rows and family-phone messages (`mock_messages`), and every `dev_phone_turns` row (that table has no household column). It keeps the household, family members and contacts. It reads `.env.local`, shows which Supabase project it will empty and the counts, and only continues if you type `reset <project ref>`. Run it before a judging session.

## Demo mode

`DEMO_MODE=true` makes a production deployment a safe public demo:
- Telephony is simulated (`MockTelephony`): no real calls or SMS. Alert and message SMS, callback calls and put-through calls go to `mock_messages` and show on the family phone on the Try a call page.
- `/dev/phone` and `/api/dev/phone/*` are enabled, but only for visitors holding the dashboard passcode cookie (this check applies in every mode). The senior's number is masked.
- The header shows a **DEMO** tag and a **Try a call** link.
- `POST /api/dev/phone/turn` allows 30 turns per session per 10 minutes (HTTP 429 after), to protect the Gemini free quota. The simulator allows one run per 30 seconds and 50 a day.
- The startup guard still refuses `AI_PROVIDER=mock` or `ollama` and `MOCK_TELEPHONY=true`, and still requires the passcode, Supabase and Gemini settings. Only the `TWILIO_*` variables become optional.

**Keep-alive.** `.github/workflows/keepalive.yml` calls `GET /api/health` once a day (and on demand from the Actions tab). The endpoint does one cheap read of `households`, needs no passcode and returns only `{"ok":true}` (or 503 `{"ok":false}`), so the free-tier Supabase project does not pause. GitHub turns off scheduled workflows in a public repo after 60 days without activity; any push resets that.

Abandoned calls close themselves: a call with no activity for 10 minutes becomes outcome `abandoned` (there is no cron; the sweep runs when `/calls`, `/api/live` or a call finish is handled). "Scammer time wasted" never exceeds the real call length or `TIME_WASTER_SECONDS` + 30 seconds.

## Project documents

- [`KIRO_LOG.md`](KIRO_LOG.md): how we used Kiro, with commits, decisions and the bugs it found.
- [`docs/kiro-evidence/`](docs/kiro-evidence/README.md): the saved Kiro reports, the detection eval and the two MCP checks (schema and docs).
- [`.kiro/specs/`](.kiro/specs), [`.kiro/steering/`](.kiro/steering), [`.kiro/hooks/`](.kiro/hooks).
- [`DEV-PHONE.md`](DEV-PHONE.md): the browser phone.

## License

MIT. See [`LICENSE`](LICENSE).

<p align="center"><em>Beep. End of messages.</em></p>
