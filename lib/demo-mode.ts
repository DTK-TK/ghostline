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
