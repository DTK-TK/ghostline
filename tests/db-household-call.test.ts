/**
 * lib/db.ts against a fake Supabase client: which column the household lookup
 * filters on (audit fix #1) and how upsertCall behaves on a retry (audit fix #32).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const fake = vi.hoisted(() => {
  const state = {
    calls: [] as Record<string, unknown>[],
    eqCalls: [] as Array<[string, string, unknown]>,
    upserts: [] as Array<{ row: Record<string, unknown>; options: unknown }>,
  };
  const HOUSEHOLD = {
    id: "11111111-1111-4111-8111-111111111111",
    family_name: "Sun",
    senior_phone: "+15550000000",
    twilio_number: "+15555550100",
    safe_word_hash: "$2b$12$placeholderplaceholderplaceholderplaceholderplaceho",
    time_waster_enabled: true,
    is_demo: true,
    created_at: "2026-11-26T17:04:35.123456+00:00",
  };

  function from(table: string) {
    const filters: Array<[string, unknown]> = [];
    let upsertRow: Record<string, unknown> | null = null;
    let ignoreDuplicates = false;
    const builder = {
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push([col, val]);
        state.eqCalls.push([table, col, val]);
        return builder;
      },
      upsert: (row: Record<string, unknown>, options: { ignoreDuplicates?: boolean }) => {
        state.upserts.push({ row, options });
        upsertRow = row;
        ignoreDuplicates = options?.ignoreDuplicates ?? false;
        return builder;
      },
      maybeSingle: async () => {
        if (table === "households") {
          const hit = filters.every(([c, v]) => (HOUSEHOLD as Record<string, unknown>)[c] === v);
          return { data: hit ? HOUSEHOLD : null, error: null };
        }
        if (table === "calls" && upsertRow) {
          const exists = state.calls.some((c) => c["call_sid"] === upsertRow!["call_sid"]);
          if (exists && ignoreDuplicates) return { data: null, error: null };
          const row = {
            id: `22222222-2222-4222-8222-22222222222${state.calls.length}`,
            claimed_identity: null,
            risk_score: null,
            risk_level: null,
            outcome: null,
            ended_at: null,
            summary: null,
            state: "screening",
            started_at: "2026-11-26T17:04:35.123456+00:00",
            ...upsertRow,
          };
          state.calls.push(row);
          return { data: row, error: null };
        }
        if (table === "calls") {
          const row = state.calls.find((c) => filters.every(([col, v]) => c[col] === v));
          return { data: row ?? null, error: null };
        }
        return { data: null, error: null };
      },
    };
    return builder;
  }

  return { state, HOUSEHOLD, client: { from } };
});

vi.mock("@supabase/supabase-js", () => ({ createClient: () => fake.client }));

import { getHouseholdByPhone, upsertCall } from "@/lib/db";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fake.supabase.test");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fake-service-role");
  fake.state.calls.length = 0;
  fake.state.eqCalls.length = 0;
  fake.state.upserts.length = 0;
});

afterEach(() => vi.unstubAllEnvs());

describe("getHouseholdByPhone (audit fix #1)", () => {
  it("filters on twilio_number", async () => {
    const household = await getHouseholdByPhone("+15555550100");
    expect(household?.id).toBe(fake.HOUSEHOLD.id);
    expect(household?.twilio_number).toBe("+15555550100");
    expect(fake.state.eqCalls).toEqual([["households", "twilio_number", "+15555550100"]]);
  });

  it("does not find the household by the senior's phone", async () => {
    expect(await getHouseholdByPhone("+15550000000")).toBeNull();
    expect(fake.state.eqCalls.some(([, col]) => col === "senior_phone")).toBe(false);
  });
});

describe("upsertCall (audit fix #32)", () => {
  const insert = {
    household_id: fake.HOUSEHOLD.id,
    call_sid: "CA_RETRY_1",
    from_number: "+15550009999",
    state: "screening" as const,
  };

  it("upserts on call_sid and ignores duplicates", async () => {
    await upsertCall(insert);
    expect(fake.state.upserts[0]!.options).toEqual({ onConflict: "call_sid", ignoreDuplicates: true });
  });

  it("a retry returns the existing row and creates no second row", async () => {
    const first = await upsertCall(insert);
    const second = await upsertCall(insert);
    expect(second.id).toBe(first.id);
    expect(fake.state.calls).toHaveLength(1);
  });
});
