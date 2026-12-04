/**
 * lib/alert-call.ts
 *
 * alertCall(callId): the one entry point that alerts the family about a call.
 * It loads the call from the database, builds the alert context from stored
 * data, and calls sendAlerts().
 *
 *   HIGH    scam alert, sent immediately.
 *   LOW or MEDIUM with a message taken (screening finished, or Ghostline said
 *           it would pass the message on): one MESSAGE SMS, at the transition
 *           (opts.messageTaken) or when the call has ended.
 *   MEDIUM  ended without a message: the risk alert, as before.
 *   A call put through to the resident sends nothing. A call connected after a
 *   A call gets a message SMS or a scam alert, never both.
 *
 * Every trigger calls this same function. Sending is once per
 * (call, alert type, recipient) inside sendAlerts(), so repeats are harmless.
 * Best effort: it never throws into the voice path. Errors are logged without
 * phone numbers or message bodies.
 */

import { getCallById, getCallEvents } from "@/lib/db";
import type { CallEventRow, CallRow } from "@/lib/db";
import { sendAlerts, sendMessageRelay } from "@/lib/alerts";
import { NEUTRAL_REPLY } from "@/lib/scoring/reply-guard";
import { SAFE_WORD_REDACTED, SAFE_WORD_TRANSCRIPT } from "@/lib/safe-word-phase";
import { safeClaimedIdentity } from "@/lib/claimed-identity";
import { scamTypeFor } from "@/lib/scam-type";
import { safeWordResultFrom } from "@/lib/live-status";
import type { AlertContext } from "@/lib/alerts";

export interface AlertCallOptions {
  /** A LOW or MEDIUM caller left a message (screening finished): relay it now, not at call end. */
  messageTaken?: boolean;
}

const ENDED_STATES = ["completed", "scam_blocked", "verified", "transferring", "connected"];

function hasEnded(call: CallRow): boolean {
  return call.ended_at !== null || ENDED_STATES.includes(call.state);
}

function callbackResult(events: CallEventRow[]): AlertContext["callbackResult"] {
  const outcome = events
    .filter((e) => e.type === "callback_result")
    .map((e) => e.payload["outcome"])
    .pop();
  if (outcome === "denied" || outcome === "confirmed" || outcome === "no_answer") return outcome;
  return events.some((e) => e.type === "callback_started") ? "pending" : "not initiated";
}

/** Ghostline said it will pass the message on (NEUTRAL_REPLY or its own words). */
const PASS_ON = /\bpass (?:your|the|this|that|it|a) ?(?:message )?(?:on|along)\b|\btake a message\b/i;

function wasConnected(call: CallRow): boolean {
  return call.state === "verified" || call.state === "transferring" || call.outcome === "transferred";
}

/** What the caller really said: no silences, no safe word placeholders. */
export function callerLines(events: CallEventRow[]): string[] {
  return events
    .filter((e) => e.type === "transcript" && e.payload["speaker"] === "caller")
    .map((e) => (typeof e.payload["text"] === "string" ? e.payload["text"].trim() : ""))
    .filter((t) => t !== "" && t !== SAFE_WORD_TRANSCRIPT && !t.includes(SAFE_WORD_REDACTED));
}

/** A message was taken: screening finished into "completed", or Ghostline promised to pass it on. */
export function messageWasTaken(events: CallEventRow[], opts: AlertCallOptions = {}): boolean {
  if (callerLines(events).length === 0) return false;
  if (opts.messageTaken) return true;
  return events.some(
    (e) =>
      (e.type === "state_change" && e.payload["from"] === "screening" && e.payload["to"] === "completed") ||
      (e.type === "transcript" &&
        e.payload["speaker"] === "system" &&
        typeof e.payload["text"] === "string" &&
        (e.payload["text"] === NEUTRAL_REPLY || PASS_ON.test(e.payload["text"]))),
  );
}

/** "Hello, this is Maple Clinic calling for Mrs. Whitfield." A line that only says who is calling. */
const INTRO =
  /^\s*(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))\b[\s,!.]*)?(?:(?:this is|it's|it is|my name is|i'm|i am)\b|[\w .'-]{0,40}\bcalling (?:from|for|on behalf of)\b)/i;
/** Greetings and sign-offs carry no message. */
const SMALL_TALK =
  /^\s*(?:(?:hi|hello|hey|good (?:morning|afternoon|evening|day)|thank you|thanks|bye|goodbye|that is all|that's all|have a (?:good|nice|great) (?:day|one))\b[^a-z]*)+$|^\s*(?:that is all|that's all)\b/i;

/**
 * The caller turn that carries the reason for the call, quoted in the message
 * SMS (buildMessageSms takes its first one or two sentences and trims with
 * "..."): the turn right after the caller introduces themselves, else the
 * longest turn that is not a greeting, introduction or sign-off, else the
 * first line. Only the caller's own stored words are used, never the AI
 * summary, and never a safe word attempt or redacted line (callerLines).
 */
export function messageSummary(_call: CallRow, events: CallEventRow[]): string {
  const lines = callerLines(events);
  if (lines.length === 0) return "";
  const talk = (l: string) => SMALL_TALK.test(l);
  const intro = lines.findIndex((l) => INTRO.test(l));
  if (intro >= 0) {
    const next = lines.slice(intro + 1).find((l) => !talk(l));
    if (next) return next;
  }
  const candidates = lines.filter((l) => !talk(l) && !INTRO.test(l));
  if (candidates.length > 0) return candidates.reduce((a, b) => (b.length > a.length ? b : a));
  // Only an introduction (or small talk): quote the introduction itself.
  return lines.find((l) => !talk(l)) ?? lines[0]!;
}

function alertTypesSent(events: CallEventRow[]): Set<string> {
  return new Set(
    events
      .filter((e) => e.type === "alert_sent" && typeof e.payload["alert_type"] === "string")
      .map((e) => e.payload["alert_type"] as string),
  );
}

export async function alertCall(callId: string, opts: AlertCallOptions = {}): Promise<void> {
  try {
    const call = await getCallById(callId);
    if (!call) return;

    // The family member confirmed by callback and the call was put through:
    // no scam alert and no message SMS, whatever the score was.
    if (call.state === "connected" || call.outcome === "connected") return;

    // "critical" is reported as HIGH.
    const level = call.risk_level === "critical" ? "high" : call.risk_level;
    const events = await getCallEvents(callId);
    const sent = alertTypesSent(events);
    const claimedIdentity = safeClaimedIdentity(call.claimed_identity);

    const riskAlert = (lvl: "medium" | "high") =>
      sendAlerts({
        call,
        level: lvl,
        claimedIdentity,
        scamType: scamTypeFor(call, events, claimedIdentity),
        requestedAmount: call.requested_amount,
        paymentMethod: call.payment_method,
        safeWordResult: safeWordResultFrom(events).result,
        callbackResult: callbackResult(events),
      });

    if (level === "high") {
      if (sent.has("message")) return;
      await riskAlert("high");
      return;
    }
    if (wasConnected(call)) return;
    if (!opts.messageTaken && !hasEnded(call)) return;

    if (messageWasTaken(events, opts)) {
      if (sent.has("risk")) return;
      await sendMessageRelay({ call, level, claimedIdentity, summary: messageSummary(call, events) });
      return;
    }
    if (level === "medium" && !sent.has("message")) await riskAlert("medium");
  } catch (err) {
    // Never log numbers or SMS bodies.
    console.error("[alert-call] failed:", err instanceof Error ? err.name : "error");
  }
}