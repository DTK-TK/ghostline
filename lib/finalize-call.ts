/**
 * lib/finalize-call.ts
 *
 * finalizeCall(): the end of a call. Sets state, ended_at and outcome, then
 * alerts the family (MEDIUM and HIGH) and stores the fraud report (HIGH).
 * Used by the status webhook and the simulator.
 *
 * Alerts and reports are idempotent and best-effort: a failed SMS or report
 * never fails the call update (Twilio would retry the webhook).
 */

import { updateCall } from "@/lib/db";
import type { CallRow, CallState, CallOutcome } from "@/lib/db";
import { alertCall } from "@/lib/alert-call";
import { buildAndStoreReport } from "@/lib/report";
import { deferWork } from "@/lib/defer";

export interface FinalizeInput {
  state: CallState;
  /** Used only when the call has no outcome yet. */
  outcome: CallOutcome;
}

export async function finalizeCall(call: CallRow, end: FinalizeInput): Promise<void> {
  const patch: Parameters<typeof updateCall>[1] = {
    state: end.state,
    // A call that already ended (turn handler, time-waster exit) keeps its end time.
    ended_at: call.ended_at ?? new Date().toISOString(),
  };
  // Keep an outcome the turn handler already set (e.g. blocked).
  if (!call.outcome) patch.outcome = end.outcome;

  const updated = await updateCall(call.call_sid, patch);

  // Alert and report go out after the response (audit fix #5): SMS and report
  // writes must not hold the Twilio webhook. Both are best effort and
  // idempotent, and a failure here must never fail the call update (Twilio
  // would retry the webhook).
  const level = updated?.risk_level ?? call.risk_level;
  await deferWork("alert and report", async () => {
    try {
      await alertCall(call.id);
    } catch (err) {
      console.error("[finalize-call] alert failed:", err instanceof Error ? err.name : "error");
    }

    // Audit fix #15: rebuilt here, from the final events, so the stored report
    // has the whole transcript (including the persona part), not the mid-call copy.
    if (level === "high" || level === "critical") {
      try {
        await buildAndStoreReport(call.id, { rebuild: true });
      } catch (err) {
        console.error("[finalize-call] report failed:", err instanceof Error ? err.message : "unknown");
      }
    }
  });
}
