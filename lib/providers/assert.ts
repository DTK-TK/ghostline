/**
 * lib/providers/assert.ts
 *
 * Startup guard. In production (VERCEL_ENV=production) it refuses mock,
 * Ollama or unknown AI providers and missing required settings. Outside
 * production it never throws. Messages name variables, never values.
 *
 * DEMO_MODE=true (lib/demo-mode.ts) lets production use MockTelephony, so the
 * Twilio variables are not required then. Nothing else is relaxed: the AI
 * provider must still be gemini, and the dashboard passcode, Supabase and
 * Gemini settings are still required.
 */
import { isDemoMode } from "@/lib/demo-mode";
/** Required in production in every mode. */
export const ALWAYS_REQUIRED_ENV = [
  "PUBLIC_BASE_URL",
  "GEMINI_API_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "DASHBOARD_PASSCODE",
] as const;
/** Required in production unless DEMO_MODE=true. */
export const TWILIO_ENV = [
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_PHONE_NUMBER",
] as const;
/** Everything a real (non-demo) production deployment needs. */
export const REQUIRED_PRODUCTION_ENV = [
  TWILIO_ENV[0],
  TWILIO_ENV[1],
  TWILIO_ENV[2],
  ...ALWAYS_REQUIRED_ENV,
] as const;
type EnvLike = Record<string, string | undefined>;
export function assertProductionProviders(env: EnvLike = process.env): void {
  if (env.VERCEL_ENV !== "production") return;
  const demo = isDemoMode(env);
  const problems: string[] = [];
  if ((env.MOCK_TELEPHONY ?? "").trim().toLowerCase() === "true") {
    problems.push(
      "MOCK_TELEPHONY=true is not allowed; unset it or set it to false" +
        (demo ? " (DEMO_MODE=true already selects MockTelephony)" : " (use DEMO_MODE=true for a simulated deployment)"),
    );
  }
  const rawAi = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const ai = rawAi === "" ? "gemini" : rawAi;
  if (ai === "mock" || ai === "ollama") {
    problems.push(`AI_PROVIDER=${ai} is not allowed; use gemini`);
  } else if (ai !== "gemini") {
    problems.push("AI_PROVIDER has an unknown value; only gemini is allowed");
  }
  const required = demo ? ALWAYS_REQUIRED_ENV : REQUIRED_PRODUCTION_ENV;
  for (const name of required) {
    if (!env[name] || env[name]!.trim() === "") {
      problems.push(`${name} is missing or blank`);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      "Ghostline refuses to start in production:\n- " + problems.join("\n- "),
    );
  }
}
