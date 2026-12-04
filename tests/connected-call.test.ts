/**
 * The family phone on /dev/phone: MockTelephony.connectCall records a
 * "connected_call" mock_messages row, Twilio stays a no-op, the inbox accepts
 * the new kind, and the SMS parser shows a relayed message as a normal text.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const m = vi.hoisted(() => ({ inserts: [] as { table: string; row: Record<string, unknown> }[] }));
vi.mock("@/lib/db", () => ({
  adminDb: () => ({
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        m.inserts.push({ table, row });
        return { error: null };
      },
    }),
  }),
}));

import { MockTelephony, connectedCallBody } from "@/lib/providers/telephony";
import { connectedName } from "@/lib/connected-call";
import { describeSms } from "@/lib/sms-view";
import { buildMessageSms } from "@/lib/alerts";

const root = join(__dirname, "..");

beforeEach(() => {
  m.inserts = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("MockTelephony.connectCall", () => {
  it("records one connected_call row to the senior's number", async () => {
    await new MockTelephony().connectCall("SIM_x", "+15550000000", { name: "Emma", reason: "safe_word" });
    expect(m.inserts).toEqual([
      {
        table: "mock_messages",
        row: { to_number: "+15550000000", kind: "connected_call", body: "Ghostline put through a call from Emma (safe word correct)" },
      },
    ]);
  });

  it("says known contact, and falls back to a neutral name", () => {
    expect(connectedCallBody({ name: "Dr. Lee", reason: "known_contact" })).toBe("Ghostline put through a call from Dr. Lee (known contact)");
    expect(connectedCallBody({ name: null, reason: "safe_word" })).toBe("Ghostline put through a call from a family member (safe word correct)");
    expect(connectedCallBody({ name: null, reason: "known_contact" })).toBe("Ghostline put through a call from a known contact (known contact)");
  });

  it("caller-derived names are cleaned: ASCII, no links, capped", () => {
    const body = connectedCallBody({ name: "Émma ☎ visit evil.example.com " + "x".repeat(200), reason: "safe_word" });
    expect(body).toMatch(/^[\x20-\x7e]*$/);
    expect(body).not.toContain("evil.example.com");
    expect(body.length).toBeLessThan(120);
  });

  it("names a relationship claim naturally", () => {
    expect(connectedName("grandson")).toBe("her grandson");
    expect(connectedName("in trouble")).toBeNull();
  });
});

describe("schema", () => {
  it("migration 0009 allows connected_call and the inbox route accepts it", () => {
    const sql = readFileSync(join(root, "supabase/migrations/0009_mock_connected_call.sql"), "utf8");
    expect(sql).toContain("DROP CONSTRAINT IF EXISTS mock_messages_kind_check");
    expect(sql).toContain("CHECK (kind IN ('sms', 'callback_call', 'connected_call'))");
    const route = readFileSync(join(root, "app/api/dev/phone/inbox/route.ts"), "utf8");
    expect(route).toContain('kind: z.enum(["sms", "callback_call", "connected_call"])');
  });
});

describe("family phone parsing", () => {
  it("a relayed message is a normal text bubble, not an alert", () => {
    const call = { id: "c1", from_number: "+15550100000", is_simulated: true } as never;
    const body = buildMessageSms({ call, level: "low", claimedIdentity: "Maple Clinic", summary: "Please call us back." }, "https://g.test/calls/c1");
    const v = describeSms(body);
    expect(v).toMatchObject({ kind: "message", level: "LOW", headline: "Message for Grandma.", link: "https://g.test/calls/c1", simulated: true });
    expect(v.text).toBe('From Maple Clinic (***0000): "Please call us back". Risk: LOW.');
  });

  it("the client shows each person's texts and a put-through call on every phone", () => {
    const client = readFileSync(join(root, "app/dev/phone/phone-client.tsx"), "utf8");
    expect(client).toContain('m.kind === "connected_call" || person === null || m.to_number === person.phone');
    const view = readFileSync(join(root, "app/dev/phone/phone-view.tsx"), "utf8");
    expect(view).toContain("Call put through to Grandma");
    expect(view).toContain('aria-label="Whose phone"');
  });
});
