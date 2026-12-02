/**
 * Wrap-up fix 1: an emergency story from someone claiming to be family
 * (grandchild, grandson, ...) is a "grandparent scam" in the fraud report, the
 * Calls list and the alert SMS, even when the same call also asks for a fee
 * or a payment ("upfront fee scam" was wrong).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const db = vi.hoisted(() => ({
  adminDb: vi.fn(),
  FraudReportSchema: { parse: (x: unknown) => x },
  getCallById: vi.fn(),
  getCallEvents: vi.fn(),
  getFraudReport: vi.fn(),
  createFraudReport: vi.fn(),
}));
vi.mock("@/lib/db", () => db);

const sent = vi.hoisted(() => ({ contexts: [] as Array<Record<string, any>> }));
vi.mock("@/lib/alerts", async (orig) => {
  const real = await orig<typeof import("@/lib/alerts")>();
  return {
    ...real,
    sendAlerts: vi.fn(async (ctx: Record<string, any>) => {
      sent.contexts.push(ctx);
    }),
  };
});

import { GRANDPARENT_SCAM, flagIdsFrom, hasFamilyClaim, scamType, scamTypeFor } from "@/lib/scam-type";
import { buildAndStoreReport, buildCafcText, FraudReportDataSchema } from "@/lib/report";
import { toCallListRow } from "@/lib/calls-list";
import { buildAlertSms, type AlertContext } from "@/lib/alerts";
import { alertCall } from "@/lib/alert-call";
import { SAFE_WORD_CHALLENGE } from "@/lib/safe-word-phase";
import type { CallEventRow, CallRow } from "@/lib/db";

let seq = 0;
const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++seq)).toISOString();
const say = (speaker: "caller" | "system", text: string) =>
  ({ id: `e${seq}`, call_id: "c1", type: "transcript", payload: { type: "transcript", speaker, text }, created_at: at() }) as CallEventRow;
const flag = (id: string) =>
  ({ id: `e${seq}`, call_id: "c1", type: "red_flag", payload: { type: "red_flag", flag: id }, created_at: at() }) as CallEventRow;
const other = (type: string, payload: Record<string, unknown> = {}) =>
  ({ id: `e${seq}`, call_id: "c1", type, payload: { type, ...payload }, created_at: at() }) as CallEventRow;

/** The call from the report: bail money, gift cards, a grandchild in trouble. */
const GRANDPARENT_EVENTS = [
  say("caller", "Grandma it's me, I'm in trouble. I was in an accident and I need bail money."),
  flag("emergency_story"),
  flag("upfront_fee"),
  flag("payment_method"),
  say("system", SAFE_WORD_CHALLENGE),
];

const call = (over: Record<string, unknown> = {}) =>
  ({
    id: "c1",
    call_sid: "CA1",
    started_at: "2026-01-01T00:00:00.000Z",
    from_number: "+15550100000",
    claimed_identity: "grandchild",
    requested_amount: "$2,000",
    payment_method: "gift card",
    risk_score: 90,
    risk_level: "high",
    summary: null,
    is_simulated: false,
    state: "completed",
    ended_at: "2026-01-01T00:05:00.000Z",
    outcome: "blocked",
    ...over,
  }) as unknown as CallRow;

beforeEach(() => {
  sent.contexts = [];
  db.getFraudReport.mockResolvedValue(null);
  db.createFraudReport.mockImplementation(async (r: { report: unknown }) => r);
});

