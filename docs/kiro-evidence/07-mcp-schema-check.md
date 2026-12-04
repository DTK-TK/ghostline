# 07 - MCP schema check

Date: 2026-12-02. Scope: does the live Supabase database match `supabase/migrations/0001` to `0008` and the zod schemas in `lib/db.ts`?

## Read this first: what ran through MCP and what did not

- **Set up: yes.** The Supabase MCP server is configured in [`.kiro/settings/mcp.json`](../../.kiro/settings/mcp.json): read-only, limited to the `database` tools, scoped to one project, token taken from the `SUPABASE_ACCESS_TOKEN` environment variable. No token is in the file.
- **Used through MCP: no.** This session had no Supabase access token (`SUPABASE_ACCESS_TOKEN` was not set), and Kiro loads MCP servers when a session starts, so the tools were not available to the session that wrote the config. I could not do that part honestly, and I did not pretend to.
- **What I did instead.** I compared the same things through a different, narrower channel: the live database's own schema description (the OpenAPI document PostgREST publishes at `/rest/v1/`, read with the service role key, GET only), plus read-only row reads. It sees tables, columns, types, NOT NULL, primary and foreign keys, and the data. It cannot see indexes, unique constraints, CHECK constraints, RLS flags, policies or the realtime publication. Those are listed below, with the SQL to run through MCP once a token is set.

## Setting up the server found a real problem

`npx -y @supabase/mcp-server-supabase@latest` (0.21.0 today) does not start. It needs `@modelcontextprotocol/server` as a peer dependency and `npx` does not install it:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package '@modelcontextprotocol/server'
```

0.20.0 and 0.19.0 fail the same way. Naming the peer explicitly fixes it, so the config uses:

```
npx -y -p @modelcontextprotocol/server@2 -p @supabase/mcp-server-supabase@0.21.0 mcp-server-supabase \
    --read-only --project-ref=<ref> --features=database
