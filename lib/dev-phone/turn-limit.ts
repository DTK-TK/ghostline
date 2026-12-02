/**
 * lib/dev-phone/turn-limit.ts
 *
 * Pure rule for DEMO_MODE: at most 30 browser-phone turns per session in any
 * 10-minute window. `turnTimes` holds created_at of the session's recent turns
 * (ISO strings, any order). Protects the Gemini free quota.
 */
export const TURN_LIMIT = 30;
export const TURN_WINDOW_MS = 10 * 60 * 1000;
export const SESSION_COOKIE = "ghostline_demo_sid";
export type TurnLimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };
export function checkTurnLimit(turnTimes: string[], now: Date): TurnLimitResult {
  const recent = turnTimes
    .map((s) => Date.parse(s))
    .filter((t) => Number.isFinite(t) && now.getTime() - t < TURN_WINDOW_MS)
    .sort((a, b) => b - a); // newest first
  if (recent.length < TURN_LIMIT) return { ok: true };
  // Room opens when the (TURN_LIMIT)th newest turn leaves the window.
  const blocking = recent[TURN_LIMIT - 1]!;
  return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((blocking + TURN_WINDOW_MS - now.getTime()) / 1000)) };
}
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The session id from the cookie when it is a well-formed uuid, else null. */
export function validSessionId(value: string | undefined | null): string | null {
  return value && SESSION_ID.test(value) ? value.toLowerCase() : null;
}