/**
 * lib/fallback-reply.ts
 *
 * The scripted reply when the AI is down or its reply fails the guard.
 *
 *   HIGH                      the block line
 *   no reason given yet       ask for it (LOW) or for name and reason (MEDIUM)
 *   reason already given      one of three neutral follow-ups, in rotation
 *
 * Once the caller has said why they are calling, the fallback never asks
 * "why are you calling" again. Every line follows voice-persona.md: warm,
 * at most 2 sentences, under 25 words, no accusation, nothing about the
 * household. Pure; no I/O.
 */
import type { RiskLevel } from "@/lib/db";

export const ASK_REASON_LOW = "Thank you. Could you tell me more about why you're calling?";
export const ASK_REASON_MEDIUM = "I need a moment. Could you tell me your name and reason for calling?";
export const BLOCK_LINE = "I'm not able to connect this call. Goodbye.";

/** Neutral follow-ups once the reason is known. Used in this order, then again. */
export const FOLLOW_UPS: readonly string[] = [
  "Thank you. Is there a number where they can reach you?",
  "I see. Who should I say the message is for?",
  "Thank you. Is there anything else you'd like me to pass on?",
];

/** Stored stand-ins for a safe word turn; they say nothing about a reason. */
const PLACEHOLDERS = new Set(["[safe word attempt]", "[redacted]"]);

/** Words that state a purpose ("calling about", "appointment", "I need ..."). */
const REASON_CUE =
  /\b(?:about|regarding|re|because|calling (?:to|for|from|on behalf)|appointment|delivery|package|parcel|order|bill|invoice|account|payment|pay|prescription|reminder|confirm(?:ing)?|follow(?:ing)?[- ]up|survey|offer|refund|tax|warrant|emergency|accident|trouble|problem|help|need(?:s|ed)?|want(?:s|ed)?|visit(?:ing)?|pick(?:ing)? up|message)\b/i;

/** Lines this long almost always carry a purpose, even without a cue word. */
const REASON_MIN_WORDS = 6;

/** True when any caller line gives a reason for the call. */
export function hasGivenReason(callerLines: readonly string[]): boolean {
  return callerLines.some((raw) => {
    const line = raw.trim();
    if (line === "" || PLACEHOLDERS.has(line)) return false;
    return REASON_CUE.test(line) || line.split(/\s+/).length >= REASON_MIN_WORDS;
  });
}

export function fallbackReply(
  level: RiskLevel,
  history: { callerLines: readonly string[]; systemLines: readonly string[] },
): string {
  if (level === "high" || level === "critical") return BLOCK_LINE;
  if (!hasGivenReason(history.callerLines)) {
    return level === "medium" ? ASK_REASON_MEDIUM : ASK_REASON_LOW;
  }
  const used = history.systemLines.filter((l) => FOLLOW_UPS.includes(l)).length;
  return FOLLOW_UPS[used % FOLLOW_UPS.length]!;
}