```

I ran exactly that command line without a token. It was accepted and stopped only with "Please provide a personal access token (PAT) ... or set the SUPABASE_ACCESS_TOKEN environment variable", so the flags are right and the token is the only missing piece. The version is pinned (not `@latest`) so a new release cannot change what a judge's session runs. `--read-only` blocks writes; `--features=database` leaves out account, storage, functions and the other tool groups; `autoApprove` is empty, so every query is shown for approval.

Not verified: that Kiro expands `${SUPABASE_ACCESS_TOKEN}` inside `mcp.json` the way its documentation describes. If the tools show "token missing" after you set the variable, put the token in your user-level `~/.kiro/settings/mcp.json` instead; never in this repo's file.

## Result: no differences found in what could be checked

| Check | Result |
| --- | --- |
| Live tables vs the 8 tables the migrations create | The same 8: `households`, `contacts`, `family_members`, `calls`, `call_events`, `fraud_reports`, `mock_messages`, `dev_phone_turns`. Nothing missing, nothing extra. |
| Live columns vs the migrations (including the `ALTER ... ADD COLUMN` ones in 0003, 0004, 0007) | All 51 columns present with the same names, none extra. |
| Column types | Match. (`calls.risk_score` is reported as `int32`, which is `integer`.) |
| NOT NULL | Match on every column. |
| Primary keys and foreign keys | All seen live: `id` on every table, and the 5 foreign keys (`contacts`, `family_members`, `calls` to `households`; `call_events`, `fraud_reports` to `calls`). |
| Defaults | Match, except the `jsonb` defaults `'{}'` (`call_events.payload`, `fraud_reports.report`): PostgREST does not publish those, so this is inconclusive rather than a finding. |
| `lib/db.ts` zod schemas vs live columns | `HouseholdSchema`, `ContactSchema`, `FamilyMemberSchema`, `CallSchema`, `CallEventSchema`, `FraudReportSchema`: every live column is in its schema and every schema key is a live column. |
| zod nullability vs NOT NULL | Match on every field (nullable in zod exactly where the column allows null). |
| Every live row parsed with the zod schemas | 0 failures. Checked: 1 household, 1 contact, 2 family members, 4 calls, 56 call events, 2 fraud reports. |
| Every live `call_events.payload` against `CallEventPayloadSchema` | 0 failures; `payload.type` always equals the row's `type`. |
| `mock_messages.kind` | Only `sms` and `callback_call`, as the CHECK in 0002 allows. |
| Anon key (the browser key) | Refused on all 8 tables (`42501` permission denied), and an anon insert into `mock_messages` is refused. Run it again with `node --env-file=.env.local scripts/check-anon-rls.mjs`. |
| Rows an index would have prevented | None: 0 duplicate `calls.call_sid`, 0 duplicate `fraud_reports.call_id`, 0 duplicate `(household, phone)` in `contacts` and `family_members`, 0 duplicate `twilio_number`, 0 duplicate alerts per `(call, alert_type, recipient_id)` among 10 alert events. **Weak evidence:** the database was recently emptied, so there are few rows, and a missing index looks the same until two writes race. It does not replace looking at the indexes. |

The counts changed while I was checking (a new call and new events appeared between two runs), so this project is in active use. That points to it being the one behind the live site, but I cannot prove that from here. **Confirm that the `--project-ref` in `mcp.json` is the project in the Vercel environment variable `NEXT_PUBLIC_SUPABASE_URL`.**

### The checker was wrong before the database was

My first run listed 25 "problems". Every one was my checker's wrong assumption, not a database fault: PostgREST puts a column in `required` when it is NOT NULL regardless of any default (I had assumed "NOT NULL and no default"), and it prints integers as `int32` and omits `jsonb` defaults. I corrected the checker and re-ran: 0 problems. The throwaway script is not committed; the method is described above.

## Observations (not bugs)

- **`state`, `risk_level`, `outcome` and `call_events.type` are plain `text`** with no CHECK constraint. The zod enums are the only guard, and they reject an unexpected value only on read. This is why adding the outcomes `ended` and `abandoned` needed no migration, and the live rows that use them (1 each) parse cleanly. The cost: a typo written by code is accepted by the database and only fails later when read. A CHECK constraint would catch it at write time. Not changed: the schema is live and judging is near.
- **`0001` adds `calls` and `call_events` to the `supabase_realtime` publication and sets `REPLICA IDENTITY FULL`.** The app moved to 2-second polling, so these are leftovers. Harmless; not checkable by REST.
- **`list_migrations` will probably be empty.** The migrations were run by hand in the SQL editor, not with the Supabase CLI, so the history table the tool reads has no record of them. Compare the schema, not the history.
- **`scripts/check-anon-rls.mjs` did not cover `dev_phone_turns`** (it predates migration 0008). It does now; the table passes.

## Still to verify through MCP (needs the token)

What migrations 0001 to 0008 promise and REST cannot show:

| Kind | Expected |
| --- | --- |
| UNIQUE | `calls.call_sid`; `call_events_alert_once` (partial unique on `call_id, payload->>'alert_type', payload->>'recipient_id'` where `type = 'alert_sent'`); `fraud_reports_call_id_unique`; `households_twilio_number_unique`; `contacts_household_phone_unique`; `family_members_household_phone_unique` |
| CHECK | `calls.risk_score` between 0 and 100; `mock_messages.kind` in (`sms`, `callback_call`) |
| Indexes | `contacts_household_id_idx`, `contacts_phone_idx`, `family_members_household_id_idx`, `calls_household_id_idx`, `calls_call_sid_idx`, `calls_started_at_idx`, `call_events_call_id_idx`, `call_events_type_idx`, `call_events_created_at_idx`, `fraud_reports_call_id_idx`, `mock_messages_created_at_idx`, `mock_messages_kind_idx`, `dev_phone_turns_session_created_idx` |
| RLS | enabled on all 8 tables, no policies |
| Realtime | `calls` and `call_events` in `supabase_realtime`, `REPLICA IDENTITY FULL` on both |

The one that matters most is `call_events_alert_once`: the "alert at most once" guarantee depends on it. Run these with `execute_sql` (read-only):

```sql
select tablename, rowsecurity from pg_tables where schemaname = 'public' order by 1;
select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2;
select conrelid::regclass as tbl, conname, contype, pg_get_constraintdef(oid) as def
  from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2;
select * from pg_policies where schemaname = 'public';
select * from pg_publication_tables where pubname = 'supabase_realtime';
select c.relname, c.relreplident from pg_class c
  where c.relnamespace = 'public'::regnamespace and c.relname in ('calls', 'call_events');
```

or give Kiro this prompt once the token is set: "Using the supabase MCP server (read-only), list the tables, indexes, constraints, RLS flags, policies and realtime publication of the public schema, and compare them with supabase/migrations 0001 to 0008. Report every difference."

## To turn it on

1. In the Supabase dashboard, account menu, **Access Tokens**, create a personal access token (it starts with `sbp_`).
2. Set it as a user environment variable, outside the repo: `setx SUPABASE_ACCESS_TOKEN "sbp_..."` (Windows) or in your shell profile.
3. Restart Kiro. The `supabase` server appears under MCP servers; run the prompt above.
4. The secret scanner (`npm run scan-secrets`) now recognises `sbp_` tokens, and `tests/mcp-config.test.ts` fails if one is ever pasted into `mcp.json`.
