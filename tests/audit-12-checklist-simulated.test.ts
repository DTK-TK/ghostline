/**
 * Audit fix #12: the money-move checklist SMS gets the "SIMULATED:" prefix on
 * simulated calls, like the risk alert.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import fc from "fast-check";

const sent = vi.hoisted(() => [] as { to: string; body: string }[]);

vi.mock("@/lib/providers", () => ({
  getTelephony: () => ({
    sendSms: async (to: string, body: string) => {
      sent.push({ to, body });
    },
  }),
}));
vi.mock("@/lib/db", () => ({
  getHousehold: async () => ({ id: "hh", family_name: "Sun" }),
  getAlertRecipients: async () => [{ id: "m1", name: "Alex", phone: "+15550100001" }],
  getCallbackTargets: async () => [{ id: "m1", name: "Alex", phone: "+15550100001" }],
  claimAlertEvent: async () => true,
  setAlertStatus: async () => undefined,
}));

import { buildChecklistSms, sendAlerts, type AlertContext } from "@/lib/alerts";
import type { CallRow } from "@/lib/db";

const URL = "https://ghostline.example/calls/abc";

describe("buildChecklistSms", () => {
  it("starts with SIMULATED: for a simulated call", () => {
    const sms = buildChecklistSms("Sun", "Alex", "gift card", URL, { simulated: true });
    expect(sms.startsWith("SIMULATED: GHOSTLINE STEPS")).toBe(true);
    expect(sms.endsWith(` ${URL}`)).toBe(true);
  });

  it("has no prefix for a real call, with or without the option", () => {
    expect(buildChecklistSms("Sun", "Alex", "gift card", URL)).toMatch(/^GHOSTLINE STEPS/);
    expect(buildChecklistSms("Sun", "Alex", "gift card", URL, { simulated: false })).not.toContain("SIMULATED");
  });

  it("keeps the whole text within 320 characters with the prefix and long names", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), fc.string({ maxLength: 200 }), fc.boolean(), (family, contact, sim) => {
        const sms = buildChecklistSms(family, contact, "wire transfer", URL, { simulated: sim });
        expect(sms.length).toBeLessThanOrEqual(320);
        expect(sms.startsWith("SIMULATED: ")).toBe(sim);
        expect(sms.endsWith(URL)).toBe(true);
      }),
    );
  });
});

function ctx(simulated: boolean): AlertContext {
  const call: CallRow = {
    id: "00000000-0000-4000-8000-000000000001",
    household_id: "00000000-0000-4000-8000-000000000002",
    call_sid: "CA1",
    from_number: "+15550100000",
    claimed_identity: "CRA",
    state: "completed",
    risk_score: 80,
    risk_level: "high",
    outcome: null,
    started_at: "2026-01-01T00:00:00.000Z",
    ended_at: null,
    summary: null,
    is_simulated: simulated,
    requested_amount: "$500",
    payment_method: "gift card",
  };
  return {
    call,
    level: "high",
    claimedIdentity: "CRA",
    requestedAmount: "$500",
    paymentMethod: "gift card",
    safeWordResult: "failed",
    callbackResult: "denied",
  };
}

describe("sendAlerts", () => {
  beforeEach(() => {
    sent.length = 0;
    vi.stubEnv("PUBLIC_BASE_URL", "https://ghostline.example");
  });

  it("marks both the risk alert and the checklist on a simulated call", async () => {
    await sendAlerts(ctx(true));
    expect(sent).toHaveLength(2);
    expect(sent.every((s) => s.body.startsWith("SIMULATED: "))).toBe(true);
    expect(sent.some((s) => s.body.includes("GHOSTLINE STEPS"))).toBe(true);
  });

  it("marks neither on a real call", async () => {
    await sendAlerts(ctx(false));
    expect(sent).toHaveLength(2);
    expect(sent.some((s) => s.body.includes("SIMULATED"))).toBe(false);
  });
});
