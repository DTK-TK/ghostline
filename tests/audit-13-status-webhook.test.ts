/**
 * Audit fix #13: the status webhook ignores non-terminal statuses, never
 * overwrites a decided call, and derives the outcome from the stored state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callFixture } from "./helpers/voice";

const db = vi.hoisted(() => ({
  getCallBySid: vi.fn(),
  updateCall: vi.fn(),
  appendEvent: vi.fn(),
  getCallEvents: vi.fn(),
  getCallById: vi.fn(),
}));
vi.mock("@/lib/db", () => db);
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));
vi.mock("@/lib/report", () => ({ buildAndStoreReport: vi.fn(async () => undefined) }));

import { handleCallStatus, outcomeFromState } from "@/lib/voice-status";

beforeEach(() => {
  db.updateCall.mockResolvedValue({});
  db.appendEvent.mockResolvedValue({});
  db.getCallEvents.mockResolvedValue([]);
});
afterEach(() => vi.resetAllMocks());

describe("non-terminal statuses", () => {
  it.each(["queued", "initiated", "ringing", "in-progress", "answered", "", "weird"])(
    "%j changes nothing",
    async (status) => {
      db.getCallBySid.mockResolvedValue(callFixture());
      expect(await handleCallStatus("CA_TEST_0001", status)).toBe(false);
      expect(db.updateCall).not.toHaveBeenCalled();
      expect(db.appendEvent).not.toHaveBeenCalled();
    },
  );
});

describe("a decided call is never overwritten", () => {
  it.each([
    ["scam_blocked", "blocked"],
    ["verified", "transferred"],
    ["transferring", "transferred"],
    ["completed", "time_wasted"],
  ])("state %s keeps its state and outcome %s on every terminal status", async (state, outcome) => {
    for (const status of ["completed", "busy", "failed", "no-answer", "canceled"]) {
      db.updateCall.mockClear();
      db.getCallBySid.mockResolvedValue(callFixture({ state, outcome }));
      await handleCallStatus("CA_TEST_0001", status);
      const patch = db.updateCall.mock.calls[0]![1] as Record<string, unknown>;
      expect(patch["state"]).toBe(state);
      expect(patch).not.toHaveProperty("outcome");
    }
  });

  it("keeps the end time the call already has", async () => {
    db.getCallBySid.mockResolvedValue(
      callFixture({ state: "scam_blocked", outcome: "blocked", ended_at: "2026-01-01T00:01:00.000Z" }),
    );
    await handleCallStatus("CA_TEST_0001", "completed");
    expect(db.updateCall.mock.calls[0]![1]).toMatchObject({ ended_at: "2026-01-01T00:01:00.000Z" });
  });

  it("still closes a decided call that has no end time yet", async () => {
    db.getCallBySid.mockResolvedValue(callFixture({ state: "verified", outcome: "transferred" }));
    await handleCallStatus("CA_TEST_0001", "completed");
    expect(db.updateCall.mock.calls[0]![1]).toMatchObject({ ended_at: expect.any(String) });
  });
});

describe("the outcome comes from the stored state", () => {
  it.each([
    ["scam_blocked", null, "blocked"],
    ["verified", null, "transferred"],
    ["transferring", null, "transferred"],
    ["time_wasted", null, "time_wasted"],
    ["completed", "dropped", "dropped"],
    ["completed", null, "dropped"],
    ["failed", null, "unknown"],
    ["screening", null, "dropped"],
    ["initiated", null, "dropped"],
  ] as const)("%s (stored outcome %s) gives %s", (state, stored, expected) => {
    expect(outcomeFromState({ state, outcome: stored })).toBe(expected);
  });

  it("a screening caller who hangs up is dropped, whatever Twilio says", async () => {
    for (const status of ["completed", "busy", "no-answer", "canceled"]) {
      db.updateCall.mockClear();
      db.getCallBySid.mockResolvedValue(callFixture({ state: "screening" }));
      await handleCallStatus("CA_TEST_0001", status);
      expect(db.updateCall.mock.calls[0]![1]).toMatchObject({ state: "completed", outcome: "dropped" });
    }
  });

  it("a failed leg on an undecided call is failed/unknown", async () => {
    db.getCallBySid.mockResolvedValue(callFixture({ state: "screening" }));
    await handleCallStatus("CA_TEST_0001", "failed");
    expect(db.updateCall.mock.calls[0]![1]).toMatchObject({ state: "failed", outcome: "unknown" });
  });
});