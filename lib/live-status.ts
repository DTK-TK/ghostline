/**
 * lib/live-status.ts
 *
 * Pure view-model for the Live page. No I/O, no clock: `now` is passed in.
 *
 * Time wasted comes from `timeWastedSummary` in `lib/time-waster.ts`.
 *
 * Safe word attempt text is never read. Only the `matched` boolean is used.
 */

import type { CallEventRow, CallRow } from "@/lib/db";
import { KNOWN_FLAG_IDS } from "@/lib/scoring/known-flags";
import { timeWastedSummary } from "@/lib/time-waster";
import { isChallengeLine } from "@/lib/safe-word-phase";
import { cleanClaimedName } from "@/lib/claimed-identity";
import { claimsFamilyByPattern } from "@/lib/family-claim";

export type LiveLevel = "low" | "medium" | "high";
export type SafeWordStatus = "not_asked" | "asked" | "passed" | "failed";
export type CallbackStatus =
  | "not_initiated"
  | "calling"
  | "pending"
  | "confirmed"
  | "denied"
  | "no_answer";

export interface LiveFlag {
  id: string;
  label: string;
  quote: string;
}

export interface LiveTimeWasted {
  startedAt: string;
  endedAt: string | null;
  seconds: number;
  running: boolean;
}

export interface LiveTranscriptLine {
  id: string;
  speaker: "caller" | "ghostline";
  text: string;
  at: string;
}

export interface LiveStatus {
  level: LiveLevel;
  score: number;
  flags: LiveFlag[];
  safeWord: SafeWordStatus;
  attempts: number;
  callback: CallbackStatus;
  /** Masked target such as "•••• 1234", or null. */
  callbackTarget: string | null;
  timeWasted: LiveTimeWasted | null;
  transcript: LiveTranscriptLine[];
  state: CallRow["state"];
  simulated: boolean;
  /** Who the caller says they are: a clean name, "Claims to be family", or "Unknown caller". */
  callerLabel: string;
}

/** A callback_started with no result is "calling" for this long, then "pending". */
export const CALLING_WINDOW_MS = 10_000;
const QUOTE_MAX = 140;

const FLAG_LABELS: Record<string, string> = {
  credential_request: "Asks for card, PIN, SIN or a code",
  legal_threat: "Threatens arrest or legal action",
  upfront_fee: "Asks for a fee or payment",
  government_agency: "Claims to be a government agency or police",
  too_good_offer: "Prize or returns too good to be true",
  account_threat: "Says an account will be cut off",
  payment_method: "Unusual payment method",
  secrecy: "Asks for secrecy",
  authority: "Claims to be an authority",
  emergency_story: "Emergency story",
  urgency: "Pressure to act now",
  remote_access: "Wants remote access",
  safe_word_fail: "Wrong or refused safe word",
  callback_denied: "Family says they are not calling",
};

const KNOWN = new Set<string>(KNOWN_FLAG_IDS);

const ms = (iso: string): number => {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : t;
};

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function levelFor(call: CallRow, score: number): LiveLevel {
  if (call.risk_level === "critical") return "high";
  if (call.risk_level) return call.risk_level;
  return score >= 70 ? "high" : score >= 40 ? "medium" : "low";
}

function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `\u2022\u2022\u2022\u2022 ${digits.slice(-4)}` : "\u2022\u2022\u2022\u2022";
}

