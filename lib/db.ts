/**
 * lib/db.ts
 *
 * Supabase client + typed helpers for every table in the Ghostline schema.
 *
 * Server-side code (API routes, server components) uses `adminDb` with the
 * service role key. Browser code uses `browserDb` with the anon key.
 *
 * Row types are derived from Zod schemas so the same shapes validate both
 * runtime API responses and TypeScript call sites.
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

// ---------------------------------------------------------------------------
// Database type (manual until `supabase gen types` runs)
// ---------------------------------------------------------------------------

export type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/**
 * Hand-written Database interface for SupabaseClient<Database> generics.
 * Replace with the output of `supabase gen types typescript --local` once the
 * migration has been applied and the Supabase CLI is available.
 *
 * Declared after the Zod-derived row/insert types at the bottom of this file.
 * TypeScript resolves `type` alias forward-references lazily, so this compiles
 * correctly even though the referenced types appear below.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = any;

// ---------------------------------------------------------------------------
// Zod schemas – single source of truth for row shapes
// ---------------------------------------------------------------------------

// ---- households -----------------------------------------------------------

export const HouseholdSchema = z.object({
  id: z.uuid(),
  family_name: z.string(),
  /** The real phone that rings when a call is put through. Never the Twilio number. */
  senior_phone: z.string(),
  /** The Ghostline (Twilio) number callers dial. Unique. Used to find the household. */
  twilio_number: z.string().nullable().default(null),
  safe_word_hash: z.string(),
  time_waster_enabled: z.boolean(),
  is_demo: z.boolean().default(false),
  created_at: z.string().datetime({ offset: true }),
});

export const HouseholdInsertSchema = HouseholdSchema.omit({ id: true, created_at: true }).extend({
  twilio_number: z.string().nullable().optional(),
  time_waster_enabled: z.boolean().optional(),
  is_demo: z.boolean().optional(),
});

export type HouseholdRow = z.infer<typeof HouseholdSchema>;
export type HouseholdInsert = z.infer<typeof HouseholdInsertSchema>;

// ---- contacts -------------------------------------------------------------

export const ContactSchema = z.object({
  id: z.uuid(),
  household_id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  relationship: z.string(),
});

export const ContactInsertSchema = ContactSchema.omit({ id: true });

export type ContactRow = z.infer<typeof ContactSchema>;
export type ContactInsert = z.infer<typeof ContactInsertSchema>;

// ---- family_members -------------------------------------------------------

export const FamilyMemberSchema = z.object({
  id: z.uuid(),
  household_id: z.uuid(),
  name: z.string(),
  phone: z.string(),
  gets_alerts: z.boolean(),
  is_callback_target: z.boolean(),
});

export const FamilyMemberInsertSchema = FamilyMemberSchema.omit({ id: true }).extend({
  gets_alerts: z.boolean().optional(),
  is_callback_target: z.boolean().optional(),
});

export type FamilyMemberRow = z.infer<typeof FamilyMemberSchema>;
export type FamilyMemberInsert = z.infer<typeof FamilyMemberInsertSchema>;

// ---- calls ----------------------------------------------------------------

export const CallStateSchema = z.enum([
  "initiated",
  "screening",
  "verified",
  "transferring",
  // Put through after the family member confirmed the callback (press 2).
  "connected",
  "scam_blocked",
  "time_wasted",
  "completed",
  "failed",
]);

export const RiskLevelSchema = z.enum(["low", "medium", "high", "critical"]);

export const CallOutcomeSchema = z.enum([
  "transferred",
  // The callback confirmed it was really the family member: put through.
  "connected",
  "blocked",
  "dropped",
  "time_wasted",
  "unknown",
  // A normal call that finished with no decision to connect or block (a message was taken).
  "ended",
  // No activity for 10 minutes: closed by lib/sweep-stale-calls.ts.
  "abandoned",
]);

export type CallState = z.infer<typeof CallStateSchema>;
export type RiskLevel = z.infer<typeof RiskLevelSchema>;
export type CallOutcome = z.infer<typeof CallOutcomeSchema>;

