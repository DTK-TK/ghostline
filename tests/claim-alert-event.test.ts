/**
 * claimAlertEvent treats Postgres unique violation 23505 as already sent.
 * Validates: Requirements 6 (R6 Alert events)
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const h = vi.hoisted(() => ({
  error: null as null | { code: string },
  takeover: [] as Record<string, unknown>[],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    from: () => ({
      insert: async () => ({ error: h.error }),
      // The takeover of a failed alert (audit fix #14). Nothing matches here:
      // the existing row is "sent" (or still sending), so it is not released.
      update: () => {
        const chain: Record<string, unknown> = {};
        chain.eq = (col: string, value: unknown) => {
          h.takeover.push({ col, value });
          return chain;
        };
        chain.select = async () => ({ data: [], error: null });
        return chain;
      },
    }),
  }),
}));

import { claimAlertEvent } from "@/lib/db";

const row = {
  call_id: "00000000-0000-4000-8000-000000000001",
  type: "alert_sent" as const,
  payload: {
    type: "alert_sent",
    channel: "sms",
    recipient: "***0001",
    recipient_id: "m1",
    alert_type: "risk",
  },
};

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://localhost");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "x");
  h.error = null;
  h.takeover = [];
});

describe("claimAlertEvent", () => {
  it("returns true when the insert succeeds", async () => {
    expect(await claimAlertEvent(row)).toBe(true);
  });

  it("returns false on unique violation 23505 (already sent)", async () => {
    h.error = { code: "23505" };
    expect(await claimAlertEvent(row)).toBe(false);
  });
  it("on 23505 it only tries to take over a row that is failed after one attempt", async () => {
    h.error = { code: "23505" };
    await claimAlertEvent(row);
    expect(h.takeover).toEqual(
      expect.arrayContaining([
        { col: "payload->>status", value: "failed" },
        { col: "payload->>attempts", value: "1" },
        { col: "payload->>alert_type", value: "risk" },
        { col: "payload->>recipient_id", value: "m1" },
      ]),
    );
  });

  it("throws on any other error", async () => {
    h.error = { code: "XX000" };
    await expect(claimAlertEvent(row)).rejects.toBeTruthy();
  });
});
