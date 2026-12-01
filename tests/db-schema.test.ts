import { describe, it, expect } from "vitest";
import { CallEventSchema, CallSchema, FraudReportSchema, HouseholdSchema } from "@/lib/db";

const callRow = {
  id: "11111111-1111-4111-8111-111111111111",
  household_id: "22222222-2222-4222-8222-222222222222",
  call_sid: "SIM_test",
  from_number: "+15550100000",
  claimed_identity: null,
  state: "screening",
  risk_score: null,
  risk_level: null,
  outcome: null,
  started_at: "2026-01-01T00:00:00.000Z",
  ended_at: null,
  summary: null,
};

const householdRow = {
  id: "22222222-2222-4222-8222-222222222222",
  family_name: "Sun",
  senior_phone: "+15550000000",
  safe_word_hash: "$2b$12$hash",
  time_waster_enabled: true,
  created_at: "2026-01-01T00:00:00.000Z",
};

describe("is_simulated / is_demo columns", () => {
  it("CallSchema parses a row with is_simulated", () => {
    expect(CallSchema.parse({ ...callRow, is_simulated: true }).is_simulated).toBe(true);
  });

  it("CallSchema defaults is_simulated to false when absent", () => {
    expect(CallSchema.parse(callRow).is_simulated).toBe(false);
  });

  it("HouseholdSchema parses is_demo and defaults it to false", () => {
    expect(HouseholdSchema.parse({ ...householdRow, is_demo: true }).is_demo).toBe(true);
    expect(HouseholdSchema.parse(householdRow).is_demo).toBe(false);
  });
});

// PostgREST returns timestamptz with microseconds and a "+00:00" offset, not "Z".
// Plain z.string().datetime() rejects that (audit fix #2).
const POSTGREST_TS = "2026-11-26T17:04:35.123456+00:00";
describe("PostgREST-style +00:00 timestamps", () => {
  it("HouseholdSchema parses created_at", () => {
    expect(HouseholdSchema.parse({ ...householdRow, created_at: POSTGREST_TS }).created_at).toBe(POSTGREST_TS);
  });
  it("CallSchema parses started_at and ended_at", () => {
    const call = CallSchema.parse({ ...callRow, started_at: POSTGREST_TS, ended_at: POSTGREST_TS });
    expect(call.started_at).toBe(POSTGREST_TS);
    expect(call.ended_at).toBe(POSTGREST_TS);
  });
  it("CallEventSchema parses created_at", () => {
    const row = {
      id: "33333333-3333-4333-8333-333333333333",
      call_id: callRow.id,
      type: "transcript",
      payload: { type: "transcript", text: "hello", speaker: "caller" },
      created_at: POSTGREST_TS,
    };
    expect(CallEventSchema.parse(row).created_at).toBe(POSTGREST_TS);
  });
  it("FraudReportSchema parses created_at", () => {
    const row = {
      id: "44444444-4444-4444-8444-444444444444",
      call_id: callRow.id,
      report: { level: "high" },
      created_at: POSTGREST_TS,
    };
    expect(FraudReportSchema.parse(row).created_at).toBe(POSTGREST_TS);
  });
  it("still accepts the Z form and rejects a non-timestamp", () => {
    expect(HouseholdSchema.parse(householdRow).created_at).toBe("2026-01-01T00:00:00.000Z");
    expect(() => HouseholdSchema.parse({ ...householdRow, created_at: "yesterday" })).toThrow();
  });
});