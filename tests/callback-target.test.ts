/**
 * The callback phones the family member whose name the caller claimed, and
 * "X confirmed it's really you" names that same person. With no match, the
 * household's callback target is phoned, as before. Also: a call put through
 * by the safe word (verified) reads the same as one put through by a
 * confirmed callback (connected) on /live, in the Calls list and the details.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callFixture, householdFixture } from "./helpers/voice";

const mem = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  household: {} as Record<string, any>,
  dialled: [] as { to: string; name: string }[],
  seq: 0,
}));

const ALEX = { id: "m1", name: "Alex Sun", phone: "+16135550101", gets_alerts: true, is_callback_target: true };
const JORDAN = { id: "m2", name: "Jordan Sun", phone: "+16135550102", gets_alerts: true, is_callback_target: false };

vi.mock("@/lib/db", () => ({
  getCallBySid: async () => (mem.call ? { ...mem.call } : null),
  getCallById: async () => (mem.call ? { ...mem.call } : null),
  getHousehold: async () => mem.household,
  getFamilyMembers: async () => [ALEX, JORDAN],
  getCallbackTargets: async () => [ALEX],
  getCallEvents: async () => mem.events.slice(),
  appendEvent: async (e: Record<string, any>) => {
    const row = { id: String(++mem.seq), created_at: new Date().toISOString(), ...e };
    mem.events.push(row);
    return row;
  },
  updateCall: async (_sid: string, patch: Record<string, any>) => {
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) mem.call![k] = v;
    return { ...mem.call };
  },
}));
vi.mock("@/lib/providers", () => ({
  getTelephony: () => ({
    startCallbackCall: async (to: string, _sid: string, name: string) => void mem.dialled.push({ to, name }),
    connectCall: async () => undefined,
  }),
}));
vi.mock("@/lib/alerts", () => ({ sendAlerts: async () => undefined, sendMessageRelay: async () => undefined }));
vi.mock("@/lib/report", () => ({ buildAndStoreReport: async () => undefined }));

import { pickCallbackTarget, recordCallbackResult, startCallback } from "@/lib/callback";
import { buildLiveViewModel } from "@/lib/live-view-model";
import { outcomeLabel, outcomeText } from "@/lib/call-timeline";
import { stateText } from "@/lib/live-format";
import { GRANDCHILD_OPENING_LINE, SCENARIOS } from "@/lib/simulator/scenarios";
import { extractClaimedIdentity } from "@/lib/claimed-identity";

beforeEach(() => {
  mem.household = householdFixture();
  mem.call = { ...callFixture(), state: "screening", risk_score: 20, risk_level: "low" };
  mem.events = [];
  mem.dialled = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("pickCallbackTarget", () => {
  it("phones the family member whose first name was claimed, even if they are not the callback target", async () => {
    expect(await pickCallbackTarget("h", "Jordan")).toBe(JORDAN);
    expect(await pickCallbackTarget("h", "jordan sun")).toBe(JORDAN);
    expect(await pickCallbackTarget("h", "Alex")).toBe(ALEX);
  });
  it("falls back to the callback target with no name or no match", async () => {
    for (const claim of [null, "", "Emma", "someone", "grandson"]) {
      expect(await pickCallbackTarget("h", claim), String(claim)).toBe(ALEX);
    }
  });
});

describe("the callback and the confirmation name the claimed person", () => {
  it("'it's Jordan': Jordan is phoned, and Jordan is named when they press 2", async () => {
    mem.call = { ...mem.call!, claimed_identity: "Jordan" };
    expect(await startCallback({ call: mem.call as never, household: mem.household as never, claimedName: "Jordan" })).toBe("started");
    expect(mem.dialled).toEqual([{ to: JORDAN.phone, name: "Jordan" }]);
    const r = await recordCallbackResult(mem.call.call_sid, "confirmed");
    expect(r.reply).toBe("Thank you. Jordan confirmed it's really you. Putting you through to Grandma now.");
  });
});

describe("both real-grandchild scenarios claim Alex", () => {
  it("open with the agreed line, which the engine reads as the claim 'Alex'", () => {
    expect(GRANDCHILD_OPENING_LINE).toBe("Hi Grandma, it's Alex. I'm coming to visit on Saturday.");
    for (const id of ["grandchild", "familyconfirms"]) {
      expect(SCENARIOS[id]!.lines[0], id).toMatchObject({ kind: "speech", text: GRANDCHILD_OPENING_LINE });
    }
    expect(extractClaimedIdentity(GRANDCHILD_OPENING_LINE)).toBe("Alex");
  });
});

describe("verified and connected read the same", () => {
  const ev = (type: string, payload: Record<string, any>) => ({ id: String(++mem.seq), call_id: "c", type, payload: { type, ...payload }, created_at: new Date().toISOString() });

  it("/live: safe word Correct answer, then Connected, and no family alert needed", () => {
    const call = { ...mem.call!, state: "verified", claimed_identity: "Alex" };
    const events = [
      ev("transcript", { speaker: "caller", text: GRANDCHILD_OPENING_LINE }),
      ev("safe_word_attempt", { matched: true }),
    ];
    const steps = buildLiveViewModel(call as never, events as never, Date.now()).steps;
    const ids = steps.map((s) => s.id);
    expect(steps.find((s) => s.id === "safe_word")).toMatchObject({ detail: "Correct answer", state: "done" });
    expect(steps.find((s) => s.id === "connected")).toMatchObject({ title: "Connected", detail: "Put through to Grandma", state: "done" });
    expect(ids.indexOf("connected")).toBeGreaterThan(ids.indexOf("safe_word"));
    expect(steps.find((s) => s.id === "alert")).toMatchObject({ detail: "Not needed: safe word correct", state: "done" });
  });

  it("Calls list, call details and the state line use one label", () => {
    expect(outcomeLabel("transferred")).toBe("Put through to Grandma");
    expect(outcomeLabel("connected")).toBe("Put through to Grandma");
    expect(outcomeLabel(null)).toBe("In progress");
    expect(outcomeLabel("blocked")).toBe("Call not connected");
    expect(outcomeText("transferred", true)).toBe(outcomeText("connected", true));
    expect(stateText("verified")).toBe(stateText("connected"));
  });
});
