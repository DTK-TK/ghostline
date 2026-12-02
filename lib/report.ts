/**
 * lib/report.ts
 *
 * Builds and stores the structured fraud report for HIGH-risk calls.
 *
 * buildAndStoreReport() assembles all available evidence from call_events,
 * stores it in fraud_reports as JSONB, and returns the typed report object.
 *
 * Nothing is submitted automatically. The /reports/[id] page shows the
 * report and provides a "Copy for CAFC report" plain-text block for the
 * family to submit manually if they choose.
 *
 * CAFC = Canadian Anti-Fraud Centre  https://antifraudcentre-centreantifraude.ca
 */

import {
  adminDb,
  FraudReportSchema,
  getCallById,
  getCallEvents,
  getFraudReport,
  createFraudReport,
  updateFraudReport,
} from "@/lib/db";
import type { CallRow, CallEventRow, FraudReportRow } from "@/lib/db";
import { z } from "zod";
import { safeClaimedIdentity } from "@/lib/claimed-identity";
import { deriveSafeWord } from "@/lib/live-status";
import { safeWordLabel, speakerLabel } from "@/lib/live-format";

// ---------------------------------------------------------------------------
// Typed report schema
// ---------------------------------------------------------------------------

export const FraudReportDataSchema = z.object({
  /** ISO-8601 timestamp when the call started. */
  date_time: z.string(),
  /** E.164 caller number. */
  caller_number: z.string(),
  /** Claimed name or organisation, or null. */
  claimed_identity: z.string().nullable(),
  /**
   * Best-guess scam category derived from red flags.
   * e.g. "grandparent scam", "CRA impersonation", "tech support", "bank fraud"
   */
  scam_type: z.string(),
  /** Verbatim amount mentioned, or null. */
  amount: z.string().nullable(),
  /** Payment method mentioned, or null. */
  payment_method: z.string().nullable(),
  /** Array of { flag_id, quote } — the actual words that triggered each flag. */
  red_flags: z.array(
    z.object({
      flag_id: z.string(),
      quote: z.string().default(""),
    }),
  ),
  /**
   * The same state /live shows (lib/live-status.ts deriveSafeWord): "passed",
   * "failed", "asked" (the challenge was said, no answer yet) or "not asked".
   */
  safe_word_result: z.enum(["passed", "failed", "asked", "not asked"]),
  /** Safe word attempts made (for "Failed (1 of 2 attempts)"). Absent in older reports. */
  safe_word_attempts: z.number().int().default(0),
  /** "denied" | "confirmed" | "no_answer" | "not initiated" */
  callback_result: z.enum(["denied", "confirmed", "no_answer", "not initiated"]),
  /** Full conversation: array of { speaker, text } oldest-first. */
  transcript: z.array(z.object({ speaker: z.string(), text: z.string() })),
  /** Final risk score (0–100). */
  risk_score: z.number().int(),
  /** "low" | "medium" | "high" */
  risk_level: z.string(),
  /** Gemini-generated one-sentence summary. */
  summary: z.string().nullable(),
  /** True when the call came from the simulator. Never file a simulated report. */
  is_simulated: z.boolean().default(false),
});

export type FraudReportData = z.infer<typeof FraudReportDataSchema>;

// ---------------------------------------------------------------------------
// Evidence extractors
// ---------------------------------------------------------------------------

function extractTranscript(
  events: CallEventRow[],
): Array<{ speaker: string; text: string }> {
  return events
    .filter((e) => e.type === "transcript")
    .map((e) => ({
      // Ghostline's own lines are stored as "system"; the report calls them "ghostline", like /live.
      speaker: e.payload["speaker"] === "system" ? "ghostline" : "caller",
      text:    typeof e.payload["text"]    === "string" ? e.payload["text"]    : "",
    }))
    .filter((t) => t.text.length > 0);
}

