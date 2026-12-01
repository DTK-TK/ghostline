/**
 * scripts/eval/memory-db.ts
 *
 * In-memory stand-in for lib/db.ts, used only by scripts/eval-detection.ts.
 * tsconfig.eval.json maps "@/lib/db" to this file, so the real engine
 * (processTurn -> engine -> scoring -> Gemini) runs unchanged while every read
 * and write stays in this process.
 *
 * Safety: adminDb() throws, so nothing can reach Supabase. There are no alert
 * recipients and no callback targets, so no SMS or phone call is attempted.
 * Schemas and types come from the real module.
 */
export * from "../../lib/db";
import { randomUUID } from "node:crypto";
import type {
  CallEventInsert,
  CallEventRow,
  CallInsert,
  CallRow,
  FamilyMemberRow,
  FraudReportInsert,
  FraudReportRow,
  HouseholdRow,
} from "../../lib/db";

interface Store {
  household: HouseholdRow | null;
  calls: CallRow[];
  events: CallEventRow[];
  reports: FraudReportRow[];
  /** Monotonic clock for created_at, so events always sort in write order. */
  tick: number;
}

export const memory: Store = { household: null, calls: [], events: [], reports: [], tick: 0 };

function now(): string {
  memory.tick = Math.max(memory.tick + 1, Date.now());
  return new Date(memory.tick).toISOString();
}

/** Clears calls, events and reports; keeps the household. */
export function resetMemory(): void {
  memory.calls = [];
  memory.events = [];
  memory.reports = [];
}

export function seedHousehold(h: HouseholdRow): void {
  memory.household = h;
}

export function adminDb(): never {
  throw new Error("eval: the database is in memory; adminDb() must not be reached");
}

export async function getHousehold(id: string): Promise<HouseholdRow | null> {
  return memory.household && memory.household.id === id ? { ...memory.household } : null;
}

export async function getHouseholdByPhone(): Promise<HouseholdRow | null> {
  return memory.household ? { ...memory.household } : null;
}

export async function isTrustedContact(): Promise<boolean> {
  return false;
}

export async function getAlertRecipients(): Promise<FamilyMemberRow[]> {
  return [];
}

export async function getCallbackTargets(): Promise<FamilyMemberRow[]> {
  return [];
}

export async function createCall(insert: CallInsert): Promise<CallRow> {
  const row: CallRow = {
    id: randomUUID(),
    started_at: now(),
    claimed_identity: null,
    risk_score: null,
    risk_level: null,
    outcome: null,
    ended_at: null,
    summary: null,
    is_simulated: false,
    requested_amount: null,
    payment_method: null,
    state: "screening",
    ...(insert as Partial<CallRow>),
  } as CallRow;
  memory.calls.push(row);
  return { ...row };
}

export const upsertCall = createCall;

export async function getCallBySid(callSid: string): Promise<CallRow | null> {
  const r = memory.calls.find((c) => c.call_sid === callSid);
  return r ? { ...r } : null;
}

export async function getCallById(id: string): Promise<CallRow | null> {
  const r = memory.calls.find((c) => c.id === id);
  return r ? { ...r } : null;
}

export async function updateCall(callSid: string, patch: Partial<CallInsert>): Promise<CallRow> {
  const r = memory.calls.find((c) => c.call_sid === callSid);
  if (!r) throw new Error("eval: call not found");
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) (r as Record<string, unknown>)[k] = v;
  return { ...r };
}

export async function appendEvent(insert: CallEventInsert): Promise<CallEventRow> {
  const row = { id: randomUUID(), created_at: now(), ...insert } as CallEventRow;
  memory.events.push(row);
  return row;
}

export async function claimAlertEvent(insert: CallEventInsert): Promise<boolean> {
  await appendEvent(insert);
  return true;
}

export async function setAlertStatus(): Promise<void> {}

export async function getCallEvents(callId: string): Promise<CallEventRow[]> {
  return memory.events.filter((e) => e.call_id === callId);
}

export async function getFraudReport(callId: string): Promise<FraudReportRow | null> {
  return memory.reports.find((r) => r.call_id === callId) ?? null;
}

export async function createFraudReport(insert: FraudReportInsert): Promise<FraudReportRow> {
  const row = { id: randomUUID(), created_at: now(), ...insert } as FraudReportRow;
  memory.reports.push(row);
  return row;
}

export async function updateFraudReport(callId: string, patch: { report: Record<string, unknown> }): Promise<FraudReportRow> {
  const r = memory.reports.find((x) => x.call_id === callId);
  if (!r) throw new Error("eval: report not found");
  r.report = patch.report;
  return r;
}