export const CallSchema = z.object({
  id: z.uuid(),
  household_id: z.uuid(),
  call_sid: z.string(),
  from_number: z.string(),
  claimed_identity: z.string().nullable(),
  state: CallStateSchema,
  risk_score: z.number().int().min(0).max(100).nullable(),
  risk_level: RiskLevelSchema.nullable(),
  outcome: CallOutcomeSchema.nullable(),
  started_at: z.string().datetime({ offset: true }),
  ended_at: z.string().datetime({ offset: true }).nullable(),
  summary: z.string().nullable(),
  is_simulated: z.boolean().default(false),
  requested_amount: z.string().nullable().default(null),
  payment_method: z.string().nullable().default(null),
});

export const CallInsertSchema = CallSchema.omit({ id: true, started_at: true }).extend({
  requested_amount: z.string().optional(),
  payment_method: z.string().optional(),
  is_simulated: z.boolean().optional(),
  state: CallStateSchema.optional(),
  claimed_identity: z.string().optional(),
  risk_score: z.number().int().min(0).max(100).optional(),
  risk_level: RiskLevelSchema.optional(),
  outcome: CallOutcomeSchema.optional(),
  ended_at: z.string().datetime({ offset: true }).optional(),
  summary: z.string().optional(),
});

export type CallRow = z.infer<typeof CallSchema>;
export type CallInsert = z.infer<typeof CallInsertSchema>;

// ---- call_events ----------------------------------------------------------

export const CallEventTypeSchema = z.enum([
  "transcript",
  "red_flag",
  "safe_word_attempt",
  "callback_started",
  "callback_result",
  "state_change",
  "alert_sent",
]);

export type CallEventType = z.infer<typeof CallEventTypeSchema>;

/** Per-type payload schemas. Each is validated before writing to the DB. */
export const CallEventPayloadSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("transcript"),       text: z.string(), speaker: z.enum(["caller", "system"]) }),
  z.object({ type: z.literal("red_flag"),         flag: z.string(), detail: z.string().optional(), quote: z.string().optional() }),
  z.object({ type: z.literal("safe_word_attempt"), matched: z.boolean(), attempt: z.string() }),
  z.object({ type: z.literal("callback_started"), target_phone: z.string() }),
  z.object({ type: z.literal("callback_result"),  outcome: z.string(), duration_seconds: z.number().int().optional() }),
  z.object({
    type: z.literal("state_change"),
    from: CallStateSchema,
    to: CallStateSchema,
    // Time-waster entry/exit details. Optional, so existing rows stay valid.
    started_at: z.string().datetime({ offset: true }).optional(),
    ended_at: z.string().datetime({ offset: true }).optional(),
    seconds: z.number().int().nonnegative().optional(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal("alert_sent"),
    channel: z.enum(["sms", "call"]),
    recipient: z.string(),
    // "message": a LOW/MEDIUM caller left a message (lib/alerts.ts sendMessageRelay).
    alert_type: z.enum(["risk", "checklist", "message"]),
    level: RiskLevelSchema.optional(),
    recipient_id: z.string().optional(),
    status: z.enum(["sending", "sent", "failed"]).optional(),
    /** Send attempts so far: 1 at the claim, 2 after the one allowed retry. */
    attempts: z.number().int().min(1).max(2).optional(),
  }),
]);

export type CallEventPayload = z.infer<typeof CallEventPayloadSchema>;

export const CallEventSchema = z.object({
  id: z.uuid(),
  call_id: z.uuid(),
  type: CallEventTypeSchema,
  payload: z.record(z.string(), z.unknown()),
  created_at: z.string().datetime({ offset: true }),
});

export const CallEventInsertSchema = CallEventSchema.omit({ id: true, created_at: true });

export type CallEventRow = z.infer<typeof CallEventSchema>;
export type CallEventInsert = z.infer<typeof CallEventInsertSchema>;

// ---- fraud_reports --------------------------------------------------------

export const FraudReportSchema = z.object({
  id: z.uuid(),
  call_id: z.uuid(),
  report: z.record(z.string(), z.unknown()),
  created_at: z.string().datetime({ offset: true }),
});

