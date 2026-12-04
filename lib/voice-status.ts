/**
 * lib/voice-status.ts
 *
 * Business logic of the Twilio status webhook. Reads the stored call first:
 * if the persona was active, the exit event is written and the outcome is
 * time_wasted instead of transferred.
 *
 * Audit fix #13:
 *   - only terminal Twilio statuses act; ringing, in-progress, etc. are ignored
 *   - a call that is already scam_blocked, verified, transferring or completed
 *     keeps its state and outcome (a late callback cannot overwrite them)
 *   - the outcome comes from the stored state, not from the Twilio status
 */
import { getCallBySid } from "@/lib/db";
import type { CallRow, CallState, CallOutcome } from "@/lib/db";
import { finalizeCall } from "@/lib/finalize-call";
import { recordTimeWastedExit } from "@/lib/time-waster-exit";

/** Twilio CallStatus values that end a call. Anything else is ignored. */
export const TERMINAL_STATUSES = ["completed", "busy", "failed", "no-answer", "canceled"] as const;

/** Stored states that a status callback must never change. */
export const FINAL_STATES: CallState[] = ["scam_blocked", "verified", "transferring", "connected", "completed"];

/** The outcome that the stored state implies when the call ends. */
export function outcomeFromState(call: Pick<CallRow, "state" | "outcome">): CallOutcome {
  switch (call.state) {
    case "scam_blocked":
      return "blocked";
    case "verified":
    case "transferring":
      return "transferred";
    case "connected":
      return "connected";
    case "time_wasted":
      return "time_wasted";
    case "completed":
      return call.outcome ?? "dropped";
    case "failed":
      return "unknown";
    default:
      // initiated or screening: the caller left before a decision.
      return "dropped";
  }
}

/** Returns false when nothing was updated (unknown CallSid or a non-terminal status). */
export async function handleCallStatus(callSid: string, callStatus: string): Promise<boolean> {
  if (!(TERMINAL_STATUSES as readonly string[]).includes(callStatus)) return false;

  const existing = await getCallBySid(callSid);
  if (!existing) return false;

  // Already decided: keep state and outcome, only close the row and alert.
  if (FINAL_STATES.includes(existing.state)) {
    await finalizeCall(existing, { state: existing.state, outcome: outcomeFromState(existing) });
    return true;
  }

  // Read the stored state before it is overwritten.
  if (existing.state === "time_wasted" && callStatus !== "failed") {
    await recordTimeWastedExit({ callId: existing.id, reason: "caller_hung_up" });
    await finalizeCall(existing, { state: "completed", outcome: "time_wasted" });
    return true;
  }

  const state: CallState = callStatus === "failed" ? "failed" : "completed";
  await finalizeCall(existing, { state, outcome: outcomeFromState({ state, outcome: null }) });
  return true;
}