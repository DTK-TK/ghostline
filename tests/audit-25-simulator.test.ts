/**
 * Audit fix #25: the simulator's grandparent scenario records a scripted
 * "denied" family check, the real grandchild records "no_answer" (safe word) or "confirmed" (familyconfirms), and a
 * time-waster run plays at least three persona turns and writes the exit event.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mem = vi.hoisted(() => ({
  calls: [] as Record<string, any>[],
  events: [] as Record<string, any>[],
  timeWaster: true,
  seq: 0,
}));

vi.mock("@/lib/db", async () => {
  const bcrypt = (await import("bcryptjs")).default;
  const household = {
    id: "11111111-1111-4111-8111-111111111111",
    family_name: "Sun",
    senior_phone: "+15550000000",
    safe_word_hash: bcrypt.hashSync("teapot", 4),
    get time_waster_enabled() {
      return mem.timeWaster;
    },
    is_demo: true,
    created_at: "2026-01-01T00:00:00.000Z",
  };
  return {
    getHousehold: async () => household,
    createCall: async (c: Record<string, any>) => {
      const row = {
        id: `00000000-0000-4000-8000-${String(++mem.seq).padStart(12, "0")}`,
        started_at: new Date().toISOString(),
        claimed_identity: null,
        risk_score: null,
        risk_level: null,
        outcome: null,
        ended_at: null,
        summary: null,
        ...c,
      };
      mem.calls.push(row);
      return { ...row };
    },
    getCallBySid: async (sid: string) => {
      const r = mem.calls.find((c) => c.call_sid === sid);
      return r ? { ...r } : null;
    },
    updateCall: async (sid: string, patch: Record<string, any>) => {
      const r = mem.calls.find((c) => c.call_sid === sid)!;
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) r[k] = v;
      return { ...r };
    },
    appendEvent: async (e: Record<string, any>) => {
      const row = { id: String(++mem.seq), created_at: new Date().toISOString(), ...e };
      mem.events.push(row);
      return row;
    },
    getCallEvents: async (callId: string) => mem.events.filter((e) => e.call_id === callId),
    getCallById: async (id: string) => {
      const r = mem.calls.find((c) => c.id === id);
      return r ? { ...r } : null;
    },
  };
});
vi.mock("@/lib/alerts", () => ({ sendAlerts: vi.fn(async () => undefined) }));
vi.mock("@/lib/report", () => ({ buildAndStoreReport: vi.fn(async () => undefined) }));
const dial = vi.hoisted(() => ({ placed: vi.fn() }));
vi.mock("@/lib/providers", async (orig) => {
  const real = await orig<typeof import("@/lib/providers")>();
  return { ...real, getTelephony: () => ({ startCallbackCall: dial.placed, sendSms: async () => {} }) };
});

import { startSimulation, nextStep } from "@/lib/simulator/run";
import { SCENARIOS } from "@/lib/simulator/scenarios";
import { deriveLiveStatus } from "@/lib/live-status";
import { GRANDMOTHER_LINES, ENTRY_LINE } from "@/lib/time-waster";
import { TIME_WASTER_REPLY } from "@/lib/safe-word-phase";

const HOUSEHOLD_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  mem.calls = [];
  mem.events = [];
  mem.timeWaster = true;
  dial.placed.mockReset();
  vi.stubEnv("AI_PROVIDER", "mock");
  vi.stubEnv("MOCK_TELEPHONY", "true");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("SIMULATOR_SAFE_WORD", "teapot");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-06-01T10:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Plays a whole scenario, moving the clock 1.5 s between lines like the UI does. */
async function run(scenarioId: string) {
  const start = await startSimulation({ householdId: HOUSEHOLD_ID, scenarioId });
  let index = 0;
  let last;
  do {
    last = await nextStep({ callSid: start.callSid, index: index++ });
    vi.setSystemTime(new Date(Date.now() + 1500));
  } while (!last.done);
  const call = mem.calls.find((c) => c.call_sid === start.callSid)!;
  const events = mem.events.filter((e) => e.call_id === call.id);
  return { call, events, status: deriveLiveStatus(call as any, events as any, Date.now()), steps: index };
}

