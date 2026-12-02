/**
 * scripts/reset-demo-data.ts: deletes calls, turns, reports, alerts and
 * dev_phone_turns for the demo household only; keeps household, family and
 * contacts; asks for confirmation first.
 */
import { describe, it, expect } from "vitest";
import {
  confirmationPhrase,
  describeCounts,
  findDemoHousehold,
  isConfirmed,
  planReset,
  projectRef,
  resetDemoData,
} from "../scripts/reset-demo-data";

type Row = Record<string, any>;

/** A small in-memory stand-in for the parts of the Supabase client the script uses. */
function fakeDb(seed: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = JSON.parse(JSON.stringify(seed));
  const log: string[] = [];
  function from(table: string) {
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "delete" = "select";
    let head = false;
    let range: [number, number] | null = null;
    let single = false;
    const q: any = {
      select(_cols?: string, opts?: { head?: boolean }) {
        head = !!opts?.head;
        return q;
      },
      delete() {
        op = "delete";
        return q;
      },
      eq(col: string, v: unknown) {
        filters.push((r) => r[col] === v);
        return q;
      },
      in(col: string, vs: unknown[]) {
        filters.push((r) => vs.includes(r[col]));
        return q;
      },
      gte(col: string, v: string) {
        filters.push((r) => String(r[col]) >= v);
        return q;
      },
      order() {
        return q;
      },
      limit() {
        return q;
      },
      range(a: number, b: number) {
        range = [a, b];
        return q;
      },
      maybeSingle() {
        single = true;
        return q;
      },
      then(resolve: (v: unknown) => void) {
        const rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (op === "delete") {
          log.push(`delete ${table} (${filters.length} filters, ${rows.length} rows)`);
          tables[table] = (tables[table] ?? []).filter((r) => !rows.includes(r));
          return resolve({ data: null, error: null });
        }
        if (head) return resolve({ count: rows.length, data: null, error: null });
        const out = range ? rows.slice(range[0], range[1] + 1) : rows;
        return resolve({ data: single ? (out[0] ?? null) : out, error: null });
      },
    };
    return q;
  }
  return { db: { from } as any, tables, log };
}

const DEMO = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const seed = () => ({
  households: [
    { id: DEMO, family_name: "Sun", is_demo: true, created_at: "2026-01-01" },
    { id: OTHER, family_name: "Real Family", is_demo: false, created_at: "2026-01-02" },
  ],
  family_members: [
    { id: "f1", household_id: DEMO, phone: "+15550100001" },
    { id: "f2", household_id: DEMO, phone: "+15550100002" },
    { id: "f3", household_id: OTHER, phone: "+15550199999" },
  ],
  contacts: [
    { id: "k1", household_id: DEMO, phone: "+15550100003" },
    { id: "k2", household_id: OTHER, phone: "+15550199998" },
  ],
  calls: [
    { id: "c1", household_id: DEMO, started_at: "2026-02-01" },
    { id: "c2", household_id: DEMO, started_at: "2026-02-02" },
    { id: "c3", household_id: OTHER, started_at: "2026-02-03" },
  ],
  call_events: [
    { id: "e1", call_id: "c1", type: "transcript" },
    { id: "e2", call_id: "c1", type: "alert_sent" },
    { id: "e3", call_id: "c2", type: "transcript" },
    { id: "e4", call_id: "c2", type: "alert_sent" },
    { id: "e5", call_id: "c3", type: "transcript" },
  ],
  fraud_reports: [
    { id: "r1", call_id: "c1" },
    { id: "r2", call_id: "c3" },
  ],
  mock_messages: [
    { id: "m1", to_number: "+15550100001", body: "alert" },
    { id: "m2", to_number: "+15550100002", body: "alert" },
    { id: "m3", to_number: "+15550199999", body: "other household" },
  ],
  dev_phone_turns: [
    { id: "t1", session_id: "s1", created_at: "2026-03-01T00:00:00Z" },
    { id: "t2", session_id: "s2", created_at: "2026-03-01T00:01:00Z" },
  ],
});

describe("findDemoHousehold", () => {
  it("returns the demo household, not another one", async () => {
    const { db } = fakeDb(seed());
    expect(await findDemoHousehold(db)).toEqual({ id: DEMO, family_name: "Sun" });
  });
  it("returns null when none is marked demo", async () => {
    const s = seed();
    s.households.forEach((h) => (h.is_demo = false));
    expect(await findDemoHousehold(fakeDb(s).db)).toBeNull();
  });
});

