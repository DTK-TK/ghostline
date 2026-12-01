/**
 * Audit fix #15: finalizeCall rebuilds the fraud report so it includes the
 * full transcript, including the persona part said after the first report.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const store = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  report: null as Record<string, any> | null,
  creates: 0,
  updates: 0,
  /** Another writer (the denial report) wins the insert between our read and our write. */
  race: false,
  reads: 0,
}));

vi.mock("@/lib/db", async () => {
  const real = await vi.importActual<typeof import("@/lib/db")>("@/lib/db");
  return {
    ...real,
    adminDb: () => {
      throw new Error("not used");
    },
    getCallById: async () => (store.call ? { ...store.call } : null),
    getCallEvents: async () => store.events.slice(),
    getFraudReport: async () => {
      store.reads++;
      // In the race, our first read sees nothing.
      if (store.race && store.reads === 1) return null;
      return store.report ? { ...store.report } : null;
    },
    createFraudReport: async (i: Record<string, any>) => {
      if (store.race) {
        store.report = {
          id: "11111111-1111-4111-8111-111111111111",
          created_at: "2026-01-01T00:00:00.000Z",
          call_id: i.call_id,
          report: { transcript: [{ speaker: "caller", text: "mid-call copy" }] },
        };
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }
      store.creates++;
      store.report = { id: "11111111-1111-4111-8111-111111111111", created_at: "2026-01-01T00:00:00.000Z", ...i };
      return { ...store.report };
    },
    updateFraudReport: async (_callId: string, p: Record<string, any>) => {
      store.updates++;
      store.report = { ...store.report!, report: p.report };
      return { ...store.report };
    },
    updateCall: async (_sid: string, patch: Record<string, any>) => {
      Object.assign(store.call!, patch);
      return { ...store.call };
    },
  };
});
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import { buildAndStoreReport } from "@/lib/report";
import { finalizeCall } from "@/lib/finalize-call";

const line = (speaker: string, text: string, n: number) => ({
  id: String(n),
  call_id: "c1",
  type: "transcript",
  payload: { type: "transcript", speaker, text },
  created_at: new Date(1_700_000_000_000 + n * 1000).toISOString(),
});

beforeEach(() => {
  store.creates = 0;
  store.updates = 0;
  store.race = false;
  store.reads = 0;
  store.report = null;
  store.call = {
    id: "c1",
    call_sid: "CA1",
    household_id: "h1",
    from_number: "+15550009999",
    claimed_identity: null,
    state: "time_wasted",
    risk_score: 90,
    risk_level: "high",
    outcome: null,
    started_at: "2026-01-01T00:00:00.000Z",
    ended_at: null,
    summary: null,
    is_simulated: false,
    requested_amount: null,
    payment_method: null,
  };
  store.events = [line("caller", "Pay with gift cards", 1), line("system", "Oh my, my glasses", 2)];
});

const texts = () => (store.report!.report.transcript as { text: string }[]).map((t) => t.text);

describe("buildAndStoreReport", () => {
  it("without rebuild, returns the stored report and does not change it", async () => {
    await buildAndStoreReport("c1");
    store.events.push(line("caller", "later line", 3));
    await buildAndStoreReport("c1");
    expect(store.creates).toBe(1);
    expect(store.updates).toBe(0);
    expect(texts()).not.toContain("later line");
  });

  it("with rebuild, rewrites the same report with the later lines", async () => {
    const first = await buildAndStoreReport("c1");
    store.events.push(line("caller", "later line", 3), line("system", "Marmalade, get down", 4));
    const second = await buildAndStoreReport("c1", { rebuild: true });
    expect(second.id).toBe(first.id);
    expect(store.creates).toBe(1);
    expect(store.updates).toBe(1);
    expect(texts()).toEqual(["Pay with gift cards", "Oh my, my glasses", "later line", "Marmalade, get down"]);
  });

  it("with rebuild and no report yet, creates one", async () => {
    await buildAndStoreReport("c1", { rebuild: true });
    expect(store.creates).toBe(1);
    expect(store.updates).toBe(0);
  });
});

describe("a rebuild that loses the insert race to the denial report still wins", () => {
  it("falls back to an update with the final transcript", async () => {
    store.race = true;
    const row = await buildAndStoreReport("c1", { rebuild: true });
    expect(store.updates).toBe(1);
    expect(texts()).toEqual(["Pay with gift cards", "Oh my, my glasses"]);
    expect(row.id).toBe("11111111-1111-4111-8111-111111111111");
  });

  it("a plain build that loses the race returns the winner and changes nothing", async () => {
    store.race = true;
    const row = await buildAndStoreReport("c1");
    expect(store.updates).toBe(0);
    expect(JSON.stringify(row.report)).toContain("mid-call copy");
  });
});

describe("finalizeCall", () => {
  it("rebuilds the report from the final events for a HIGH call", async () => {
    await buildAndStoreReport("c1"); // mid-call copy, e.g. from a callback denial
    store.events.push(line("system", "Oh dear, I must go feed Marmalade. Goodbye!", 9));
    await finalizeCall({ ...store.call! } as any, { state: "completed", outcome: "time_wasted" });
    expect(texts()).toContain("Oh dear, I must go feed Marmalade. Goodbye!");
    expect(store.updates).toBe(1);
  });

  it("builds no report for a LOW call", async () => {
    store.call!.risk_level = "low";
    await finalizeCall({ ...store.call! } as any, { state: "completed", outcome: "dropped" });
    expect(store.report).toBeNull();
  });
});