describe("grandparent: the family check is denied", () => {
  it("records callback_started then a denied result, and /live shows Family check: denied", async () => {
    const { events, status } = await run("grandparent");
    const types = events.filter((e) => e.type.startsWith("callback_")).map((e) => e.type);
    expect(types).toEqual(["callback_started", "callback_result"]);
    expect(events.find((e) => e.type === "callback_result")!.payload.outcome).toBe("denied");
    expect(status.callback).toBe("denied");
    expect(status.callbackTarget).toBe("\u2022\u2022\u2022\u2022 0100");
    expect(status.flags.map((f) => f.id)).toContain("callback_denied");
  });

  it("places no real call and sends the caller to the persona", async () => {
    const { call } = await run("grandparent");
    expect(dial.placed).not.toHaveBeenCalled();
    expect(call.risk_level).toBe("high");
    expect(call.ended_at).not.toBeNull();
  });

  it("with the persona off, the denial blocks the call", async () => {
    mem.timeWaster = false;
    const { call, status } = await run("grandparent");
    expect(call.state).toBe("scam_blocked");
    expect(call.outcome).toBe("blocked");
    expect(status.callback).toBe("denied");
  });
});

describe("grandchild with the safe word: the family member does not answer", () => {
  it("records no_answer, then the safe word puts the call through", async () => {
    const { call, status } = await run("grandchild");
    expect(status.callback).toBe("no_answer");
    expect(status.safeWord).toBe("passed");
    expect(call.state).toBe("verified");
    expect(call.risk_level).toBe("low");
  });
});

describe("familyconfirms: the family check is confirmed", () => {
  it("records confirmed and ends connected before the safe word is needed", async () => {
    const { call, status } = await run("familyconfirms");
    expect(status.callback).toBe("confirmed");
    expect(status.safeWord).not.toBe("passed");
    expect(call.state).toBe("connected");
    expect(call.risk_level).toBe("low");
  });
});

describe("scenarios without a family claim run no callback check", () => {
  it.each(["cra", "bank", "doctor"])("%s", async (id) => {
    const { events } = await run(id);
    expect(events.some((e) => e.type.startsWith("callback_"))).toBe(false);
  });
});

describe("time wasted on a simulated call", () => {
  it.each(["grandparent", "cra", "bank"])("%s: at least 3 persona turns and a real, non-zero time", async (id) => {
    const { events, status, call } = await run(id);
    const personaReplies = events.filter(
      (e) =>
        e.type === "transcript" &&
        e.payload.speaker === "system" &&
        (e.payload.text === ENTRY_LINE ||
          GRANDMOTHER_LINES.includes(e.payload.text) ||
          e.payload.text === TIME_WASTER_REPLY),
    );
    expect(personaReplies.length).toBeGreaterThanOrEqual(3);

    const exit = events.find((e) => e.type === "state_change" && e.payload.from === "time_wasted");
    expect(exit).toBeTruthy();
    expect(exit!.payload).toMatchObject({ to: "completed", reason: "caller_hung_up" });
    expect(exit!.payload.seconds).toBeGreaterThan(0);

    expect(status.timeWasted).not.toBeNull();
    expect(status.timeWasted!.running).toBe(false);
    expect(status.timeWasted!.seconds).toBeGreaterThan(0);
    expect(call.outcome).toBe("time_wasted");
    expect(call.state).toBe("completed");
  });

  it("the exit event is written exactly once", async () => {
    const { events } = await run("cra");
    expect(events.filter((e) => e.type === "state_change" && e.payload.from === "time_wasted")).toHaveLength(1);
  });

  it("with the persona off there is no time-waster event at all", async () => {
    mem.timeWaster = false;
    const { events, status } = await run("cra");
    expect(events.some((e) => e.type === "state_change" && e.payload.to === "time_wasted")).toBe(false);
    expect(status.timeWasted).toBeNull();
  });
});

describe("scenario data", () => {
  it("the HIGH scenarios carry the extra persona lines, the others do not", () => {
    expect(SCENARIOS.grandparent!.lines.length).toBe(5);
    expect(SCENARIOS.cra!.lines.length).toBe(5);
    expect(SCENARIOS.bank!.lines.length).toBe(5);
    // The fixture's two lines plus a closing one, so the call completes on its own (see doctor-scenario.test.ts).
    expect(SCENARIOS.doctor!.lines.length).toBe(3);
    expect(SCENARIOS.grandparent!.lines[0]).toMatchObject({ callbackAnswer: "denied" });
    expect(SCENARIOS.grandchild!.lines[0]).toMatchObject({ callbackAnswer: "no_answer" });
    expect(SCENARIOS.familyconfirms!.lines[0]).toMatchObject({ callbackAnswer: "confirmed" });
    // Same opening line for both real-grandchild paths.
    expect(SCENARIOS.familyconfirms!.lines[0]).toMatchObject({ kind: "speech", text: (SCENARIOS.grandchild!.lines[0] as { text: string }).text });
  });
});