export const FraudReportInsertSchema = FraudReportSchema.omit({ id: true, created_at: true });

export type FraudReportRow = z.infer<typeof FraudReportSchema>;
export type FraudReportInsert = z.infer<typeof FraudReportInsertSchema>;

// ---------------------------------------------------------------------------
// Client factories
// ---------------------------------------------------------------------------

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

/** Server-only client. Uses the service role key — never expose to the browser. */
export function createAdminClient(): SupabaseClient<Database> {
  return createClient<Database>(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
    // Server use: no session storage, no token refresh, no session read from a URL.
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } },
  );
}

/** Browser client. Uses the anon key — safe to expose. */
export function createBrowserClient(): SupabaseClient<Database> {
  return createClient<Database>(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  );
}

// Lazily created server-side singleton (safe inside Node.js / edge functions
// because each serverless invocation gets a fresh module scope).
let _adminDb: SupabaseClient<Database> | null = null;

export function adminDb(): SupabaseClient<Database> {
  if (!_adminDb) _adminDb = createAdminClient();
  return _adminDb;
}

// ---------------------------------------------------------------------------
// households helpers
// ---------------------------------------------------------------------------

/**
 * Finds the household by the number the caller DIALLED (the Ghostline / Twilio
 * number, households.twilio_number). It must never match senior_phone: that
 * column is the real phone a call is put through to.
 */
export async function getHouseholdByPhone(dialledNumber: string): Promise<HouseholdRow | null> {
  const { data, error } = await adminDb()
    .from("households")
    .select("*")
    .eq("twilio_number", dialledNumber)
    .maybeSingle();
  if (error) throw error;
  return data ? HouseholdSchema.parse(data) : null;
}

export async function getHousehold(id: string): Promise<HouseholdRow | null> {
  const { data, error } = await adminDb()
    .from("households")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? HouseholdSchema.parse(data) : null;
}

// ---------------------------------------------------------------------------
// contacts helpers
// ---------------------------------------------------------------------------

export async function getContactsForHousehold(householdId: string): Promise<ContactRow[]> {
  const { data, error } = await adminDb()
    .from("contacts")
    .select("*")
    .eq("household_id", householdId);
  if (error) throw error;
  return (data ?? []).map((row) => ContactSchema.parse(row));
}