describe("scamType", () => {
  it("emergency story + family claim is a grandparent scam, whatever else was asked for", () => {
    for (const extra of [[], ["upfront_fee"], ["payment_method"], ["upfront_fee", "payment_method", "secrecy", "urgency"]]) {
      expect(scamType({ flags: ["emergency_story", ...extra], claimedIdentity: "grandchild", familyClaim: true })).toBe(GRANDPARENT_SCAM);
    }
  });

  it("the same flags without a family claim stay what they were", () => {
    expect(scamType({ flags: ["emergency_story", "upfront_fee"], claimedIdentity: null, familyClaim: false })).toBe("upfront fee scam");
    expect(scamType({ flags: ["upfront_fee"], claimedIdentity: "grandchild", familyClaim: true })).toBe("upfront fee scam");
    expect(scamType({ flags: ["emergency_story"], claimedIdentity: null, familyClaim: false })).toBe("emergency story scam");
  });

  it("other types are unchanged", () => {
    expect(scamType({ flags: [], claimedIdentity: "CRA agent", familyClaim: false })).toBe("CRA / IRS impersonation");
    expect(scamType({ flags: [], claimedIdentity: "Police officer", familyClaim: false })).toBe("law enforcement impersonation");
    expect(scamType({ flags: ["remote_access"], claimedIdentity: null, familyClaim: false })).toBe("remote access scam");
    expect(scamType({ flags: [], claimedIdentity: null, familyClaim: false })).toBe("suspicious call");
  });

  it("an identity that only contains 'son' in a name is not a family claim ('Jason')", () => {
    expect(hasFamilyClaim("Jason", [])).toBe(false);
    expect(scamType({ flags: ["emergency_story"], claimedIdentity: "Jason", familyClaim: hasFamilyClaim("Jason", []) })).toBe("emergency story scam");
  });

  it("property: emergency_story with a family claim is always a grandparent scam", () => {
    const flagArb = fc.constantFrom("upfront_fee", "payment_method", "credential_request", "government_agency", "too_good_offer", "remote_access", "secrecy", "urgency", "legal_threat");
    fc.assert(
      fc.property(fc.array(flagArb, { maxLength: 8 }), fc.constantFrom("grandchild", "grandson", "granddaughter", "family member", null, "Emma"), (flags, identity) => {
        expect(scamType({ flags: ["emergency_story", ...flags], claimedIdentity: identity, familyClaim: true })).toBe(GRANDPARENT_SCAM);
      }),
    );
  });
});

describe("hasFamilyClaim", () => {
  it.each(["grandchild", "grandson", "granddaughter", "son", "daughter", "child", "family member"])("identity %s", (id) => {
    expect(hasFamilyClaim(id, [])).toBe(true);
  });

  it("the caller's own words", () => {
    expect(hasFamilyClaim(null, [say("caller", "Hi Grandma, it's me.")])).toBe(true);
    expect(hasFamilyClaim(null, [say("caller", "I'm calling about your grandson's prescription.")])).toBe(false);
  });

  it("the safe word challenge, a callback and a safe word attempt only happen after a family claim", () => {
    expect(hasFamilyClaim(null, [say("system", SAFE_WORD_CHALLENGE)])).toBe(true);
    expect(hasFamilyClaim(null, [other("callback_started")])).toBe(true);
    expect(hasFamilyClaim(null, [other("safe_word_attempt", { matched: false })])).toBe(true);
    expect(hasFamilyClaim(null, [say("system", "Could you tell me more about that?")])).toBe(false);
  });

  it("flagIdsFrom reads the red flag events", () => {
    expect(flagIdsFrom(GRANDPARENT_EVENTS)).toEqual(["emergency_story", "upfront_fee", "payment_method"]);
  });
});

describe("the fraud report", () => {
  async function reportFor(c: CallRow, events: CallEventRow[]) {
    db.getCallById.mockResolvedValue(c);
    db.getCallEvents.mockResolvedValue(events);
    const row = (await buildAndStoreReport("c1")) as unknown as { report: Record<string, unknown> };
    return FraudReportDataSchema.parse(row.report);
  }

  it('labels the call "grandparent scam", not "upfront fee scam"', async () => {
    const data = await reportFor(call(), GRANDPARENT_EVENTS);
    expect(data.scam_type).toBe("grandparent scam");
    expect(buildCafcText(data)).toContain("Scam type:           grandparent scam");
  });

  it.each(["grandchild", "grandson", "granddaughter", "family member"])("with the claimed identity %s", async (identity) => {
    expect((await reportFor(call({ claimed_identity: identity }), GRANDPARENT_EVENTS)).scam_type).toBe("grandparent scam");
  });

  it("with no stored identity, the caller's words still show the family claim", async () => {
    const data = await reportFor(call({ claimed_identity: null }), GRANDPARENT_EVENTS);
    expect(data.scam_type).toBe("grandparent scam");
  });

  it("without a family claim, the fee flag still gives the fee label", async () => {
    const events = [say("caller", "Pay the release fee now."), flag("emergency_story"), flag("upfront_fee")];
    expect((await reportFor(call({ claimed_identity: null }), events)).scam_type).toBe("upfront fee scam");
  });
});