function extractRedFlags(events: CallEventRow[]): Array<{ flag_id: string; quote: string }> {
  return events
    .filter((e) => e.type === "red_flag")
    .map((e) => ({
      flag_id: typeof e.payload["flag"]   === "string" ? e.payload["flag"]   : "unknown",
      quote:   typeof e.payload["quote"]  === "string" ? e.payload["quote"]  : "",
    }));
}

function extractSafeWord(events: CallEventRow[]): {
  result: "passed" | "failed" | "asked" | "not asked";
  attempts: number;
} {
  const { status, attempts } = deriveSafeWord(events);
  return { result: status === "not_asked" ? "not asked" : status, attempts };
}
function extractCallbackResult(
  events: CallEventRow[],
): "denied" | "confirmed" | "no_answer" | "not initiated" {
  const results = events.filter((e) => e.type === "callback_result");
  if (results.length === 0) return "not initiated";
  const last = results[results.length - 1]!;
  const outcome = last.payload["outcome"];
  if (outcome === "denied")    return "denied";
  if (outcome === "confirmed") return "confirmed";
  return "no_answer";
}

function guessScamType(call: CallRow, flags: string[]): string {
  const identity = (safeClaimedIdentity(call.claimed_identity) ?? "").toLowerCase();
  if (flags.includes("emergency_story") && identity.match(/grandson|granddaughter|son|daughter|family/)) {
    return "grandparent scam";
  }
  if (identity.match(/cra|irs|revenue|tax agency/)) return "CRA / IRS impersonation";
  if (identity.match(/police|rcmp|sheriff|court|marshal|officer/)) return "law enforcement impersonation";
  if (identity.match(/microsoft|apple|google|tech support|helpdesk/)) return "tech support scam";
  if (identity.match(/bank|visa|mastercard|credit union/)) return "bank / card fraud";
  if (flags.includes("government_agency") || flags.includes("legal_threat")) return "government / police impersonation";
  if (flags.includes("credential_request")) return "card, PIN or code request";
  if (flags.includes("too_good_offer")) return "prize or investment scam";
  if (flags.includes("remote_access")) return "remote access scam";
  if (flags.includes("upfront_fee")) return "upfront fee scam";
  if (flags.includes("payment_method")) return "payment / gift card scam";
  if (flags.includes("emergency_story")) return "emergency story scam";
  return "suspicious call";
}

// ---------------------------------------------------------------------------
// Main builder
// ---------------------------------------------------------------------------

/**
 * Build the fraud report for a completed HIGH-risk call and store it.
 *
 * Idempotent: if a report already exists for this call it is returned as-is,
 * unless `rebuild` is set. finalizeCall passes `rebuild` so the stored report
 * is rewritten from the final events (audit fix #15). The report keeps its id,
 * so links already sent by SMS stay valid.
 *
 * @param callId - The UUID from calls.id (not the Twilio CallSid).
 */
export async function buildAndStoreReport(
  callId: string,
  opts: { rebuild?: boolean } = {},
): Promise<FraudReportRow> {
  // Check for existing report first (idempotent).
  const existing = await getFraudReport(callId);
  if (existing && !opts.rebuild) return existing;

  // Load call + events.
  const call = await getCallById(callId);
  if (!call) throw new Error(`Call not found: ${callId}`);

  const events = await getCallEvents(callId);

  const redFlags   = extractRedFlags(events);
  const safeWord   = extractSafeWord(events);
  const transcript = extractTranscript(events);
  const flagIds    = redFlags.map((f) => f.flag_id);

  const report: FraudReportData = FraudReportDataSchema.parse({
    date_time:        call.started_at,
    caller_number:    call.from_number,
    claimed_identity: safeClaimedIdentity(call.claimed_identity),
    scam_type:        guessScamType(call, flagIds),
    amount:           call.requested_amount,
    payment_method:   call.payment_method,
    red_flags:        redFlags,
    safe_word_result: safeWord.result,
    safe_word_attempts: safeWord.attempts,
    callback_result:  extractCallbackResult(events),
    transcript,
    risk_score:       call.risk_score ?? 0,
    risk_level:       call.risk_level ?? "high",
    summary:          call.summary,
    is_simulated:     call.is_simulated,
  });

  if (existing) {
    return updateFraudReport(callId, { report: report as Record<string, unknown> });
  }
  try {
    return await createFraudReport({ call_id: callId, report: report as Record<string, unknown> });
  } catch (err) {
    // A concurrent or repeated build lost the race on the UNIQUE(call_id)
    // index: the report already exists, so return it.
    if (isUniqueViolation(err)) {
      // A rebuild must still win over the other copy (audit fix #5: the denial
      // report and the final rebuild can now run at the same time).
      if (opts.rebuild) {
        return updateFraudReport(callId, { report: report as Record<string, unknown> });
      }
      const winner = await getFraudReport(callId);
      if (winner) return winner;
    }
    throw err;
  }
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: unknown }).code === "23505"
  );
}

