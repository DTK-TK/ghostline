/**
 * Judge bug 2: calls left "In progress" for ever (abandoned dev phone or
 * simulator sessions) showed "Scammer time wasted" like 1518:33.
 *
 *  - sweepStaleCalls() finalizes a call with no activity for 10 minutes as
 *    outcome "abandoned", ended at its last activity
 *  - it runs on /api/calls (loadCallsPage), /api/live (getLivePayload) and the
 *    finalizeCall path; no cron
 *  - time wasted never exceeds the real call duration or TIME_WASTER_SECONDS + 30 s
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const mem = vi.hoisted(() => ({
  calls: [] as Record<string, any>[],
  events: [] as Record<string, any>[],
  alerts: [] as string[],
  reports: [] as string[],
  failList: false,
  seq: 0,
}));

vi.mock("@/lib/db", () => ({
  getOpenCallsStartedBefore: async (cutoff: string, limit = 25) => {
    if (mem.failList) throw new Error("db down");
    return mem.calls
      .filter((c) => c.ended_at === null && Date.parse(c.started_at) <= Date.parse(cutoff))
      .slice(0, limit)
      .map((c) => ({ ...c }));
  },
  getLastEventAt: async (callId: string) => {
    const times = mem.events.filter((e) => e.call_id === callId).map((e) => e.created_at).sort();
    return times.at(-1) ?? null;
  },
  getCallEvents: async (callId: string) => mem.events.filter((e) => e.call_id === callId),
  appendEvent: async (e: Record<string, any>) => {
    const row = { id: String(++mem.seq), created_at: new Date().toISOString(), ...e };
    mem.events.push(row);
    return row;
  },
  updateCall: async (sid: string, patch: Record<string, any>) => {
    const r = mem.calls.find((c) => c.call_sid === sid)!;
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) r[k] = v;
    return { ...r };
  },
  getServedHouseholdId: async () => null,
  getCallById: async () => null,
  getActiveCall: async () => null,
  getFraudReportId: async () => null,
}));
vi.mock("@/lib/alert-call", () => ({
  alertCall: vi.fn(async (id: string) => {
    mem.alerts.push(id);
  }),
}));
vi.mock("@/lib/report", () => ({
  buildAndStoreReport: vi.fn(async (id: string) => {
    mem.reports.push(id);
  }),
}));

import {
  STALE_AFTER_MS,
  SWEEP_THROTTLE_MS,
  isStale,
  lastActivityMs,
  resetSweepThrottle,
  sweepStaleCalls,
  sweepStaleCallsSafe,
} from "@/lib/sweep-stale-calls";
import { finalizeCall } from "@/lib/finalize-call";
import { getLivePayload } from "@/lib/live-poll";
import { loadCallsPage, toCallListRow } from "@/lib/calls-list";
import { MAX_SECONDS, TIME_WASTED_GRACE_SECONDS, displaySeconds, timeWastedSummary } from "@/lib/time-waster";
import { deriveLiveStatus } from "@/lib/live-status";
import type { CallRow } from "@/lib/db";

const T0 = Date.parse("2026-03-01T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

function addCall(over: Record<string, any> = {}): Record<string, any> {
  const row = {
    id: `call-${mem.calls.length + 1}`,
    call_sid: `CA_${mem.calls.length + 1}`,
    household_id: "hh",
    from_number: "+15550100000",
    state: "screening",
    outcome: null,
    ended_at: null,
    started_at: iso(T0),
    risk_score: null,
    risk_level: null,
    claimed_identity: null,
    is_simulated: false,
    ...over,
  };
  mem.calls.push(row);
  return row;
}
function addEvent(call: Record<string, any>, at: number, type = "transcript", payload: Record<string, any> = {}) {
  mem.events.push({ id: String(++mem.seq), call_id: call.id, type, created_at: iso(at), payload: { type, ...payload } });
}
const get = (sid: string) => mem.calls.find((c) => c.call_sid === sid)!;

beforeEach(() => {
  mem.calls = [];
  mem.events = [];
  mem.alerts = [];
  mem.reports = [];
  mem.failList = false;
  resetSweepThrottle();
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sweepStaleCalls", () => {
  it("finalizes a call with no activity for 10 minutes as abandoned, ended at its last activity", async () => {
    const c = addCall();
    addEvent(c, T0 + 1000, "transcript", { speaker: "caller", text: "hi" });
    const now = new Date(T0 + 1000 + 11 * MIN);
    vi.setSystemTime(now);
    expect(await sweepStaleCalls(now)).toBe(1);
    const row = get(c.call_sid);
    expect(row.state).toBe("completed");
    expect(row.outcome).toBe("abandoned");
    expect(row.ended_at).toBe(iso(T0 + 1000)); // the last activity, not "now"
  });

  it("leaves a call with recent activity alone, even if it started long ago", async () => {
    const c = addCall();
    const now = new Date(T0 + 30 * MIN);
    addEvent(c, now.getTime() - 2 * MIN);
    vi.setSystemTime(now);
    expect(await sweepStaleCalls(now)).toBe(0);
    expect(get(c.call_sid).ended_at).toBeNull();
    expect(get(c.call_sid).outcome).toBeNull();
  });

  it("a call with no events at all goes stale from its start time", async () => {
    const c = addCall();
    const now = new Date(T0 + 10 * MIN);
    vi.setSystemTime(now);
    await sweepStaleCalls(now);
    expect(get(c.call_sid).outcome).toBe("abandoned");
    expect(get(c.call_sid).ended_at).toBe(iso(T0));
  });

  it("the boundary is exactly 10 minutes", async () => {
    const a = addCall();
    const b = addCall({ started_at: iso(T0 + 1000) });
    const now = new Date(T0 + STALE_AFTER_MS);
    vi.setSystemTime(now);
    await sweepStaleCalls(now);
    expect(get(a.call_sid).outcome).toBe("abandoned"); // 10:00 quiet
    expect(get(b.call_sid).outcome).toBeNull(); // 9:59 quiet
    expect(isStale(T0, now)).toBe(true);
    expect(isStale(T0 + 1, now)).toBe(false);
  });

  it("does not touch calls that already ended", async () => {
    const c = addCall({ state: "completed", outcome: "blocked", ended_at: iso(T0 + 5000) });
    const now = new Date(T0 + 60 * MIN);
    vi.setSystemTime(now);
    expect(await sweepStaleCalls(now)).toBe(0);
    expect(get(c.call_sid).outcome).toBe("blocked");
  });

  it("closes the persona clock at the last activity: no more 1518:33", async () => {
    const c = addCall({ state: "time_wasted", risk_level: "high", risk_score: 90 });
    addEvent(c, T0, "state_change", { from: "screening", to: "time_wasted", started_at: iso(T0) });
    addEvent(c, T0 + 100_000, "transcript", { speaker: "caller", text: "pay me" });
    const now = new Date(T0 + 1518 * MIN + 33_000); // the reported 1518:33
    vi.setSystemTime(now);
    // Before the sweep the display is already capped, never 91,113 seconds.
    const events = mem.events.filter((e) => e.call_id === c.id);
    expect(timeWastedSummary(events as never, now)!.seconds).toBe(180 + TIME_WASTED_GRACE_SECONDS);
    await sweepStaleCalls(now);
    const after = mem.events.filter((e) => e.call_id === c.id);
    const summary = timeWastedSummary(after as never, now)!;
    expect(summary.running).toBe(false);
    expect(summary.seconds).toBe(100); // ended where the call went quiet
    expect(get(c.call_sid).outcome).toBe("abandoned");
    const exit = after.find((e) => e.type === "state_change" && e.payload.from === "time_wasted")!;
    expect(exit.payload.reason).toBe("abandoned");
    expect(exit.payload.ended_at).toBe(iso(T0 + 100_000));
  });

  it("alerts and reports run through finalizeCall (idempotent, best effort) for a HIGH call", async () => {
    const c = addCall({ state: "time_wasted", risk_level: "high", risk_score: 90 });
    addEvent(c, T0, "state_change", { from: "screening", to: "time_wasted", started_at: iso(T0) });
    const now = new Date(T0 + 11 * MIN);
    vi.setSystemTime(now);
    await sweepStaleCalls(now);
    expect(mem.alerts).toContain(c.id);
    expect(mem.reports).toContain(c.id);
  });

  it("lastActivityMs is the later of the start and the newest event", () => {
    expect(lastActivityMs({ started_at: iso(T0) } as CallRow, null)).toBe(T0);
    expect(lastActivityMs({ started_at: iso(T0) } as CallRow, iso(T0 + 5))).toBe(T0 + 5);
    expect(lastActivityMs({ started_at: iso(T0) } as CallRow, "garbage")).toBe(T0);
  });
});

describe("throttle and safety", () => {
  it("runs at most once per 30 seconds per server instance", async () => {
    addCall();
    const t1 = new Date(T0 + 11 * MIN);
    vi.setSystemTime(t1);
    expect(await sweepStaleCalls(t1)).toBe(1);
    addCall();
    expect(await sweepStaleCalls(new Date(t1.getTime() + SWEEP_THROTTLE_MS - 1))).toBe(0);
    expect(await sweepStaleCalls(new Date(t1.getTime() + SWEEP_THROTTLE_MS))).toBe(1);
  });

  it("sweepStaleCallsSafe never throws", async () => {
    mem.failList = true;
    await expect(sweepStaleCallsSafe(new Date(T0 + 11 * MIN))).resolves.toBe(0);
  });

  it("a call that fails to close does not stop the others", async () => {
    addCall();
    addCall();
    const now = new Date(T0 + 11 * MIN);
    vi.setSystemTime(now);
    const db = await import("@/lib/db");
    const real = db.updateCall;
    let n = 0;
    (db as any).updateCall = async (sid: string, patch: any) => {
      if (n++ === 0) throw new Error("boom");
      return real(sid, patch);
    };
    expect(await sweepStaleCalls(now)).toBe(1);
    (db as any).updateCall = real;
  });
});

describe("where the sweep runs (no cron)", () => {
  it("/api/live: getLivePayload sweeps before it reads", async () => {
    const order: string[] = [];
    const result = await getLivePayload(null, {
      getCallById: async () => null,
      getActiveCall: async () => {
        order.push("read");
        return null;
      },
      getCallEvents: async () => [],
      getFraudReportId: async () => null,
      now: () => new Date(T0),
      sweep: async () => {
        order.push("sweep");
      },
    });
    expect(result.status).toBe(200);
    expect(order).toEqual(["sweep", "read"]);
  });

  it("/api/live: a failing sweep never breaks the response", async () => {
    const result = await getLivePayload(null, {
      getCallById: async () => null,
      getActiveCall: async () => null,
      getCallEvents: async () => [],
      getFraudReportId: async () => null,
      now: () => new Date(T0),
      sweep: async () => {
        throw new Error("boom");
      },
    });
    expect(result.status).toBe(200);
  });

  it("/api/calls and the Calls page: loadCallsPage sweeps first", async () => {
    const stale = addCall();
    const now = new Date(T0 + 11 * MIN);
    vi.setSystemTime(now);
    await loadCallsPage();
    expect(get(stale.call_sid).outcome).toBe("abandoned");
  });

  it("finalizeCall sweeps other stale calls, but not when the sweep itself calls it", async () => {
    const stale = addCall();
    const finishing = addCall({ started_at: iso(T0 + 10 * MIN + 30_000) });
    const now = new Date(T0 + 11 * MIN);
    vi.setSystemTime(now);
    await finalizeCall(finishing as CallRow, { state: "completed", outcome: "ended" });
    expect(get(finishing.call_sid).outcome).toBe("ended");
    expect(get(stale.call_sid).outcome).toBe("abandoned");

    resetSweepThrottle();
    const another = addCall({ started_at: iso(T0) });
    const quiet = addCall({ started_at: iso(T0 + 10 * MIN + 30_000) });
    await finalizeCall(quiet as CallRow, { state: "completed", outcome: "ended" }, { skipSweep: true });
    expect(get(another.call_sid).outcome).toBeNull();
  });
});

describe("time wasted is never longer than the call or TIME_WASTER_SECONDS + 30 s", () => {
  const entry = (startMs: number) => [
    { type: "state_change", payload: { from: "screening", to: "time_wasted", started_at: iso(startMs) }, created_at: iso(startMs) },
  ];

  it("an open call stops counting at the limit plus 30 seconds", () => {
    vi.stubEnv("TIME_WASTER_SECONDS", "60");
    const s = timeWastedSummary(entry(T0) as never, new Date(T0 + 1518 * MIN))!;
    expect(s.seconds).toBe(90);
    vi.unstubAllEnvs();
    expect(timeWastedSummary(entry(T0) as never, new Date(T0 + 1518 * MIN))!.seconds).toBe(MAX_SECONDS + 30);
  });

  it("a call that ended without an exit event stops at the call's end", () => {
    const s = timeWastedSummary(entry(T0) as never, new Date(T0 + 1518 * MIN), { callEndedAt: iso(T0 + 42_000) })!;
    expect(s.seconds).toBe(42);
    expect(s.running).toBe(false);
    expect(s.endedAt).toBe(iso(T0 + 42_000));
  });

  it("an exit event far after the start is also capped", () => {
    const events = [
      ...entry(T0),
      { type: "state_change", payload: { from: "time_wasted", to: "completed", ended_at: iso(T0 + 5000 * 1000) }, created_at: iso(T0 + 5000 * 1000) },
    ];
    expect(timeWastedSummary(events as never, new Date(T0 + 6000 * 1000))!.seconds).toBe(210);
  });

  it("the browser counter is capped too", () => {
    const s = timeWastedSummary(entry(T0) as never, new Date(T0 + 10_000))!;
    expect(displaySeconds(s, T0 + 1518 * MIN)).toBe(210);
    expect(displaySeconds(s, T0 + 5000)).toBe(5);
  });

  it("property: never above the call duration (when it ended) or the limit + 30 s", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 180 }),
        fc.integer({ min: 0, max: 3_000_000 }),
        fc.option(fc.integer({ min: 0, max: 3_000_000 }), { nil: null }),
        (limit, nowOffset, endOffset) => {
          vi.stubEnv("TIME_WASTER_SECONDS", String(limit));
          const callEndedAt = endOffset === null ? null : iso(T0 + endOffset * 1000);
          const s = timeWastedSummary(entry(T0) as never, new Date(T0 + nowOffset * 1000), { callEndedAt })!;
          expect(s.seconds).toBeLessThanOrEqual(limit + 30);
          if (endOffset !== null) expect(s.seconds).toBeLessThanOrEqual(endOffset);
          vi.unstubAllEnvs();
        },
      ),
      { numRuns: 200 },
    );
  });

  it("the Calls list and /live both apply it to an ended call with no exit event", () => {
    const call = {
      id: "c1", started_at: iso(T0), from_number: "+15550100000", claimed_identity: null, risk_level: "high", risk_score: 90,
      outcome: "abandoned", is_simulated: false, state: "completed", ended_at: iso(T0 + 50_000),
    } as unknown as CallRow;
    const events = entry(T0) as never;
    const row = toCallListRow(call, null, events, new Date(T0 + 1518 * MIN));
    expect(row.timeWasted!.seconds).toBe(50);
    expect(row.timeWasted!.running).toBe(false);
    const live = deriveLiveStatus(call, events, T0 + 1518 * MIN);
    expect(live.timeWasted!.seconds).toBe(50);
  });
});
