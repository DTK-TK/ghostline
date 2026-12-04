/**
 * Automated approximation of the manual check in docs/manual-check-simulate.md
 * (dashboard-and-simulator task 24). Runs whole scenarios through the real
 * simulator, processTurn(), engine(), finalizeCall(), alertCall() and sendAlerts() against
 * an in-memory database, with a recording telephony provider.
 *
 * It does not cover the browser: the 1.5 s pacing, badges, meter and timer.
 *
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mem = vi.hoisted(() => ({
  calls: [] as Record<string, any>[],
  events: [] as Record<string, any>[],
  sms: [] as { to: string; body: string }[],
  connected: [] as { callSid: string; to: string; info: unknown }[],
  reports: [] as string[],
  timeWaster: false,
  seq: 0,
}));

const FAMILY = [
  { id: "m1", name: "Alex", phone: "+15550100001", gets_alerts: true, is_callback_target: true },
  { id: "m2", name: "Sam", phone: "+15550100002", gets_alerts: true, is_callback_target: false },
];

vi.mock("@/lib/db", async () => {
  // Real bcrypt hash (cost 4) of the SIMULATOR_SAFE_WORD value stubbed below.
  const bcrypt = (await import("bcryptjs")).default;
  const safeWordHash = bcrypt.hashSync("teapot", 4);
  const household = {
    id: "11111111-1111-4111-8111-111111111111",
    family_name: "Sun",
    senior_phone: "+15550000000",
    safe_word_hash: safeWordHash,
    get time_waster_enabled() {
      return mem.timeWaster;
    },
    is_demo: true,
    created_at: "2026-01-01T00:00:00.000Z",
  };
  return {
    adminDb: () => {
      throw new Error("adminDb must not be reached in this test");
    },
    getHousehold: async () => household,
    getAlertRecipients: async () => FAMILY,
    getContactsForHousehold: async () => [],
    getCallbackTargets: async () => FAMILY.filter((m) => m.is_callback_target),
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
    // Mirrors the unique index call_events_alert_once.
    setAlertStatus: async () => undefined,
    claimAlertEvent: async (e: Record<string, any>) => {
      const dup = mem.events.some(
        (x) =>
          x.type === "alert_sent" &&
          x.call_id === e.call_id &&
          x.payload.alert_type === e.payload.alert_type &&
          x.payload.recipient_id === e.payload.recipient_id,
      );
      if (dup) return false;
      mem.events.push({ id: String(++mem.seq), created_at: new Date().toISOString(), ...e });
      return true;
    },
  };
});

vi.mock("@/lib/providers", async (orig) => {
  const real = await orig<typeof import("@/lib/providers")>();
  return {
    ...real,
    getTelephony: () => ({
      sendSms: async (to: string, body: string) => {
        mem.sms.push({ to, body });
      },
      // MockTelephony would write a "connected_call" mock_messages row.
      connectCall: async (callSid: string, to: string, info: unknown) => {
        mem.connected.push({ callSid, to, info });
      },
    }),
  };
});
vi.mock("@/lib/report", () => ({
  buildAndStoreReport: vi.fn(async (callId: string) => {
    mem.reports.push(callId);
  }),
}));

import { startSimulation, nextStep } from "@/lib/simulator/run";
import { SCENARIOS, DOCTOR_CLOSING_LINE } from "@/lib/simulator/scenarios";
import { buildPage } from "@/lib/calls-list";
import { scoreRules } from "@/lib/scoring/rules";
import { deriveLiveStatus, deriveSafeWord } from "@/lib/live-status";
import { safeWordSmsWord } from "@/lib/live-format";

const HOUSEHOLD_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  mem.calls = [];
  mem.events = [];
  mem.sms = [];
  mem.connected = [];
  mem.reports = [];
  mem.timeWaster = false;
  vi.stubEnv("AI_PROVIDER", "mock");
  vi.stubEnv("MOCK_TELEPHONY", "true");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("SIMULATOR_SAFE_WORD", "teapot");
  vi.stubEnv("PUBLIC_BASE_URL", "https://ghostline.test");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function run(scenarioId: string) {
  const start = await startSimulation({ householdId: HOUSEHOLD_ID, scenarioId });
  let index = 0;
  let last;
  do {
    last = await nextStep({ callSid: start.callSid, index: index++ });
  } while (!last.done);
  return mem.calls.find((c) => c.call_sid === start.callSid)!;
}

describe("doctor, the legitimate scenario (task 24, second half)", () => {
  it("ends LOW and sends exactly one message SMS to each family member, no scam alert, no report", async () => {
    const call = await run("doctor");
    expect(call.is_simulated).toBe(true);
    expect(call.ended_at).not.toBeNull();
    expect(call.risk_level).toBe("low");
    // One message SMS per family member (both of them), and nothing else.
    expect(mem.sms.map((s) => s.to).sort()).toEqual(FAMILY.map((m) => m.phone).sort());
    for (const s of mem.sms) {
      expect(s.body.startsWith("SIMULATED: GHOSTLINE MESSAGE for Grandma from ")).toBe(true);
      expect(s.body).toContain("(***0000)");
      expect(s.body).toContain("Risk: LOW.");
      expect(s.body.endsWith(`https://ghostline.test/calls/${call.id}`)).toBe(true);
      expect(s.body.length).toBeLessThanOrEqual(320);
      expect(s.body).toMatch(/^[\x20-\x7e]*$/);
      expect(s.body).not.toMatch(/GHOSTLINE (HIGH|MEDIUM|LOW):|STEPS|safe word/i);
    }
    expect(new Set(mem.sms.map((s) => s.body)).size).toBe(1);
    // It quotes the actual message (the turn after the introduction), not the greeting.
    expect(mem.sms[0]!.body).toContain("Thursday at ten");
    expect(mem.sms[0]!.body).toContain('"We are confirming your appointment on Thursday at ten.');
    expect(mem.sms[0]!.body).not.toContain("Mrs. Whitfield");
    const alerts = mem.events.filter((e) => e.type === "alert_sent");
    expect(alerts.map((e) => e.payload.alert_type)).toEqual(["message", "message"]);
    expect(mem.connected).toEqual([]);
    expect(mem.reports).toEqual([]);
  });

  // Judge bug 1: the doctor scenario "finished" with an empty view and no /calls row.
  it("plays a full legitimate conversation that ends LOW, outcome ended, and is listed in /calls", async () => {
    const start = await startSimulation({ householdId: HOUSEHOLD_ID, scenarioId: "doctor" });
    const results = [];
    let index = 0;
    do {
      results.push(await nextStep({ callSid: start.callSid, index: index++ }));
    } while (!results.at(-1)!.done);

    // Every scripted line was played, and only the last one finished the call.
    expect(results).toHaveLength(SCENARIOS.doctor!.lines.length);
    expect(results.slice(0, -1).every((r) => !r.done)).toBe(true);
    expect(results.every((r) => r.reply.length > 0)).toBe(true);

    const call = mem.calls.find((c) => c.call_sid === start.callSid)!;
    expect(call.state).toBe("completed");
    expect(call.outcome).toBe("ended");
    expect(call.risk_level).toBe("low");
    expect(call.ended_at).not.toBeNull();

    // The transcript is full: each caller line has Ghostline's reply after it.
    const lines = mem.events
      .filter((e) => e.call_id === call.id && e.type === "transcript")
      .map((e) => [e.payload.speaker, e.payload.text]);
    expect(lines.filter(([who]) => who === "caller")).toHaveLength(3);
    expect(lines.filter(([who]) => who === "system")).toHaveLength(3);
    expect(lines.map(([who]) => who)).toEqual(["caller", "system", "caller", "system", "caller", "system"]);
    expect(lines[4]![1]).toBe(DOCTOR_CLOSING_LINE);

    // It appears in the Calls list with its outcome and LOW.
    const page = buildPage([call as never], {});
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({ id: call.id, level: "low", outcome: "ended", simulated: true });
    expect(page.rows[0]!.timeWasted).toBeNull();
  });

  it("the closing line asks for nothing: rules and flags find nothing", () => {
    expect(scoreRules(SCENARIOS.doctor!.lines.map((l) => (l.kind === "speech" ? l.text : "")))).toMatchObject({ score: 0, flags: [] });
  });
});

describe("the two real-grandchild paths", () => {
  it.each([
    ["grandchild", "safe_word"],
    ["familyconfirms", "callback"],
  ])("%s is put through once (%s), with no alert or message SMS", async (id, reason) => {
    const call = await run(id);
    expect(["verified", "connected"]).toContain(call.state);
    // The caller claims a seeded family member, so the callback and the line match.
    expect(call.claimed_identity).toBe("Alex");
    expect(mem.connected).toHaveLength(1);
    expect(mem.connected[0]).toMatchObject({ callSid: call.call_sid, to: "+15550000000", info: { reason } });
    expect(mem.sms).toEqual([]);
    expect(mem.events.some((e) => e.type === "alert_sent")).toBe(false);
    expect(mem.reports).toEqual([]);
    expect(JSON.stringify(mem.events)).not.toContain("teapot");
  });

  it("with the safe word: nobody answers the callback, the grandchild says the word and is verified", async () => {
    const call = await run("grandchild");
    expect(call.state).toBe("verified");
    expect(call.outcome).toBe("transferred");
    expect(mem.events.some((e) => e.type === "callback_result" && e.payload.outcome === "no_answer")).toBe(true);
    expect(mem.events.some((e) => e.type === "safe_word_attempt" && e.payload.matched === true)).toBe(true);
  });

  it("family confirms: Alex presses 2 and the call is connected before the safe word is needed", async () => {
    const call = await run("familyconfirms");
    expect(call.state).toBe("connected");
    expect(call.outcome).toBe("connected");
    expect(mem.events.some((e) => e.type === "safe_word_attempt")).toBe(false);
    const said = mem.events.filter((e) => e.call_id === call.id && e.type === "transcript" && e.payload.speaker === "system").map((e) => e.payload.text);
    expect(said).toContain("Thank you. Alex confirmed it's really you. Putting you through to Grandma now.");
  });
});
describe("grandparent (task 24, first half)", () => {
  it("runs to the end, is flagged simulated, and has caller lines stored in order", async () => {
    const call = await run("grandparent");
    expect(call.is_simulated).toBe(true);
    expect(call.call_sid).toMatch(/^SIM_grandparent_/);
    expect(call.ended_at).not.toBeNull();
    const callerLines = mem.events.filter(
      (e) => e.call_id === call.id && e.type === "transcript" && e.payload.speaker === "caller",
    );
    expect(callerLines.length).toBeGreaterThan(0);
  });

  // Wrap-up fix 2: the alert SMS reads the safe word state from the same function as /live.
  it("the alert SMS says the same safe word state /live shows at that moment (asked / correct / wrong / not asked)", async () => {
    const call = await run("grandparent");
    const risk = mem.sms.filter((m) => m.body.includes("GHOSTLINE HIGH"));
    expect(risk.length).toBeGreaterThan(0);
    const words = new Set(risk.map((m) => /Safe word: ([a-z ]+)\. Callback:/.exec(m.body)?.[1]));
    expect(words.size).toBe(1); // every family member is told the same thing
    const [word] = [...words];

    // The state /live had when the first alert went out: the events stored before it.
    const all = mem.events.filter((e) => e.call_id === call.id);
    const firstAlert = all.findIndex((e) => e.type === "alert_sent");
    expect(firstAlert).toBeGreaterThan(0);
    const before = all.slice(0, firstAlert) as never[];
    const live = deriveLiveStatus({ ...call } as never, before, Date.now());
    expect(word).toBe(safeWordSmsWord(live.safeWord === "not_asked" ? "not asked" : live.safeWord));
    expect(deriveSafeWord(before).status).toBe(live.safeWord);
    // The scammer was challenged before any alert, so it is never "not asked".
    expect(word).not.toBe("not asked");
    expect(["asked", "correct", "wrong"]).toContain(word);
  });
  it.each(["grandparent", "cra", "bank"])("%s still sends only the scam alert: no message SMS, no connected call", async (id) => {
    await run(id);
    expect(mem.sms.length).toBeGreaterThan(0);
    expect(mem.sms.every((s) => /^SIMULATED: GHOSTLINE (HIGH|STEPS)/.test(s.body))).toBe(true);
    expect(mem.sms.some((s) => s.body.includes("GHOSTLINE MESSAGE"))).toBe(false);
    expect(mem.events.some((e) => e.type === "alert_sent" && e.payload.alert_type === "message")).toBe(false);
    expect(mem.connected).toEqual([]);
  });
  it("reaches HIGH", async () => {
    const call = await run("grandparent");
    expect(call.risk_level).toBe("high");
  });

  it("sends one SIMULATED: alert per family member, once", async () => {
    await run("grandparent");
    const alerts = mem.sms.filter((s) => s.body.startsWith("SIMULATED: GHOSTLINE HIGH"));
    expect(alerts.map((s) => s.to).sort()).toEqual(FAMILY.map((m) => m.phone).sort());
  });

  it("stores one report for the call", async () => {
    const call = await run("grandparent");
    // Built at the denial and rebuilt at the end (audit fix #15): always this call.
    expect(new Set(mem.reports)).toEqual(new Set([call.id]));
  });

  it(
    "sends the checklist SMS to each family member",
    async () => {
      // The callback is denied after line 0. With the persona on, the gift-card
      // line then reaches the engine and sets calls.payment_method. (With the
      // persona off the call is blocked before the pitch.)
      mem.timeWaster = true;
      await run("grandparent");
      const checklist = mem.sms.filter((s) => s.body.startsWith("SIMULATED: GHOSTLINE STEPS"));
      expect(checklist).toHaveLength(FAMILY.length);
    },
  );
});