/**
 * Load a fully-typed fraud report by its own UUID (fraud_reports.id).
 */
export async function loadReport(reportId: string): Promise<{
  row: FraudReportRow;
  data: FraudReportData;
} | null> {
  const { data, error } = await adminDb()
    .from("fraud_reports")
    .select("*")
    .eq("id", reportId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = FraudReportSchema.parse(data);
  const reportData = FraudReportDataSchema.parse(row.report);
  // Older stored reports hold a safe word state computed from attempts only
  // ("not asked" even when the challenge was said). Read it again from the
  // events, with the same function as /live, so the two never disagree.
  try {
    const safeWord = extractSafeWord(await getCallEvents(row.call_id));
    reportData.safe_word_result = safeWord.result;
    reportData.safe_word_attempts = safeWord.attempts;
  } catch {
    /* keep the stored value */
  }
  return { row, data: reportData };
}

// ---------------------------------------------------------------------------
// CAFC report text block
// ---------------------------------------------------------------------------

/**
 * Returns a plain-text block the user can copy and paste into the
 * CAFC online reporting form at https://antifraudcentre-centreantifraude.ca
 *
 * Never submitted automatically.
 */
export function buildCafcText(report: FraudReportData): string {
  const simulatedBanner: string[] = report.is_simulated
    ? [
        "*** SIMULATED: THIS IS A TEST CALL FROM THE GHOSTLINE SIMULATOR. ***",
        "*** DO NOT FILE THIS REPORT. NO REAL FRAUD OCCURRED. ***",
        "",
      ]
    : [];
  const lines: string[] = [
    ...simulatedBanner,
    "=== CAFC FRAUD REPORT (copy and paste into the online form) ===",
    "",
    `Date and time:       ${new Date(report.date_time).toLocaleString("en-CA")}`,
    `Caller number:       ${report.caller_number}`,
    `Claimed identity:    ${report.claimed_identity ?? "not stated"}`,
    `Scam type:           ${report.scam_type}`,
    `Amount requested:    ${report.amount ?? "not stated"}`,
    `Payment method:      ${report.payment_method ?? "not stated"}`,
    `Safe word result:    ${safeWordLabel(report.safe_word_result, report.safe_word_attempts)}`,
    `Callback result:     ${report.callback_result}`,
    `Risk score:          ${report.risk_score}/100 (${report.risk_level.toUpperCase()})`,
    "",
    "Red flags detected:",
    ...report.red_flags.map((f) => `  - ${f.flag_id}: "${f.quote}"`),
    "",
    "Summary:",
    `  ${report.summary ?? "(none)"}`,
    "",
    "Full transcript:",
    ...report.transcript.map(
      (t) => `  [${speakerLabel(t.speaker)}] ${t.text}`,
    ),
    "",
    "=== END OF REPORT ===",
    ...(report.is_simulated ? ["SIMULATED: do not file this report."] : []),
    "Report a fraud: https://antifraudcentre-centreantifraude.ca/reportincident-signalerincident-eng.htm",
  ];
  return lines.join("\n");
}
