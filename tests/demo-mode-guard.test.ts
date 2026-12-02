/**
 * DEMO_MODE: the production startup guard and the telephony choice.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { isDemoMode } from "@/lib/demo-mode";
import {
  ALWAYS_REQUIRED_ENV,
  TWILIO_ENV,
  assertProductionProviders,
} from "@/lib/providers/assert";

const base: Record<string, string> = {
  VERCEL_ENV: "production",
  TWILIO_ACCOUNT_SID: "AC-sid-value",
  TWILIO_AUTH_TOKEN: "auth-value",
  TWILIO_PHONE_NUMBER: "+15550001111",
  PUBLIC_BASE_URL: "https://example.test",
  GEMINI_API_KEY: "gemini-value",
  NEXT_PUBLIC_SUPABASE_URL: "https://project.supabase.test",
  SUPABASE_SERVICE_ROLE_KEY: "service-value",
  DASHBOARD_PASSCODE: "passcode-value",
};
const noTwilio = (() => {
  const env: Record<string, string> = { ...base, DEMO_MODE: "true" };
  for (const n of TWILIO_ENV) delete env[n];
  return env;
})();

afterEach(() => vi.unstubAllEnvs());

describe("isDemoMode", () => {
  it("is on only for the value true (case and spaces ignored)", () => {
    expect(isDemoMode({ DEMO_MODE: "true" })).toBe(true);
    expect(isDemoMode({ DEMO_MODE: " TRUE " })).toBe(true);
    for (const v of [undefined, "", "false", "1", "yes", "tru"]) expect(isDemoMode({ DEMO_MODE: v })).toBe(false);
  });
});

describe("startup guard, DEMO_MODE not set", () => {
  it("passes with everything set", () => {
    expect(() => assertProductionProviders(base)).not.toThrow();
  });
  it.each(TWILIO_ENV)("requires %s", (name) => {
    const env = { ...base };
    delete env[name];
    expect(() => assertProductionProviders(env)).toThrow(new RegExp(`${name} is missing or blank`));
  });
  it("treats DEMO_MODE=false and DEMO_MODE=1 as off (Twilio still required)", () => {
    for (const v of ["false", "1"]) {
      expect(() => assertProductionProviders({ ...noTwilio, DEMO_MODE: v })).toThrow(/TWILIO_ACCOUNT_SID is missing/);
    }
  });
});

describe("startup guard, DEMO_MODE=true", () => {
  it("passes without any Twilio variable", () => {
    expect(() => assertProductionProviders(noTwilio)).not.toThrow();
  });
  it("also passes when the Twilio variables are present", () => {
    expect(() => assertProductionProviders({ ...base, DEMO_MODE: "true" })).not.toThrow();
  });
  it.each(ALWAYS_REQUIRED_ENV)("still requires %s", (name) => {
    for (const bad of [undefined, "", "   "]) {
      const env = { ...noTwilio };
      if (bad === undefined) delete env[name];
      else env[name] = bad;
      expect(() => assertProductionProviders(env)).toThrow(new RegExp(`${name} is missing or blank`));
    }
  });
  it.each(["mock", "ollama", "MOCK", "something-else"])("still blocks AI_PROVIDER=%s", (ai) => {
    expect(() => assertProductionProviders({ ...noTwilio, AI_PROVIDER: ai })).toThrow(/AI_PROVIDER/);
  });
  it("accepts AI_PROVIDER=gemini and unset", () => {
    expect(() => assertProductionProviders({ ...noTwilio, AI_PROVIDER: "gemini" })).not.toThrow();
  });
  it("still blocks MOCK_TELEPHONY=true", () => {
    expect(() => assertProductionProviders({ ...noTwilio, MOCK_TELEPHONY: "true" })).toThrow(/MOCK_TELEPHONY/);
  });
  it("names variables but never prints values", () => {
    let message = "";
    try {
      assertProductionProviders({ ...noTwilio, AI_PROVIDER: "mock", GEMINI_API_KEY: "" });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("GEMINI_API_KEY");
    for (const v of Object.values(noTwilio)) if (v !== "production" && v !== "true") expect(message).not.toContain(v);
  });
  it("does nothing outside production", () => {
    expect(() => assertProductionProviders({ DEMO_MODE: "true", VERCEL_ENV: "preview" })).not.toThrow();
  });
});

describe("telephony provider choice", () => {
  async function telephonyName(env: Record<string, string>): Promise<string | Error> {
    vi.resetModules();
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const { getTelephony } = await import("@/lib/providers");
      return getTelephony().constructor.name;
    } catch (e) {
      return e as Error;
    }
  }
  it("production with DEMO_MODE=true uses MockTelephony without Twilio credentials", async () => {
    expect(await telephonyName({ VERCEL_ENV: "production", DEMO_MODE: "true", TWILIO_ACCOUNT_SID: "" })).toBe("MockTelephony");
  });
  it("production without DEMO_MODE needs real Twilio (throws without credentials)", async () => {
    const r = await telephonyName({ VERCEL_ENV: "production", DEMO_MODE: "", TWILIO_ACCOUNT_SID: "", TWILIO_AUTH_TOKEN: "" });
    expect(r).toBeInstanceOf(Error);
    expect((r as Error).message).toMatch(/Missing Twilio credentials/);
  });
  it("production with MOCK_TELEPHONY=true is still refused, even in demo mode", async () => {
    const r = await telephonyName({ VERCEL_ENV: "production", DEMO_MODE: "true", MOCK_TELEPHONY: "true" });
    expect((r as Error).message).toMatch(/not allowed in production/);
  });
});