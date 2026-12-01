/**
 * Audit fix #34: the production startup guard requires TWILIO_ACCOUNT_SID,
 * TWILIO_PHONE_NUMBER and NEXT_PUBLIC_SUPABASE_URL.
 */
import { describe, it, expect } from "vitest";
import { assertProductionProviders, REQUIRED_PRODUCTION_ENV } from "@/lib/providers/assert";

const prod: Record<string, string> = {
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

describe("required production env", () => {
  it("lists the three new names", () => {
    for (const name of ["TWILIO_ACCOUNT_SID", "TWILIO_PHONE_NUMBER", "NEXT_PUBLIC_SUPABASE_URL"]) {
      expect(REQUIRED_PRODUCTION_ENV).toContain(name);
    }
  });

  it("passes when every required name is set", () => {
    expect(() => assertProductionProviders(prod)).not.toThrow();
  });

  it.each(["TWILIO_ACCOUNT_SID", "TWILIO_PHONE_NUMBER", "NEXT_PUBLIC_SUPABASE_URL"])(
    "throws naming %s when it is missing, blank, or spaces",
    (name) => {
      for (const bad of [undefined, "", "   "]) {
        const env = { ...prod };
        if (bad === undefined) delete env[name];
        else env[name] = bad;
        expect(() => assertProductionProviders(env)).toThrow(new RegExp(`${name} is missing or blank`));
      }
    },
  );

  it("names every missing variable at once and never prints a value", () => {
    const env = { ...prod, TWILIO_ACCOUNT_SID: "", TWILIO_PHONE_NUMBER: "", NEXT_PUBLIC_SUPABASE_URL: "" };
    let message = "";
    try {
      assertProductionProviders(env);
    } catch (e) {
      message = (e as Error).message;
    }
    for (const name of ["TWILIO_ACCOUNT_SID", "TWILIO_PHONE_NUMBER", "NEXT_PUBLIC_SUPABASE_URL"]) {
      expect(message).toContain(name);
    }
    const { VERCEL_ENV: _env, ...secrets } = prod;
    void _env;
    for (const value of Object.values(secrets)) expect(message).not.toContain(value);
  });

  it("does not run outside production, even with all three missing", () => {
    expect(() => assertProductionProviders({ VERCEL_ENV: "preview" })).not.toThrow();
    expect(() => assertProductionProviders({})).not.toThrow();
  });
});