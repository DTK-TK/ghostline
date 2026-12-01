# Tasks – data-model

Re-planned for the hackathon MVP due Dec 4, 2026. Every task is kept. Decisions are in design.md under "Re-plan decisions".

---

## MVP (build now)

Reason: Everything the Dec 4, 2026 demo needs: a real call through the real engine, safe word and callback checks, the alert and fraud report, and the dashboard to watch it.

- [x] **1.** Write `supabase/migrations/0001_initial_schema.sql`
  - All six tables with correct columns, types, constraints, and indexes
  - `REPLICA IDENTITY FULL` on `calls` and `call_events`
  - `ALTER PUBLICATION supabase_realtime ADD TABLE` for both tables
  - `pgcrypto` extension
  - _MVP, done: Already built._

- [x] **2.** Write `supabase/seeds/demo.sql`
  - Household: family name Sun, senior phone placeholder
  - Safe word "pumpkin" hashed with `crypt(word, gen_salt('bf', 12))`
  - Two family members read from `current_setting()` / env vars
  - One trusted contact read from `current_setting()` / env vars
  - _MVP, done: Already built._

- [x] **3.** Write `lib/db.ts`
  - `Database` interface (manual, superseded when `supabase gen types` runs)
  - Zod schemas + TypeScript row/insert types for all six tables
  - `CallStateSchema`, `RiskLevelSchema`, `CallOutcomeSchema`, `CallEventTypeSchema` enums
  - `CallEventPayloadSchema` discriminated union for per-type payload validation
  - `createAdminClient()`, `createBrowserClient()`, `adminDb()` singleton
  - Helpers: `getHouseholdByPhone`, `getHousehold`
  - Helpers: `getContactsForHousehold`, `isTrustedContact`
  - Helpers: `getFamilyMembers`, `getAlertRecipients`, `getCallbackTargets`
  - Helpers: `createCall`, `getCallBySid`, `updateCall`, `updateCallState`, `getRecentCalls`
  - Helpers: `appendEvent`, `getCallEvents`
  - Helpers: `createFraudReport`, `getFraudReport`
  - _MVP, done: Already built._

- [x] **5.** Add RLS policies (separate migration) once auth is wired up.
  - _MVP, build item 4: RLS must be on before the app is reachable on the internet._
  - _Re-plan: Decision: enable RLS on every table with NO policies, in migration 0004 (see dashboard-and-simulator task 2). The browser reads nothing directly; the server uses the service role. Policies wait for Supabase Auth._

- [x] **6.** Audit fix #1: `households.twilio_number` (text, unique).
  - Migration `0007_twilio_number.sql` adds the column and a unique index. `getHouseholdByPhone(to)` matches `twilio_number`; `senior_phone` stays the dial target. Update `HouseholdSchema`, the seed (`TWILIO_PHONE_NUMBER`, fallback `+15555550100`) and every caller (`/api/voice/incoming`, `/api/dev/phone/start`).
  - _Proof: `tests/voice-incoming.test.ts` asserts incoming looks up by the dialled number and dials `senior_phone`; `tests/db-schema.test.ts` parses `twilio_number`; `tests/migrations.test.ts` checks 0007._
  - _MVP, audit fix #1: with one column, a real call either found no household or dialled the Twilio number itself._
- [x] **7.** Audit fix #2: every `z.string().datetime()` in `lib/db.ts` becomes `z.string().datetime({ offset: true })`.
  - _Proof: `tests/db-schema.test.ts` parses a PostgREST-style `+00:00` row for households, calls, call_events and fraud_reports._
  - _MVP, audit fix #2: PostgREST returns `+00:00`, which plain `datetime()` rejects, so every real row read would throw._
- [x] **8.** Audit fix #4: make `supabase/seeds/demo.sql` re-runnable.
  - Unique keys (`households.twilio_number`, `(household_id, phone)` on contacts and family_members, in 0007) plus `ON CONFLICT` guards. Values come from `set_config` settings read with `NULLIF(..., '')`, so an empty value uses the default.
  - _Proof: `tests/migrations.test.ts` checks the seed and 0007 for the guards and the `NULLIF` reads. Running it twice on a real database is a manual check._
  - _MVP, audit fix #4: a second run created a duplicate household and broke the lookup._
---

## Deferred (post-hackathon)

Reason: Not needed to show the demo (the demo household is seeded with SQL), so these wait until after the hackathon.

- [ ] **4.** Run `supabase gen types typescript --local > lib/database.types.ts` after first
  `supabase db push` and replace the hand-written `Database` interface in `lib/db.ts`
  with an import from that file.
  - _Deferred: The hand-written Database types work; generated types are a cleanup._