describe("the Calls list", () => {
  it("shows the grandparent scam label on a HIGH call", () => {
    expect(toCallListRow(call(), null, GRANDPARENT_EVENTS).scamType).toBe("grandparent scam");
  });
  it("shows it for MEDIUM too, and nothing for a LOW or unscored call", () => {
    expect(toCallListRow(call({ risk_level: "medium" }), null, GRANDPARENT_EVENTS).scamType).toBe("grandparent scam");
    expect(toCallListRow(call({ risk_level: "low" }), null, GRANDPARENT_EVENTS).scamType).toBeNull();
    expect(toCallListRow(call({ risk_level: null }), null, GRANDPARENT_EVENTS).scamType).toBeNull();
  });
  it("is the same label as the report", async () => {
    const row = toCallListRow(call(), null, GRANDPARENT_EVENTS);
    db.getCallById.mockResolvedValue(call());
    db.getCallEvents.mockResolvedValue(GRANDPARENT_EVENTS);
    const stored = (await buildAndStoreReport("c1")) as unknown as { report: { scam_type: string } };
    expect(row.scamType).toBe(stored.report.scam_type);
  });
});

describe("the alert SMS", () => {
  const LINK = "https://ghostline.test/calls/c1";
  const ctx = (over: Partial<AlertContext> = {}): AlertContext => ({
    call: call(),
    level: "high",
    claimedIdentity: "grandchild",
    scamType: "grandparent scam",
    requestedAmount: "$2,000",
    paymentMethod: "gift card",
    safeWordResult: "not asked",
    callbackResult: "not initiated",
    ...over,
  });

  it("says what kind of scam it looks like", () => {
    const sms = buildAlertSms(ctx(), LINK);
    expect(sms).toContain("Looks like a grandparent scam.");
    expect(sms).not.toContain("upfront fee");
  });

  it("stays ASCII, within 320 characters, with the link last and uncut", () => {
    const longWho = "a very long claimed identity ".repeat(10);
    for (const c of [ctx(), ctx({ claimedIdentity: longWho, requestedAmount: "9".repeat(50), paymentMethod: "p".repeat(50) }), ctx({ call: call({ is_simulated: true }) })]) {
      const sms = buildAlertSms(c, LINK);
      expect(sms.length).toBeLessThanOrEqual(320);
      expect(sms).toMatch(/^[\x20-\x7e]+$/);
      expect(sms.endsWith(` ${LINK}`)).toBe(true);
    }
  });

  it('leaves out the vague "suspicious call" and works without a type (older callers)', () => {
    expect(buildAlertSms(ctx({ scamType: "suspicious call" }), LINK)).not.toContain("Looks like");
    expect(buildAlertSms(ctx({ scamType: undefined }), LINK)).not.toContain("Looks like");
    expect(buildAlertSms(ctx({ scamType: null }), LINK)).toMatch(/^GHOSTLINE HIGH: Caller claims to be /);
  });

  it("alertCall puts the grandparent label on the real alert, from the call's events", async () => {
    db.getCallById.mockResolvedValue(call());
    db.getCallEvents.mockResolvedValue(GRANDPARENT_EVENTS);
    await alertCall("c1");
    expect(sent.contexts).toHaveLength(1);
    expect(sent.contexts[0]!.scamType).toBe("grandparent scam");
  });
});

describe("the grandparent simulator scenario (what judges see)", () => {
  it("scenario lines are labelled grandparent scam by the same function", async () => {
    const { SCENARIOS } = await import("@/lib/simulator/scenarios");
    const { scoreRules } = await import("@/lib/scoring/rules");
    const lines = SCENARIOS.grandparent!.lines.map((l) => (l.kind === "speech" ? l.text : ""));
    const rules = scoreRules(lines);
    expect(rules.flags).toContain("emergency_story");
    const events = [...lines.map((t) => say("caller", t)), ...rules.flags.map(flag)];
    expect(scamTypeFor(call({ claimed_identity: null }), events)).toBe("grandparent scam");
  });
});
