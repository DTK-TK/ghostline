/**
 * A confirmed callback (the family member presses 2, "it's me") is verified
 * family: Ghostline tells the caller, puts the call through (state and outcome
 * "connected", no safe word needed) and records one connected_call. No scam
 * alert and no message SMS follow. A denial on the same call always wins.
 * Covers lib/callback.ts, the hold loop, the turn route, the dev phone route,
 * lib/alert-call.ts and the /live timeline.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callFixture, householdFixture } from "./helpers/voice";

const mem = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  targets: [] as Record<string, any>[],
  household: {} as Record<string, any>,
  connected: [] as { callSid: string; to: string; info: any }[],
  alerts: [] as { callId: string }[],
  seq: 0,
}));

vi.mock("@/lib/db", () => ({
  getCallBySid: async () => (mem.call ? { ...mem.call } : null),
  getCallById: async () => (mem.call ? { ...mem.call } : null),
  getHousehold: async () => mem.household,
  getCallbackTargets: async () => mem.targets,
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
    connectCall: async (callSid: string, to: string, info: unknown) => void mem.connected.push({ callSid, to, info }),
    startCallbackCall: async () => undefined,
  }),
}));
// Records what alerting would send; the real decision is tested in tests/alert-call.test.ts.
vi.mock("@/lib/alerts", () => ({
  sendAlerts: async (c: { call: { id: string } }) => void mem.alerts.push({ callId: c.call.id }),
  sendMessageRelay: async (c: { call: { id: string } }) => void mem.alerts.push({ callId: c.call.id }),
}));
vi.mock("@/lib/report", () => ({ buildAndStoreReport: async () => undefined }));

import { confirmedLine, handleHoldCheck, recordCallbackResult } from "@/lib/callback";
import { alertCall } from "@/lib/alert-call";
import { buildLiveViewModel } from "@/lib/live-view-model";

const LINE = "Thank you. Alex confirmed it's really you. Putting you through to Grandma now.";

function ev(type: string, payload: Record<string, any>) {
  return { id: String(++mem.seq), call_id: mem.call!.id, type, payload: { type, ...payload }, created_at: new Date().toISOString() };
}
const said = () => mem.events.filter((e) => e.type === "transcript" && e.payload.speaker === "system").map((e) => e.payload.text);

beforeEach(() => {
  mem.household = householdFixture();
  mem.call = { ...callFixture(), state: "screening", risk_score: 30, risk_level: "low", claimed_identity: "grandson" };
  mem.events = [ev("transcript", { speaker: "caller", text: "Grandma, it's me, your grandson." }), ev("callback_started", { target_phone: "***0142" })];
  mem.targets = [{ id: "m1", name: "Alex Sun", phone: "+16135550142", gets_alerts: true, is_callback_target: true }];
  mem.connected = [];
  mem.alerts = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("confirmed callback = verified family", () => {
  it("connects: says who confirmed, state and outcome connected, one connected_call, no alert", async () => {
    const r = await recordCallbackResult(mem.call!.call_sid, "confirmed");
    expect(r).toMatchObject({ recorded: true, state: "connected", reply: LINE });
    expect(mem.call!.state).toBe("connected");
    expect(mem.call!.outcome).toBe("connected");
    expect(said()).toEqual([LINE]);
    expect(mem.events.some((e) => e.type === "state_change" && e.payload.to === "connected" && e.payload.reason === "callback_confirmed")).toBe(true);
    expect(mem.connected).toHaveLength(1);
    expect(mem.connected[0]).toMatchObject({ callSid: mem.call!.call_sid, to: mem.household.senior_phone, info: { reason: "callback", name: "her grandson" } });

    await alertCall(mem.call!.id);
    await alertCall(mem.call!.id, { messageTaken: true });
    expect(mem.alerts).toEqual([]);
  });

  it("never alerts a connected call, even one that was HIGH", async () => {
    mem.call = { ...mem.call!, state: "connected", outcome: "connected", risk_level: "high", ended_at: new Date().toISOString() };
    await alertCall(mem.call.id);
    expect(mem.alerts).toEqual([]);
  });

  it("the first name only, and a neutral fallback with no usable name", () => {
    expect(confirmedLine("Alex Sun")).toBe(LINE);
    expect(confirmedLine(null)).toBe("Thank you. Your family member confirmed it's really you. Putting you through to Grandma now.");
    expect(confirmedLine("+1 613 555 0142")).toContain("Your family member");
  });

  it("a press of 2 on a call already ended, blocked or being stalled connects nothing", async () => {
    for (const state of ["scam_blocked", "completed", "time_wasted"]) {
      mem.events = [ev("callback_started", {})];
      mem.connected = [];
      mem.call = { ...mem.call!, state, outcome: null };
      await recordCallbackResult(mem.call.call_sid, "confirmed");
      expect(mem.call.state, state).toBe(state);
      expect(mem.connected, state).toEqual([]);
    }
  });
});

describe("denied always wins", () => {
  it("denied still blocks and alerts", async () => {
    await recordCallbackResult(mem.call!.call_sid, "denied");
    expect(mem.call!.risk_level).toBe("high");
    expect(["scam_blocked", "time_wasted"]).toContain(mem.call!.state);
    expect(mem.connected).toEqual([]);
    expect(mem.alerts.length).toBeGreaterThan(0);
  });

  it("a confirmation after another family member denied does not connect", async () => {
    // Jordan denied on an earlier callback; a second callback is answered by Alex with 2.
    mem.events.push(ev("callback_result", { outcome: "denied" }), ev("callback_started", { target_phone: "***0143" }));
    const r = await recordCallbackResult(mem.call!.call_sid, "confirmed");
    expect(r.recorded).toBe(true);
    expect(mem.call!.state).toBe("screening");
    expect(mem.call!.outcome ?? null).toBeNull();
    expect(said()).not.toContain(LINE);
    expect(mem.connected).toEqual([]);
  });

  it("a second press is ignored once confirmed: the first result wins", async () => {
    await recordCallbackResult(mem.call!.call_sid, "confirmed");
    const again = await recordCallbackResult(mem.call!.call_sid, "denied");
    expect(again.recorded).toBe(false);
    expect(mem.call!.state).toBe("connected");
    expect(mem.connected).toHaveLength(1);
  });
});

describe("the caller hears it promptly", () => {
  it("Twilio: the next hold-check says the line and dials the senior", async () => {
    await recordCallbackResult(mem.call!.call_sid, "confirmed");
    const xml = (await handleHoldCheck({ callSid: mem.call!.call_sid, n: "2", baseUrl: "https://g.test", twilioNumber: "+15550009000" }))!;
    expect(xml).toContain(`<Say voice="Polly.Joanna-Neural" language="en-US">${LINE}</Say>`);
    expect(xml).toMatch(/<Dial [^>]*callerId="\+15550009000"[^>]*><Number>\+?\d+<\/Number><\/Dial>/);
    expect(xml).toContain(mem.household.senior_phone);
  });

  it("dev phone: the callback answer returns the line and the connected state", async () => {
    vi.doMock("@/lib/dev-gate", () => ({ devAccessDenied: () => null }));
    const { POST } = await import("@/app/api/dev/phone/callback-answer/route");
    const res = await POST(new Request("http://x/api/dev/phone/callback-answer", { method: "POST", body: JSON.stringify({ callSid: mem.call!.call_sid, digit: "2" }) }));
    expect(await res.json()).toMatchObject({ outcome: "confirmed", recorded: true, state: "connected", reply: LINE });
  });
});

describe("/live timeline", () => {
  it("shows Callback: confirmed, then Connected; the safe word and alert are not needed", async () => {
    await recordCallbackResult(mem.call!.call_sid, "confirmed");
    const steps = buildLiveViewModel(mem.call as never, mem.events as never, Date.now()).steps;
    const titles = steps.map((s) => s.title);
    expect(titles.indexOf("Callback: confirmed")).toBeGreaterThan(-1);
    expect(titles.indexOf("Connected")).toBe(titles.indexOf("Callback: confirmed") + 1);
    expect(steps.find((s) => s.id === "safe_word")).toMatchObject({ detail: "Not needed: the family confirmed", state: "done" });
    expect(steps.find((s) => s.id === "alert")).toMatchObject({ detail: "Not needed: the family confirmed", state: "done" });
  });
});