function truncate(text: string): string {
  const t = text.trim();
  return t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX - 1)}\u2026` : t;
}

function deriveTimeWasted(
  call: CallRow,
  events: CallEventRow[],
  now: number,
): LiveTimeWasted | null {
  // A call that ended without an exit event stops at the call's end time, and
  // the time never exceeds the limit plus a short grace (lib/time-waster.ts).
  return timeWastedSummary(events, new Date(now), { callEndedAt: call.ended_at });
}
/** The safe word state in the words the report and the alert SMS store. */
export type SafeWordResult = "passed" | "failed" | "asked" | "not asked";
/**
 * The safe word state of a call as report and SMS words, from deriveSafeWord:
 * the one place all three (/live, the fraud report, the alert SMS) read it.
 */
export function safeWordResultFrom(events: CallEventRow[]): { result: SafeWordResult; attempts: number } {
  const { status, attempts } = deriveSafeWord(events);
  return { result: status === "not_asked" ? "not asked" : status, attempts };
}
/** The safe word state of a call. /live, the fraud report and the alert SMS all read it from here. */
export function deriveSafeWord(events: CallEventRow[]): { status: SafeWordStatus; attempts: number } {
  const attempts = events.filter((e) => e.type === "safe_word_attempt");
  if (attempts.some((e) => e.payload["matched"] === true)) {
    return { status: "passed", attempts: attempts.length };
  }
  if (attempts.length > 0) return { status: "failed", attempts: attempts.length };

  // Asked: Ghostline has said the challenge line (or its retry) but no attempt
  // is stored yet. Uses the same detector as the engine (audit fix #10).
  const asked = events.some(
    (e) => e.type === "transcript" && e.payload["speaker"] === "system" && isChallengeLine(e.payload["text"]),
  );
  return { status: asked ? "asked" : "not_asked", attempts: 0 };
}

function deriveCallback(
  events: CallEventRow[],
  now: number,
): { status: CallbackStatus; target: string | null } {
  const started = events.filter((e) => e.type === "callback_started");
  const results = events.filter((e) => e.type === "callback_result");
  const lastStart = started[started.length - 1];
  const target = maskPhone(str(lastStart?.payload["target_phone"]));

  if (results.length >= started.length && results.length > 0) {
    const outcome = results[results.length - 1]!.payload["outcome"];
    if (outcome === "denied" || outcome === "confirmed" || outcome === "no_answer") {
      return { status: outcome, target };
    }
  }
  if (lastStart) {
    const age = now - ms(lastStart.created_at);
    return { status: age < CALLING_WINDOW_MS ? "calling" : "pending", target };
  }
  return { status: "not_initiated", target: null };
}

/**
 * The heading for the caller. A name that is not a name ("in trouble") is
 * ignored. With no clean name, a caller who claimed to be family (or was
 * challenged or called back for it) shows as "Claims to be family".
 */
export function deriveCallerLabel(call: CallRow, events: CallEventRow[]): string {
  const name = cleanClaimedName(call.claimed_identity);
  if (name) return name;
  const familyClaim = events.some(
    (e) =>
      e.type === "callback_started" ||
      (e.type === "transcript" &&
        (e.payload["speaker"] === "system"
          ? isChallengeLine(e.payload["text"])
          : claimsFamilyByPattern(str(e.payload["text"])))),
  );
  return familyClaim ? "Claims to be family" : "Unknown caller";
}

export function deriveLiveStatus(
  call: CallRow,
  events: CallEventRow[],
  now: number,
): LiveStatus {
  const sorted = [...events].sort((a, b) => ms(a.created_at) - ms(b.created_at));
  const score = call.risk_score ?? 0;

  // Transcript, plus the caller line most recently heard (the quote source).
  const transcript: LiveTranscriptLine[] = [];
  const flags: LiveFlag[] = [];
  const seen = new Set<string>();
  let lastCallerText = "";

  for (const e of sorted) {
    if (e.type === "transcript") {
      const text = str(e.payload["text"]) ?? "";
      const speaker = e.payload["speaker"] === "system" ? "ghostline" : "caller";
      if (text.trim() === "") continue;
      transcript.push({ id: e.id, speaker, text, at: e.created_at });
      if (speaker === "caller") lastCallerText = text;
    } else if (e.type === "red_flag") {
      const id = str(e.payload["flag"]);
      if (!id || !KNOWN.has(id) || seen.has(id)) continue;
      seen.add(id);
      const fromCaller = id !== "safe_word_fail" && id !== "callback_denied";
      // A stored quote (e.g. "[redacted]" for a flag found in a safe word
      // attempt) wins over the last caller line.
      const storedQuote = str(e.payload["quote"]);
      flags.push({
        id,
        label: FLAG_LABELS[id] ?? id,
        quote: storedQuote ?? (fromCaller ? truncate(lastCallerText) : ""),
      });
    }
  }

  const safe = deriveSafeWord(sorted);
  const cb = deriveCallback(sorted, now);

  return {
    level: levelFor(call, score),
    score,
    flags,
    safeWord: safe.status,
    attempts: safe.attempts,
    callback: cb.status,
    callbackTarget: cb.target,
    timeWasted: deriveTimeWasted(call, sorted, now),
    transcript,
    state: call.state,
    simulated: call.is_simulated,
    callerLabel: deriveCallerLabel(call, sorted),
  };
}