describe("planReset", () => {
  it("counts only the demo household's calls, turns, alerts, reports and inbox messages", async () => {
    const { db } = fakeDb(seed());
    expect(await planReset(db, DEMO)).toEqual({
      calls: 2,
      turns: 4,
      alerts: 2,
      reports: 1,
      mockMessages: 2,
      devPhoneTurns: 2,
    });
  });
  it("deletes nothing", async () => {
    const f = fakeDb(seed());
    await planReset(f.db, DEMO);
    expect(f.log).toEqual([]);
    expect(f.tables.calls).toHaveLength(3);
  });
});

describe("resetDemoData", () => {
  it("deletes the demo household's activity and nothing else", async () => {
    const f = fakeDb(seed());
    const before = await resetDemoData(f.db, DEMO);
    expect(before.calls).toBe(2);

    expect(f.tables.calls!.map((c) => c.id)).toEqual(["c3"]);
    expect(f.tables.call_events!.map((e) => e.id)).toEqual(["e5"]);
    expect(f.tables.fraud_reports!.map((r) => r.id)).toEqual(["r2"]);
    expect(f.tables.mock_messages!.map((m) => m.id)).toEqual(["m3"]);
    expect(f.tables.dev_phone_turns).toEqual([]);

    // Household, family members and contacts all stay, for both households.
    expect(f.tables.households).toHaveLength(2);
    expect(f.tables.family_members).toHaveLength(3);
    expect(f.tables.contacts).toHaveLength(2);
  });

  it("only ever touches the tables it is meant to", async () => {
    const f = fakeDb(seed());
    await resetDemoData(f.db, DEMO);
    const touched = new Set(f.log.map((l) => l.split(" ")[1]));
    expect([...touched].sort()).toEqual(["call_events", "calls", "dev_phone_turns", "fraud_reports", "mock_messages"]);
    expect(touched.has("households")).toBe(false);
    expect(touched.has("family_members")).toBe(false);
    expect(touched.has("contacts")).toBe(false);
  });

  it("leaves nothing behind for the demo household, and can be run twice", async () => {
    const f = fakeDb(seed());
    await resetDemoData(f.db, DEMO);
    expect(await planReset(f.db, DEMO)).toEqual({ calls: 0, turns: 0, alerts: 0, reports: 0, mockMessages: 0, devPhoneTurns: 0 });
    await expect(resetDemoData(f.db, DEMO)).resolves.toBeDefined();
  });

  it("a database error stops the reset and says which step failed", async () => {
    const f = fakeDb(seed());
    const original = f.db.from;
    f.db.from = (table: string) =>
      table === "dev_phone_turns"
        ? {
            select: (...args: unknown[]) => original(table).select(...args),
            delete: () => ({ gte: async () => ({ error: { message: "denied" } }) }),
          }
        : original(table);
    await expect(resetDemoData(f.db, DEMO)).rejects.toThrow(/delete dev_phone_turns: denied/);
  });
});

describe("confirmation", () => {
  const url = "https://abcdefghijklmnop.supabase.co";
  it("the project ref is the first label of the project host", () => {
    expect(projectRef(url)).toBe("abcdefghijklmnop");
    expect(projectRef("not a url")).toBe("");
  });
  it('the phrase is "reset <ref>" and only that confirms (spaces and case ignored)', () => {
    const ref = projectRef(url);
    expect(confirmationPhrase(ref)).toBe("reset abcdefghijklmnop");
    expect(isConfirmed("reset abcdefghijklmnop", ref)).toBe(true);
    expect(isConfirmed("  RESET abcdefghijklmnop \n", ref)).toBe(true);
    for (const wrong of ["", "y", "yes", "reset", "reset demo", "abcdefghijklmnop", "reset abcdefghijklmnoq"]) {
      expect(isConfirmed(wrong, ref)).toBe(false);
    }
  });
  it("an empty ref never confirms, even with an empty answer", () => {
    expect(isConfirmed("", "")).toBe(false);
    expect(isConfirmed("reset ", "")).toBe(false);
  });
  it("the summary prints counts only: no numbers, keys or message text", () => {
    const text = describeCounts({ calls: 2, turns: 4, alerts: 2, reports: 1, mockMessages: 2, devPhoneTurns: 2 }).join("\n");
    expect(text).not.toMatch(/\+\d{6,}/);
    expect(text).toContain("calls:");
    expect(text).toContain("dev phone turn counts");
  });
});
