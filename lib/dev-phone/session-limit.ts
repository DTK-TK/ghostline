/**
 * lib/dev-phone/session-limit.ts
 *
 * DEMO_MODE only: applies the per-session turn limit (lib/dev-phone/turn-limit.ts)
 * to POST /api/dev/phone/turn. The session is an httpOnly cookie holding a
 * random uuid; the turn history lives in the dev_phone_turns table.
 *
 * Fails closed: a database error throws, so the route answers 500 instead of
 * letting turns through unmetered.
 */
import { getDevPhoneTurnTimes, recordDevPhoneTurn } from "@/lib/db";
import { isDemoMode } from "@/lib/demo-mode";
import { readCookie } from "@/lib/dev-gate";
import {
  SESSION_COOKIE,
  TURN_WINDOW_MS,
  checkTurnLimit,
  validSessionId,
} from "@/lib/dev-phone/turn-limit";
export type SessionLimitResult =
  | { allowed: true; setCookie: string | null }
  | { allowed: false; retryAfterSeconds: number; setCookie: string | null };
const COOKIE_MAX_AGE = 60 * 60 * 24;
function sessionCookie(id: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${id}; Path=/api/dev; Max-Age=${COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`;
}
export async function applyTurnLimit(
  req: Request,
  now: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
): Promise<SessionLimitResult> {
  if (!isDemoMode(env)) return { allowed: true, setCookie: null };
  const existing = validSessionId(readCookie(req.headers.get("cookie"), SESSION_COOKIE));
  const sessionId = existing ?? crypto.randomUUID();
  const setCookie = existing ? null : sessionCookie(sessionId);
  const times = existing
    ? await getDevPhoneTurnTimes(sessionId, new Date(now.getTime() - TURN_WINDOW_MS).toISOString())
    : [];
  const limit = checkTurnLimit(times, now);
  if (!limit.ok) return { allowed: false, retryAfterSeconds: limit.retryAfterSeconds, setCookie };
  await recordDevPhoneTurn(sessionId);
  return { allowed: true, setCookie };
}