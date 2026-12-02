/**
 * lib/dev-gate.ts
 *
 * Single gate for /dev/phone and /api/dev/*. These use the service role, so
 * they must never be reachable on production or on a Vercel preview unless
 * switched on on purpose.
 *
 * Step 1, devToolsEnabled(): is the feature on at all?
 *   - DEMO_MODE=true: yes, in every environment, production included.
 *   - otherwise: VERCEL_ENV is not "production" AND
 *     (ENABLE_DEV_TOOLS === "true" OR NODE_ENV === "development").
 *
 * Step 2, devAccessDenied() / devPageAccess(): the dashboard passcode cookie
 * is required on every dev route, in every mode (audit fix #22). proxy.ts
 * checks it first; the handlers check it again so a matcher mistake cannot
 * open them.
 */
import { DASHBOARD_COOKIE, configuredPasscode, isValidToken } from "@/lib/dashboard-auth";
import { isDemoMode } from "@/lib/demo-mode";
export type DevGateEnv = Record<string, string | undefined>;
export function devToolsEnabled(env: DevGateEnv = process.env): boolean {
  if (isDemoMode(env)) return true;
  if (env.VERCEL_ENV === "production") return false;
  return env.ENABLE_DEV_TOOLS === "true" || env.NODE_ENV === "development";
}
/** 404 response for dev routes when the gate is closed. */
export function devToolsNotFound(): Response {
  return new Response("Not found", { status: 404 });
}
/** Value of one cookie from a Cookie header, or undefined. */
export function readCookie(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}
/**
 * For API routes. Null when the request may proceed; otherwise the response
 * to return: 404 gate closed, 503 passcode not configured, 401 no valid cookie.
 */
export function devAccessDenied(req: Request, env: DevGateEnv = process.env): Response | null {
  if (!devToolsEnabled(env)) return devToolsNotFound();
  const passcode = configuredPasscode(env);
  if (!passcode) return Response.json({ error: "Dashboard passcode is not configured" }, { status: 503 });
  const cookie = readCookie(req.headers.get("cookie"), DASHBOARD_COOKIE);
  if (!isValidToken(cookie, passcode)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return null;
}
/** For the /dev/phone page: "ok", "not_found" (gate closed) or "unlock" (send to /unlock). */
export function devPageAccess(
  cookieValue: string | undefined,
  env: DevGateEnv = process.env,
): "ok" | "not_found" | "unlock" {
  if (!devToolsEnabled(env)) return "not_found";
  const passcode = configuredPasscode(env);
  return passcode && isValidToken(cookieValue, passcode) ? "ok" : "unlock";
}