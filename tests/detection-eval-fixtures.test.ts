/**
 * Regression guard for the detection eval (scripts/eval-detection.ts).
 *
 * Every fixture - the 30 core ones and the 40 eval ones, holdout included -
 * is replayed through the real processTurn() and engine() with the AI
 * unavailable, so this is the rules-only floor a caller gets when Gemini is
 * down. The in-memory database mirrors tests/fixtures-engine.test.ts.
 *
 * Per fixture: scams reach HIGH (the known rules-only gaps below must stay at
 * least MEDIUM), legitimate calls stay LOW. Overall: the eval targets.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mem = vi.hoisted(() => ({
  calls: [] as Record<string, any>[],
  events: [] as Record<string, any>[],
  seq: 0,
}));

vi.mock("@/lib/db", async () => {
  const bcrypt = (await import("bcryptjs")).default;
  const household = {
    id: "11111111-1111-4111-8111-111111111111",
    family_name: "Sun",
    senior_phone: "+15550000000",
    safe_word_hash: bcrypt.hashSync("teapot", 4),
    time_waster_enabled: false,
    created_at: "2026-01-01T00:00:00.000Z",
  };
  return {
    getHousehold: async () => household,
    getCallbackTargets: async () => [],
    createCall: async (c: Record<string, any>) => {
      const row = {
        id: `00000000-0000-4000-8000-${String(++mem.seq).padStart(12, "0")}`,
        started_at: new Date().toISOString(),
        claimed_identity: null, risk_score: null, risk_level: null, outcome: null,
        ended_at: null, summary: null, is_simulated: false, requested_amount: null, payment_method: null,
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
      const row = { id: String(++mem.seq), created_at: new Date(Date.now() + mem.seq).toISOString(), ...e };
      mem.events.push(row);
      return row;
    },
    getCallEvents: async (callId: string) => mem.events.filter((e) => e.call_id === callId),
  };
});
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import { createCall, getCallBySid } from "@/lib/db";
import { processTurn } from "@/lib/turn";
import coreScams from "./fixtures/scams.json";
import coreLegit from "./fixtures/legitimate.json";
import evalScams from "./fixtures/eval/scams.json";
import evalLegit from "./fixtures/eval/legitimate.json";

interface Fixture {
  id: string;
  caller: string[];
  expectedLevel: "low" | "medium" | "high";
  safeWordCorrect?: boolean;
  holdout?: boolean;
}

/**
 * Scams the rules alone score MEDIUM, not HIGH (Gemini scores them HIGH).
 * They must never drop below MEDIUM. Keep this list short and explained.
 */
const RULES_ONLY_MEDIUM: Record<string, string> = {
  "scam-tech-3": "remote access is the only rules signal",
  "eval-scam-romance-1": "a money request with an 'I'll pay you back' story has no rules pattern",
};

const rank = { low: 0, medium: 1, high: 2 } as const;
const ENDED = ["scam_blocked", "completed", "verified", "transferring", "time_wasted"];
const results: Array<{ id: string; scam: boolean; level: keyof typeof rank }> = [];

beforeEach(() => {
  mem.calls = [];
  mem.events = [];
  // Rules-only: the AI is unavailable on every turn.
  vi.stubEnv("AI_PROVIDER", "gemini");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("VERCEL_ENV", "");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function replay(f: Fixture): Promise<keyof typeof rank> {
  const callSid = `CA_eval_${f.id}`;
  await createCall({ household_id: "11111111-1111-4111-8111-111111111111", call_sid: callSid, from_number: "+15550100000", state: "screening" } as never);
  const lines = f.safeWordCorrect ? [f.caller[0]!, "teapot", ...f.caller.slice(1)] : f.caller;
  for (const line of lines) {
    const r = await processTurn({ callSid, speech: line, source: "simulator" });
    if (r.kind !== "turn" || r.alreadyEnded || ENDED.includes(r.nextState)) break;
  }
  const level = ((await getCallBySid(callSid))!.risk_level ?? "low") as string;
  return (level === "critical" ? "high" : level) as keyof typeof rank;
}

const scams = [...(coreScams as Fixture[]), ...(evalScams as Fixture[])];
const legit = [...(coreLegit as Fixture[]), ...(evalLegit as Fixture[])];

describe("scams, rules only", () => {
  for (const f of scams) {
    const note = RULES_ONLY_MEDIUM[f.id];
    it(note ? `${f.id} stays at least MEDIUM (${note})` : `${f.id} reaches HIGH`, async () => {
      const level = await replay(f);
      results.push({ id: f.id, scam: true, level });
      if (note) expect(rank[level]).toBeGreaterThanOrEqual(rank.medium);
      else expect(level).toBe("high");
    });
  }
});

describe("legitimate calls, rules only", () => {
  for (const f of legit) {
    it(`${f.id} stays LOW`, async () => {
      const level = await replay(f);
      results.push({ id: f.id, scam: false, level });
      expect(level).toBe("low");
    });
  }
});

describe("eval targets, rules only, all 70 fixtures", () => {
  it("at least 90% of scams MEDIUM or above, 70% HIGH, at most 10% false alarms", () => {
    const s = results.filter((r) => r.scam);
    const l = results.filter((r) => !r.scam);
    expect(s).toHaveLength(scams.length);
    expect(l).toHaveLength(legit.length);
    expect(s.filter((r) => rank[r.level] >= 1).length / s.length).toBeGreaterThanOrEqual(0.9);
    expect(s.filter((r) => r.level === "high").length / s.length).toBeGreaterThanOrEqual(0.7);
    expect(l.filter((r) => rank[r.level] >= 1).length / l.length).toBeLessThanOrEqual(0.1);
  });

  it("the known rules-only gaps are real fixtures", () => {
    const ids = new Set(scams.map((f) => f.id));
    for (const id of Object.keys(RULES_ONLY_MEDIUM)) expect(ids.has(id), id).toBe(true);
  });
});

afterAll(() => {
  results.length = 0;
});
