/**
 * Audit fix #9: empty speech during the safe-word challenge is silence, not
 * an attempt. Re-ask once; two silences end the call; no +50.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";

const mem = vi.hoisted(() => ({ calls: [] as Record<string, any>[], events: [] as Record<string, any>[], seq: 0 }));

vi.mock("@/lib/db", async () => {
  const bcryptjs = (await import("bcryptjs")).default;
  const household = {
    id: "11111111-1111-4111-8111-111111111111",
    family_name: "Sun",
    senior_phone: "+15550000000",
    safe_word_hash: bcryptjs.hashSync("teapot", 4),
    time_waster_enabled: false,
  };
  return {
    getHousehold: async () => household,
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
      const row = { id: String(++mem.seq), created_at: new Date(1_700_000_000_000 + mem.seq * 1000).toISOString(), ...e };
      mem.events.push(row);
      return row;
    },
    getCallEvents: async (callId: string) => mem.events.filter((e) => e.call_id === callId),
    getCallbackTargets: async () => [],
  };
});
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import { processTurn } from "@/lib/turn";
import { SAFE_WORD_CHALLENGE, SAFE_WORD_RETRY } from "@/lib/safe-word-phase";

const SID = "CA_CHALLENGE_1";
let callId = "";

beforeEach(() => {
  mem.calls = [];
  mem.events = [];
  callId = "00000000-0000-4000-8000-000000000001";
  mem.calls.push({
    id: callId,
    household_id: "11111111-1111-4111-8111-111111111111",
    call_sid: SID,
    from_number: "+15550009999",
    state: "screening",
    risk_score: 30,
    risk_level: "low",
    outcome: null,
    ended_at: null,
    claimed_identity: null,
    summary: null,
    is_simulated: false,
  });
  // The challenge was just asked.
  mem.events.push({
    id: "c0",
    call_id: callId,
    type: "transcript",
    payload: { type: "transcript", speaker: "system", text: SAFE_WORD_CHALLENGE },
    created_at: new Date(1_700_000_000_000).toISOString(),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const attempts = () => mem.events.filter((e) => e.type === "safe_word_attempt");
const callerText = () =>
  mem.events.filter((e) => e.type === "transcript" && e.payload.speaker === "caller").map((e) => e.payload.text);

describe("silence in the safe-word challenge", () => {
  it("first silence re-asks, writes no attempt, adds no points and keeps the call going", async () => {
    const r = await processTurn({ callSid: SID, speech: "", source: "twilio" });
    if (r.kind !== "turn") throw new Error("expected a turn");
    expect(r.reply).toBe(SAFE_WORD_RETRY);
    expect(r.nextState).toBe("screening");
    expect(r.silenceHangup).toBe(false);
    expect(attempts()).toEqual([]);
    expect(mem.events.some((e) => e.type === "red_flag")).toBe(false);
    expect(mem.calls[0]!.risk_score).toBe(30);
    expect(mem.calls[0]!.risk_level).toBe("low");
    // Stored as silence, not as an attempt placeholder.
    expect(callerText()).toEqual([""]);
  });

  it("two silences in a row end the call politely, still without an attempt", async () => {
    await processTurn({ callSid: SID, speech: "", source: "twilio" });
    const second = await processTurn({ callSid: SID, speech: "", source: "twilio" });
    if (second.kind !== "turn") throw new Error("expected a turn");
    expect(second.silenceHangup).toBe(true);
    expect(second.nextState).toBe("completed");
    expect(mem.calls[0]!.state).toBe("completed");
    expect(mem.calls[0]!.outcome).toBe("dropped");
    expect(attempts()).toEqual([]);
    expect(mem.calls[0]!.risk_score).toBe(30);
  });

  it("a real wrong answer after one silence is the first attempt (+50 once)", async () => {
    await processTurn({ callSid: SID, speech: "", source: "twilio" });
    await processTurn({ callSid: SID, speech: "pineapple", source: "twilio" });
    expect(attempts()).toHaveLength(1);
    expect(attempts()[0]!.payload.matched).toBe(false);
    // +50 for the one failed attempt (rules 0 + 50), never 50 for the silence as well.
    expect(mem.calls[0]!.risk_score).toBe(50);
    expect(JSON.stringify(mem.events)).not.toMatch(/pineapple/);
  });

  it("the right word after one silence is accepted", async () => {
    await processTurn({ callSid: SID, speech: "", source: "twilio" });
    // The engine needs two caller turns before it verifies; the silent turn counts as a turn.
    const r = await processTurn({ callSid: SID, speech: "teapot", source: "twilio" });
    if (r.kind !== "turn") throw new Error("expected a turn");
    expect(attempts()).toHaveLength(1);
    expect(attempts()[0]!.payload.matched).toBe(true);
  });
});

describe("sanity: the hash fixture is real", () => {
  it("compares", () => {
    expect(bcrypt.compareSync("teapot", bcrypt.hashSync("teapot", 4))).toBe(true);
  });
});
