/**
 * Audit fix #29: a verified caller hears the verified line before the dial.
 * Audit fix #31: <Dial> has a timeout and an action URL that ends the call row.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { BASE_URL, twilioRequest, parseTwiml, callFixture } from "./helpers/voice";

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

import { connectTwiml, DIAL_TIMEOUT_SECONDS } from "@/lib/twiml";
import { VERIFIED_REPLY } from "@/lib/safe-word-phase";
import { handleDialComplete } from "@/lib/dial-complete";
import { POST } from "@/app/api/voice/dial-complete/route";

beforeEach(() => {
  vi.stubEnv("MOCK_TELEPHONY", "true");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("PUBLIC_BASE_URL", BASE_URL);
  db.updateCall.mockResolvedValue({});
  db.getCallEvents.mockResolvedValue([]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("connectTwiml", () => {
  it("dials with a ring timeout and the dial-complete action URL", () => {
    const xml = connectTwiml("+15550000000", "+15550001111", `${BASE_URL}/`);
    expect(parseTwiml(xml)).toEqual(["Dial", "Number"]);
    expect(xml).toContain(`timeout="${DIAL_TIMEOUT_SECONDS}"`);
    expect(xml).toContain(`action="${BASE_URL}/api/voice/dial-complete"`);
    expect(xml).toContain('method="POST"');
    expect(xml).toContain('callerId="+15550001111"');
  });

  it("speaks the line first when asked, and the Say comes before the Dial", () => {
    const xml = connectTwiml("+15550000000", "+15550001111", BASE_URL, { say: VERIFIED_REPLY });
    expect(parseTwiml(xml)).toEqual(["Say", "Dial", "Number"]);
    expect(xml.indexOf("<Say")).toBeLessThan(xml.indexOf("<Dial"));
    expect(xml).toContain(VERIFIED_REPLY);
  });
});

describe("handleDialComplete", () => {
  it("sets ended_at for a trusted call and keeps state and outcome", async () => {
    db.getCallBySid.mockResolvedValue(callFixture({ state: "completed", outcome: "transferred" }));
    const xml = await handleDialComplete("CA_TEST_0001", "completed");
    const patch = db.updateCall.mock.calls[0]![1] as Record<string, unknown>;
    expect(patch["ended_at"]).toEqual(expect.any(String));
    expect(patch["state"]).toBe("completed");
    expect(patch).not.toHaveProperty("outcome");
    expect(parseTwiml(xml)).toEqual(["Hangup"]);
  });

  it("sets ended_at for a verified call without changing it to completed", async () => {
    db.getCallBySid.mockResolvedValue(callFixture({ state: "verified", outcome: "transferred" }));
    await handleDialComplete("CA_TEST_0001", "completed");
    expect(db.updateCall.mock.calls[0]![1]).toMatchObject({ state: "verified" });
  });

  it.each(["no-answer", "busy", "failed", "canceled"])(
    "%s: the row is closed and the caller can leave a message",
    async (status) => {
      db.getCallBySid.mockResolvedValue(callFixture({ state: "completed", outcome: "transferred" }));
      const xml = await handleDialComplete("CA_TEST_0001", status);
      expect(db.updateCall.mock.calls[0]![1]).toMatchObject({ ended_at: expect.any(String) });
      expect(parseTwiml(xml)).toEqual(["Say", "Record", "Hangup"]);
    },
  );

  it("an unknown CallSid updates nothing and still answers", async () => {
    db.getCallBySid.mockResolvedValue(null);
    const xml = await handleDialComplete("CA_NOPE", "completed");
    expect(db.updateCall).not.toHaveBeenCalled();
    expect(parseTwiml(xml)).toEqual(["Hangup"]);
  });
});

describe("POST /api/voice/dial-complete", () => {
  it("ends the call row and returns TwiML", async () => {
    db.getCallBySid.mockResolvedValue(callFixture({ state: "completed", outcome: "transferred" }));
    const res = await POST(
      twilioRequest("/api/voice/dial-complete", { CallSid: "CA_TEST_0001", DialCallStatus: "completed" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/xml");
    expect(db.updateCall).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid signature with 403", async () => {
    vi.stubEnv("MOCK_TELEPHONY", "false");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test-auth-token");
    const res = await POST(
      twilioRequest("/api/voice/dial-complete", { CallSid: "CA_TEST_0001", DialCallStatus: "completed" }),
    );
    expect(res.status).toBe(403);
    expect(db.updateCall).not.toHaveBeenCalled();
  });
});