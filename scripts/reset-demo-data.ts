/**
 * scripts/reset-demo-data.ts        (npm run reset-demo)
 *
 * Empties the demo household's activity so the judging deployment starts clean:
 *   deletes   calls, their turns (call_events: transcript, flags, safe word
 *             attempts, alert_sent rows), fraud reports, the Mock Inbox messages
 *             sent to the household's family members, and every dev_phone_turns row
 *   keeps     the household, family members and contacts (and everything else)
 *
 * Only the demo household (households.is_demo = true) is touched. dev_phone_turns
 * has no household column (it is the demo's per-session turn counter), so all of
 * its rows go; nothing else uses it.
 *
 * It asks for confirmation first: you must type "reset <project ref>", and the
 * prompt shows which Supabase project and household it will empty. No numbers,
 * keys or message text are printed.
 *
 * Run:  npm run reset-demo      (reads .env.local; Node 24 runs the .ts directly)
 */
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";

/** Ids per request: keeps `in (...)` filters well inside URL limits. */
const CHUNK = 100;

export interface DemoHousehold {
  id: string;
  family_name: string;
}

export interface ResetCounts {
  calls: number;
  turns: number;
  alerts: number;
  reports: number;
  mockMessages: number;
  devPhoneTurns: number;
}

type Db = SupabaseClient;

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function fail(what: string, error: { message: string } | null): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** The demo household (oldest with is_demo = true), or null. */
export async function findDemoHousehold(db: Db): Promise<DemoHousehold | null> {
  const { data, error } = await db
    .from("households")
    .select("id, family_name")
    .eq("is_demo", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  fail("read households", error);
  return data ? { id: String(data.id), family_name: String(data.family_name) } : null;
}

async function callIds(db: Db, householdId: string): Promise<string[]> {
  const ids: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("calls")
      .select("id")
      .eq("household_id", householdId)
      .order("started_at", { ascending: true })
      .range(from, from + 999);
    fail("read calls", error);
    const rows = (data ?? []) as { id: string }[];
    ids.push(...rows.map((r) => r.id));
    if (rows.length < 1000) return ids;
  }
}

async function familyPhones(db: Db, householdId: string): Promise<string[]> {
  const { data, error } = await db.from("family_members").select("phone").eq("household_id", householdId);
  fail("read family members", error);
  return ((data ?? []) as { phone: string }[]).map((r) => r.phone).filter(Boolean);
}

async function countIn(db: Db, table: string, column: string, values: string[], extra?: [string, string]): Promise<number> {
  let total = 0;
  for (const part of chunks(values)) {
    let q = db.from(table).select("id", { count: "exact", head: true }).in(column, part);
    if (extra) q = q.eq(extra[0], extra[1]);
    const { count, error } = await q;
    fail(`count ${table}`, error);
    total += count ?? 0;
  }
  return total;
}

async function countAll(db: Db, table: string): Promise<number> {
  const { count, error } = await db.from(table).select("id", { count: "exact", head: true });
  fail(`count ${table}`, error);
  return count ?? 0;
}

/** What a reset would delete. Reads only. */
export async function planReset(db: Db, householdId: string): Promise<ResetCounts> {
  const ids = await callIds(db, householdId);
  const phones = await familyPhones(db, householdId);
  return {
    calls: ids.length,
    turns: await countIn(db, "call_events", "call_id", ids),
    alerts: await countIn(db, "call_events", "call_id", ids, ["type", "alert_sent"]),
    reports: await countIn(db, "fraud_reports", "call_id", ids),
    mockMessages: await countIn(db, "mock_messages", "to_number", phones),
    devPhoneTurns: await countAll(db, "dev_phone_turns"),
  };
}

/** Deletes the demo household's activity. Returns what the plan counted before. */
export async function resetDemoData(db: Db, householdId: string): Promise<ResetCounts> {
  const before = await planReset(db, householdId);
  const ids = await callIds(db, householdId);
  const phones = await familyPhones(db, householdId);
  // Children first (the foreign keys cascade anyway; this keeps each step small and visible).
  for (const part of chunks(ids)) {
    fail("delete fraud_reports", (await db.from("fraud_reports").delete().in("call_id", part)).error);
    fail("delete call_events", (await db.from("call_events").delete().in("call_id", part)).error);
  }
  fail("delete calls", (await db.from("calls").delete().eq("household_id", householdId)).error);
  for (const part of chunks(phones)) {
    fail("delete mock_messages", (await db.from("mock_messages").delete().in("to_number", part)).error);
  }
  fail(
    "delete dev_phone_turns",
    (await db.from("dev_phone_turns").delete().gte("created_at", "1970-01-01T00:00:00Z")).error,
  );
  return before;
}

/** The Supabase project ref: the first label of the project host. */
export function projectRef(url: string): string {
  try {
    return new URL(url).hostname.split(".")[0] ?? "";
  } catch {
    return "";
  }
}

/** The exact text the operator must type. */
export function confirmationPhrase(ref: string): string {
  return `reset ${ref}`;
}

/** True only for the exact phrase (surrounding spaces and case ignored). */
export function isConfirmed(answer: string, ref: string): boolean {
  return ref !== "" && answer.trim().toLowerCase() === confirmationPhrase(ref).toLowerCase();
}

export function describeCounts(c: ResetCounts): string[] {
  return [
    `  calls:                 ${c.calls}`,
    `  turns (call events):   ${c.turns}`,
    `  alerts sent (events):  ${c.alerts}`,
    `  fraud reports:         ${c.reports}`,
    `  mock inbox messages:   ${c.mockMessages}`,
    `  dev phone turn counts: ${c.devPhoneTurns} (all sessions)`,
  ];
}

async function main(): Promise<number> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set (use npm run reset-demo).");
    return 1;
  }
  const ref = projectRef(url);
  const db = createClient(url, key, { auth: { persistSession: false } });
  const household = await findDemoHousehold(db);
  if (!household) {
    console.error("No demo household found (households.is_demo = true). Nothing to reset.");
    return 1;
  }
  const counts = await planReset(db, household.id);
  console.log(`Supabase project: ${ref}`);
  console.log(`Demo household:   ${household.family_name} (${household.id.slice(0, 8)}...)`);
  console.log("This will delete:");
  for (const line of describeCounts(counts)) console.log(line);
  console.log("It keeps the household, family members and contacts.");
  const phrase = confirmationPhrase(ref);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Type "${phrase}" to continue: `);
  rl.close();
  if (!isConfirmed(answer, ref)) {
    console.log("Not confirmed. Nothing was deleted.");
    return 2;
  }
  await resetDemoData(db, household.id);
  const after = await planReset(db, household.id);
  console.log("Done. Remaining:");
  for (const line of describeCounts(after)) console.log(line);
  return 0;
}

// Run only when started from the command line, not when a test imports this file.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (err: unknown) => {
      console.error("Reset failed:", err instanceof Error ? err.message : "unknown error");
      process.exitCode = 1;
    },
  );
}