export async function isTrustedContact(householdId: string, phone: string): Promise<boolean> {
  const { count, error } = await adminDb()
    .from("contacts")
    .select("id", { count: "exact", head: true })
    .eq("household_id", householdId)
    .eq("phone", phone);
  if (error) throw error;
  return (count ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// family_members helpers
// ---------------------------------------------------------------------------

export async function getFamilyMembers(householdId: string): Promise<FamilyMemberRow[]> {
  const { data, error } = await adminDb()
    .from("family_members")
    .select("*")
    .eq("household_id", householdId);
  if (error) throw error;
  return (data ?? []).map((row) => FamilyMemberSchema.parse(row));
}

export async function getAlertRecipients(householdId: string): Promise<FamilyMemberRow[]> {
  const { data, error } = await adminDb()
    .from("family_members")
    .select("*")
    .eq("household_id", householdId)
    .eq("gets_alerts", true);
  if (error) throw error;
  return (data ?? []).map((row) => FamilyMemberSchema.parse(row));
}

export async function getCallbackTargets(householdId: string): Promise<FamilyMemberRow[]> {
  const { data, error } = await adminDb()
    .from("family_members")
    .select("*")
    .eq("household_id", householdId)
    .eq("is_callback_target", true);
  if (error) throw error;
  return (data ?? []).map((row) => FamilyMemberSchema.parse(row));
}

// ---------------------------------------------------------------------------
// calls helpers
// ---------------------------------------------------------------------------

export async function createCall(insert: CallInsert): Promise<CallRow> {
  const validated = CallInsertSchema.parse(insert);
  const { data, error } = await adminDb()
    .from("calls")
    .insert(validated)
    .select()
    .single();
  if (error) throw error;
  return CallSchema.parse(data);
}

/**
 * Idempotent createCall for Twilio webhook retries. Inserts the row, or, when a
 * row with the same call_sid already exists, leaves it alone and returns it.
 */
export async function upsertCall(insert: CallInsert): Promise<CallRow> {
  const validated = CallInsertSchema.parse(insert);
  const { data, error } = await adminDb()
    .from("calls")
    .upsert(validated, { onConflict: "call_sid", ignoreDuplicates: true })
    .select()
    .maybeSingle();
  if (error) throw error;
  if (data) return CallSchema.parse(data);
  const existing = await getCallBySid(validated.call_sid);
  if (!existing) throw new Error("upsertCall: row missing after conflict");
  return existing;
}

export async function getCallBySid(callSid: string): Promise<CallRow | null> {
  const { data, error } = await adminDb()
    .from("calls")
    .select("*")
    .eq("call_sid", callSid)
    .maybeSingle();
  if (error) throw error;
  return data ? CallSchema.parse(data) : null;
}

export async function getCallById(id: string): Promise<CallRow | null> {
  const { data, error } = await adminDb()
    .from("calls")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? CallSchema.parse(data) : null;
}

/** Newest call with no ended_at that started within `windowMs` of `now`. */
export async function getActiveCall(now: Date = new Date(), windowMs = 15 * 60 * 1000): Promise<CallRow | null> {
  const since = new Date(now.getTime() - windowMs).toISOString();
  const { data, error } = await adminDb()
    .from("calls")
    .select("*")
    .is("ended_at", null)
    .gte("started_at", since)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? CallSchema.parse(data) : null;
}

export async function getFraudReportId(callId: string): Promise<string | null> {
  const { data, error } = await adminDb()
    .from("fraud_reports")
    .select("id")
    .eq("call_id", callId)
    .maybeSingle();
  if (error) throw error;
  return data ? String((data as { id: unknown }).id) : null;
}

export async function updateCall(
  callSid: string,
  patch: Partial<CallInsert>,
): Promise<CallRow> {
  const { data, error } = await adminDb()
    .from("calls")
    .update(patch)
    .eq("call_sid", callSid)
    .select()
    .single();
  if (error) throw error;
  return CallSchema.parse(data);
}

export async function updateCallState(callSid: string, state: CallState): Promise<CallRow> {
  return updateCall(callSid, { state });
}

export async function getRecentCalls(
  householdId: string,
  limit = 20,
): Promise<CallRow[]> {
  const { data, error } = await adminDb()
    .from("calls")
    .select("*")
    .eq("household_id", householdId)
    .order("started_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((row) => CallSchema.parse(row));
}

/**
 * Calls of one household, newest first. `before` is an exclusive started_at
 * cursor (ISO string); rows with started_at < before are returned.
 */
export async function getCallsPage(
  householdId: string,
  limit: number,
  before?: string,
): Promise<CallRow[]> {
  let q = adminDb()
    .from("calls")
    .select("*")
    .eq("household_id", householdId)
    .order("started_at", { ascending: false })
    .limit(limit);
  if (before) q = q.lt("started_at", before);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((row: unknown) => CallSchema.parse(row));
}

/** The household the app serves: the demo household, else the oldest one. */
export async function getServedHouseholdId(): Promise<string | null> {
  const demo = await adminDb()
    .from("households")
    .select("id")
    .eq("is_demo", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (demo.error) throw demo.error;
  if (demo.data) return String((demo.data as { id: unknown }).id);
  const any = await adminDb()
    .from("households")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (any.error) throw any.error;
  return any.data ? String((any.data as { id: unknown }).id) : null;
}

/** The demo household (is_demo = true), oldest first, or null. No fallback. */
export async function getDemoHousehold(): Promise<HouseholdRow | null> {
  const { data, error } = await adminDb()
    .from("households")
    .select("*")
    .eq("is_demo", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? HouseholdSchema.parse(data) : null;
}

/** started_at of simulated calls of one household since `sinceIso`, newest first. */
export async function getSimulatedCallStarts(householdId: string, sinceIso: string): Promise<string[]> {
  const { data, error } = await adminDb()
    .from("calls")
    .select("started_at")
    .eq("household_id", householdId)
    .eq("is_simulated", true)
    .gte("started_at", sinceIso)
    .order("started_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as { started_at: string }[]).map((r) => r.started_at);
}

/** Calls with no ended_at that started at or before `cutoffIso`, oldest first (the sweep checks their activity). */
export async function getOpenCallsStartedBefore(cutoffIso: string, limit = 25): Promise<CallRow[]> {
  const { data, error } = await adminDb()
    .from("calls")
    .select("*")
    .is("ended_at", null)
    .lte("started_at", cutoffIso)
    .order("started_at", { ascending: true })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((row: unknown) => CallSchema.parse(row));
}
/** created_at of the newest event of a call, or null when it has none. */
export async function getLastEventAt(callId: string): Promise<string | null> {
  const { data, error } = await adminDb()
    .from("call_events")
    .select("created_at")
    .eq("call_id", callId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? (data as { created_at: string }).created_at : null;
}
/** created_at of one browser-phone session's turns since `sinceIso` (DEMO_MODE rate limit). */
export async function getDevPhoneTurnTimes(sessionId: string, sinceIso: string): Promise<string[]> {
  const { data, error } = await adminDb()
    .from("dev_phone_turns")
    .select("created_at")
    .eq("session_id", sessionId)
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return ((data ?? []) as { created_at: string }[]).map((r) => r.created_at);
}
export async function recordDevPhoneTurn(sessionId: string): Promise<void> {
  const { error } = await adminDb().from("dev_phone_turns").insert({ session_id: sessionId });
  if (error) throw error;
}
/** One query: call_id -> fraud report id for the given calls. */
export async function getFraudReportIds(callIds: string[]): Promise<Record<string, string>> {
  if (callIds.length === 0) return {};
  const { data, error } = await adminDb()
    .from("fraud_reports")
    .select("id, call_id")
    .in("call_id", callIds);
  if (error) throw error;
  const out: Record<string, string> = {};
  for (const r of (data ?? []) as { id: string; call_id: string }[]) out[r.call_id] = r.id;
  return out;
}

// ---------------------------------------------------------------------------
// call_events helpers
// ---------------------------------------------------------------------------

export async function appendEvent(insert: CallEventInsert): Promise<CallEventRow> {
  const validated = CallEventInsertSchema.parse(insert);
  // Validate the payload matches its declared type.
  CallEventPayloadSchema.parse({ type: validated.type, ...validated.payload });
  const { data, error } = await adminDb()
    .from("call_events")
    .insert(validated)
    .select()
    .single();
  if (error) throw error;
  return CallEventSchema.parse(data);
}

export type AlertStatus = "sending" | "sent" | "failed";

/**
 * Claim an alert_sent row (audit fix #14). The row is written as "sending"
 * before the SMS goes out. Returns true when this caller now owns the send:
 *   - the row was inserted, or
 *   - the row exists with status "failed" after one attempt, and this caller
 *     took it over for the one allowed retry (attempts 1 -> 2).
 * Returns false when the alert is sending, sent, or already failed twice
 * (unique index call_events_alert_once: 23505). Any other error is thrown.
 */
export async function claimAlertEvent(insert: CallEventInsert): Promise<boolean> {
  const validated = CallEventInsertSchema.parse(insert);
  CallEventPayloadSchema.parse({ type: validated.type, ...validated.payload });
  const { error } = await adminDb().from("call_events").insert(validated);
  if (!error) return true;
  if (error.code !== "23505") throw error;
  return takeOverFailedAlert(validated);
}

/**
 * Release a failed alert for its one retry. The UPDATE only matches a row that
 * is "failed" with attempts 1, so two triggers racing for the retry cannot both
 * win, and a second failure stays failed.
 */
async function takeOverFailedAlert(row: CallEventInsert): Promise<boolean> {
  const p = row.payload;
  if (typeof p["alert_type"] !== "string" || typeof p["recipient_id"] !== "string") return false;
  const { data, error } = await adminDb()
    .from("call_events")
    .update({ payload: { ...p, status: "sending", attempts: 2 } })
    .eq("call_id", row.call_id)
    .eq("type", "alert_sent")
    .eq("payload->>alert_type", p["alert_type"])
    .eq("payload->>recipient_id", p["recipient_id"])
    .eq("payload->>status", "failed")
    .eq("payload->>attempts", "1")
    .select("id");
  if (error) throw error;
  return (data?.length ?? 0) > 0;
}

/** The three family SMS kinds, one alert_sent row each per recipient. */
export type AlertType = "risk" | "checklist" | "message";
/** Record how an alert send ended: "sent" or "failed". */
export async function setAlertStatus(
  callId: string,
  alertType: AlertType,
  recipientId: string,
  status: AlertStatus,
): Promise<void> {
  const { data, error } = await adminDb()
    .from("call_events")
    .select("id, payload")
    .eq("call_id", callId)
    .eq("type", "alert_sent")
    .eq("payload->>alert_type", alertType)
    .eq("payload->>recipient_id", recipientId)
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return;
  const row = data as { id: string; payload: Record<string, unknown> };
  const { error: updateError } = await adminDb()
    .from("call_events")
    .update({ payload: { ...row.payload, status } })
    .eq("id", row.id);
  if (updateError) throw updateError;
}
export async function getCallEvents(callId: string): Promise<CallEventRow[]> {
  const { data, error } = await adminDb()
    .from("call_events")
    .select("*")
    .eq("call_id", callId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => CallEventSchema.parse(row));
}

/** One query: state_change events (oldest first) grouped by call id. */
export async function getStateChangeEventsByCall(
  callIds: string[],
): Promise<Record<string, CallEventRow[]>> {
  if (callIds.length === 0) return {};
  const { data, error } = await adminDb()
    .from("call_events")
    .select("*")
    .in("call_id", callIds)
    .eq("type", "state_change")
    .order("created_at", { ascending: true });
  if (error) throw error;
  const out: Record<string, CallEventRow[]> = {};
  for (const row of data ?? []) {
    const e = CallEventSchema.parse(row);
    (out[e.call_id] ??= []).push(e);
  }
  return out;
}

/**
 * One query: the events that decide a call's scam type (red flags, what was
 * said, the callback and safe word steps), grouped by call, oldest first.
 */
export async function getScamEvidenceByCall(
  callIds: string[],
): Promise<Record<string, CallEventRow[]>> {
  if (callIds.length === 0) return {};
  const { data, error } = await adminDb()
    .from("call_events")
    .select("*")
    .in("call_id", callIds)
    .in("type", ["red_flag", "transcript", "callback_started", "safe_word_attempt"])
    .order("created_at", { ascending: true });
  if (error) throw error;
  const out: Record<string, CallEventRow[]> = {};
  for (const row of data ?? []) {
    const e = CallEventSchema.parse(row);
    (out[e.call_id] ??= []).push(e);
  }
  return out;
}
// ---------------------------------------------------------------------------
// fraud_reports helpers
// ---------------------------------------------------------------------------

export async function createFraudReport(insert: FraudReportInsert): Promise<FraudReportRow> {
  const validated = FraudReportInsertSchema.parse(insert);
  const { data, error } = await adminDb()
    .from("fraud_reports")
    .insert(validated)
    .select()
    .single();
  if (error) throw error;
  return FraudReportSchema.parse(data);
}

export async function updateFraudReport(
  callId: string,
  patch: { report: Record<string, unknown> },
): Promise<FraudReportRow> {
  const { data, error } = await adminDb()
    .from("fraud_reports")
    .update({ report: patch.report })
    .eq("call_id", callId)
    .select()
    .single();
  if (error) throw error;
  return FraudReportSchema.parse(data);
}

export async function getFraudReport(callId: string): Promise<FraudReportRow | null> {
  const { data, error } = await adminDb()
    .from("fraud_reports")
    .select("*")
    .eq("call_id", callId)
    .maybeSingle();
  if (error) throw error;
  return data ? FraudReportSchema.parse(data) : null;
}
