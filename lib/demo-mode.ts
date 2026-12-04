/**
 * lib/demo-mode.ts
 *
 * DEMO_MODE=true marks the public judging deployment. Telephony is simulated
 * (MockTelephony, no real calls or SMS) and /dev/phone is open, but only to
 * visitors holding the dashboard passcode cookie.
 *
 * One parser for every reader (startup guard, provider factory, dev gate, UI),
 * so they always agree. Anything other than "true" (any case, surrounding
 * spaces ignored) is off, which keeps the Twilio requirements switched on.
 */
export const DEMO_BANNER_TEXT = "Demo mode: calls and texts are simulated in your browser.";
export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
  return (env.DEMO_MODE ?? "").trim().toLowerCase() === "true";
}

/** The passcode of the public judging site, which the landing page may show. */
export const JUDGE_PASSCODE = "ghost-demo-2026";

/**
 * True only on the judging deployment: DEMO_MODE is on AND the dashboard
 * passcode really is the published demo one. A family's own deployment, with a
 * private passcode, can never print it (it would not match), and neither can a
 * non-demo deployment that happens to use this passcode.
 */
export function showJudgePasscode(env: Record<string, string | undefined> = process.env): boolean {
  return isDemoMode(env) && (env.DASHBOARD_PASSCODE ?? "") === JUDGE_PASSCODE;
}