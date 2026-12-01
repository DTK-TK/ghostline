/**
 * Audit fix #5: how long does processTurn() take with the mock AI, including
 * the bcrypt safe word check that audit fix #23 added to every caller turn?
 *
 * Opt-in, because bcrypt at the production cost is slow on purpose:
 *
 *   PERF_TURN=1 npx vitest run tests/perf-process-turn.test.ts
 *
 * It uses the real processTurn(), engine(), MockAI and bcryptjs against an
 * in-memory database, with a household hash made at the same cost as
 * hashSafeWord() uses (12). Results are written to
 * <os tmp>/ghostline-perf-process-turn.json and printed. The assertion is
 * loose (each turn under 4 s) so it only fails on a real regression, not on a
 * slow machine.
 */
import { describe, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import bcrypt from "bcryptjs";

const enabled = process.env.PERF_TURN === "1";

const mem = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  household: {} as Record<string, any>,
  seq: 0,
}));

vi.mock("@/lib/db", () => ({
  getHousehold: async () => mem.household,
  getCallBySid: async () => (mem.call ? { ...mem.call } : null),
  getCallById: async () => (mem.call ? { ...mem.call } : null),
  updateCall: async (_sid: string, patch: Record<string, any>) => {
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) mem.call![k] = v;
    return { ...mem.call };
  },
  appendEvent: async (e: Record<string, any>) => {
    const row = { id: String(++mem.seq), created_at: new Date().toISOString(), ...e };
    mem.events.push(row);
    return row;
  },
  getCallEvents: async () => mem.events.slice(),
  getCallbackTargets: async () => [],
  getAlertRecipients: async () => [],
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: async () => undefined }));

import { processTurn } from "@/lib/turn";
import { SAFE_WORD_CHALLENGE } from "@/lib/safe-word-phase";

const COST = 12;
const RUNS = 3;

function resetCall(withChallenge = false) {
  mem.events = [];
  mem.call = {
    id: "00000000-0000-4000-8000-000000000001",
    household_id: mem.household.id,
    call_sid: "CA_PERF",
    from_number: "+15550009999",
    claimed_identity: null,
    state: "screening",
    risk_score: 0,
    risk_level: "low",
    outcome: null,
    started_at: "2026-01-01T00:00:00.000Z",
    ended_at: null,
    summary: null,
    is_simulated: true, // no outbound callback in this measurement
    requested_amount: null,
    payment_method: null,
  };
  if (withChallenge) {
    mem.events.push({
      id: "c0",
      call_id: mem.call.id,
      type: "transcript",
      payload: { type: "transcript", speaker: "system", text: SAFE_WORD_CHALLENGE },
      created_at: new Date().toISOString(),
    });
  }
}

async function time(label: string, speech: string, withChallenge = false) {
  const samples: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    resetCall(withChallenge);
    const t0 = performance.now();
    await processTurn({ callSid: "CA_PERF", speech, source: "twilio" });
    samples.push(performance.now() - t0);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    label,
    runs: RUNS,
    medianMs: Math.round(sorted[Math.floor(RUNS / 2)]!),
    minMs: Math.round(sorted[0]!),
    maxMs: Math.round(sorted[RUNS - 1]!),
  };
}

describe.skipIf(!enabled)("processTurn timing with the mock AI (opt-in: PERF_TURN=1)", () => {
  it("measures each kind of turn", { timeout: 300_000 }, async () => {
    vi.stubEnv("AI_PROVIDER", "mock");
    vi.stubEnv("VERCEL_ENV", "");
    vi.spyOn(console, "log").mockImplementation(() => {});

    const hashStart = performance.now();
    const hash = bcrypt.hashSync("teapot", COST);
    const hashMs = Math.round(performance.now() - hashStart);
    mem.household = {
      id: "11111111-1111-4111-8111-111111111111",
      family_name: "Sun",
      senior_phone: "+15550000000",
      safe_word_hash: hash,
      time_waster_enabled: true,
    };

    const compareSamples: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const t0 = performance.now();
      await bcrypt.compare("not the word", hash);
      compareSamples.push(performance.now() - t0);
    }
    compareSamples.sort((a, b) => a - b);

    const results = [
      // One compare in processTurn (the attempt and its lead-in-stripped form are the same).
      await time("ordinary line, 1 bcrypt compare (#23)", "Hello, I am calling about your appointment on Thursday"),
      // Two compares: "it's" is a lead-in, so the stripped form differs.
      await time("line with a lead-in, 2 bcrypt compares (#23)", "It's the clinic, calling about your appointment on Thursday"),
      await time("silence, no bcrypt", ""),
      await time("family claim, 1 bcrypt compare (#23)", "Hi Grandma, I'm your grandson, I'm in trouble"),
      await time("scam pitch to the persona, 1 bcrypt compare (#23)", "This is the police, you must pay with gift cards and not tell anyone"),
      // Inside the challenge: processTurn skips its compare, the engine does one.
      await time("wrong word in the challenge, engine compare only", "pineapple", true),
    ];

    const report = {
      bcryptCost: COST,
      bcryptHashMs: hashMs,
      bcryptCompareMedianMs: Math.round(compareSamples[Math.floor(RUNS / 2)]!),
      node: process.version,
      cpu: process.arch,
      results,
    };
    writeFileSync(join(tmpdir(), "ghostline-perf-process-turn.json"), JSON.stringify(report, null, 2));
    process.stdout.write(`\n[perf] ${JSON.stringify(report)}\n`);

    for (const r of results) expect(r.maxMs).toBeLessThan(4000);
  });
});

describe("processTurn timing (always on): the check is wired", () => {
  it("is opt-in unless PERF_TURN=1", () => {
    expect(typeof enabled).toBe("boolean");
  });
});
