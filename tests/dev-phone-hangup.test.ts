/**
 * POST /api/dev/phone/hangup: Hang up on /dev/phone ends the call on the
 * server at once, through the status webhook's path (handleCallStatus with
 * "completed" -> finalizeCall -> alertCall), and repeats send nothing twice.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const m = vi.hoisted(() => ({
  call: null as Record<string, unknown> | null,
  events: [] as Record<string, unknown>[],
  sms: [] as { to: string; body: string }[],
  updates: [] as Record<string, unknown>[],
  seq: 0,
}));

vi.mock("@/lib/dev-gate", () => ({ devAccessDenied: () => null }));
vi.mock("@/lib/sweep-stale-calls", () => ({ sweepStaleCallsSafe: async () => undefined }));
vi.mock("@/lib/report", () => ({ buildAndStoreReport: vi.fn() }));
vi.mock("@/lib/db", () => ({
  getCallBySid: async (sid: string) => (m.call && m.call["call_sid"] === sid ? { ...m.call } : null),
  getCallById: async () => (m.call ? { ...m.call } : null),
  getCallEvents: async () => m.events,
  updateCall: async (_sid: string, patch: Record<string, unknown>) => {
    m.updates.push(patch);
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) m.call![k] = v;
    return { ...m.call };
  },
  appendEvent: async (e: Record<string, unknown>) => {
    m.events.push({ id: String(++m.seq), created_at: new Date().toISOString(), ...e });
  },
  getHousehold: async () => ({ id: "h1", family_name: "Sun" }),
  getAlertRecipients: async () => [
    { id: "m1", name: "Alex Sun", phone: "+15550100001" },
    { id: "m2", name: "Jordan Sun", phone: "+15550100002" },
  ],
  getCallbackTargets: async () => [],
  setAlertStatus: async () => undefined,
  claimAlertEvent: async (e: { call_id: string; payload: Record<string, unknown> }) => {
    const dup = m.events.some(
      (x) =>
        x["type"] === "alert_sent" &&
        (x["payload"] as Record<string, unknown>)["alert_type"] === e.payload["alert_type"] &&
        (x["payload"] as Record<string, unknown>)["recipient_id"] === e.payload["recipient_id"],
    );
    if (dup) return false;
    m.events.push({ ...e, type: "alert_sent" });
    return true;
  },
}));
vi.mock("@/lib/providers", () => ({
  getTelephony: () => ({ sendSms: async (to: string, body: string) => void m.sms.push({ to, body }) }),
}));

import { POST } from "@/app/api/dev/phone/hangup/route";

const SID = "DEV_1767225600000_AB12CD";
const said = (text: string) => ({ type: "transcript", payload: { speaker: "caller", text } });
const ghost = (text: string) => ({ type: "transcript", payload: { speaker: "system", text } });
const hangUp = (callSid: string = SID) =>
  POST(new Request("http://localhost/api/dev/phone/hangup", { method: "POST", body: JSON.stringify({ callSid }) }));

beforeEach(() => {
  m.sms = [];
  m.updates = [];
  m.events = [];
  m.call = {
    id: "00000000-0000-4000-8000-000000000001",
    household_id: "h1",
    call_sid: SID,
    from_number: "+15550109999",
    state: "screening",
    risk_level: "low",
    risk_score: 10,
    outcome: null,
    ended_at: null,
    claimed_identity: "Maple Clinic",
    summary: null,
    is_simulated: false,
    requested_amount: null,
    payment_method: null,
  };
  vi.stubEnv("PUBLIC_BASE_URL", "https://ghostline.test");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/dev/phone/hangup", () => {
  it("ends the call now and relays the promised message to both family members", async () => {
    m.events = [
      said("Hello, this is Maple Clinic calling for Mrs. Whitfield."),
      said("We are confirming your appointment on Thursday at ten."),
      ghost("Thank you. I'll pass your message on."),
    ];
    const res = await hangUp();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ended: true });
    expect(m.call!["ended_at"]).not.toBeNull();
    expect(m.call!["outcome"]).toBe("dropped"); // left while screening, like the status webhook says
    expect(m.sms.map((s) => s.to).sort()).toEqual(["+15550100001", "+15550100002"]);
    expect(m.sms[0]!.body).toContain('"We are confirming your appointment on Thursday at ten". Risk: LOW.');
  });

  it("is idempotent: hanging up twice sends each text once", async () => {
    m.events = [said("We are confirming your appointment on Thursday at ten."), ghost("Thank you. I'll pass your message on.")];
    await hangUp();
    await hangUp();
    expect(m.sms).toHaveLength(2);
  });

  it("a HIGH call gets the scam alert when the caller hangs up", async () => {
    m.call = { ...m.call!, risk_level: "high", risk_score: 90 };
    m.events = [said("Grandma, I'm in jail, buy gift cards now.")];
    await hangUp();
    expect(m.sms).toHaveLength(2);
    expect(m.sms.every((s) => s.body.startsWith("GHOSTLINE HIGH:"))).toBe(true);
  });

  it("only ends browser-phone calls: real Twilio and simulator sids are refused", async () => {
    for (const sid of ["CA1234567890abcdef", "SIM_doctor_00000000-0000-4000-8000-000000000001", ""]) {
      expect((await hangUp(sid)).status, sid).toBe(400);
    }
    expect(m.updates).toEqual([]);
  });

  it("is a 404 for an unknown call", async () => {
    expect((await hangUp("DEV_1_ZZZZ")).status).toBe(404);
  });

  it("the browser calls it when the call ends, once per call, instead of only changing the screen", () => {
    const client = readFileSync(join(__dirname, "..", "app/dev/phone/phone-client.tsx"), "utf8");
    expect(client).toContain('fetch("/api/dev/phone/hangup"');
    expect(client).toMatch(/endedOnServer\.current === sid/);
  });
});
