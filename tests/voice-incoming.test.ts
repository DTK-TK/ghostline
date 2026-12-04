import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import twilio from "twilio";
import { BASE_URL, twilioRequest, parseTwiml, householdFixture } from "./helpers/voice";

const db = vi.hoisted(() => ({
  getHouseholdByPhone: vi.fn(),
  isTrustedContact: vi.fn(),
  upsertCall: vi.fn(),
}));
vi.mock("@/lib/db", () => db);

import { POST } from "@/app/api/voice/incoming/route";

// To is the Ghostline (Twilio) number. householdFixture().senior_phone is a
// different number: the real phone a call is put through to.
const GHOSTLINE_NUMBER = "+15555550100";
const SENIOR_PHONE = householdFixture().senior_phone;
const FORM = { CallSid: "CA_TEST_0001", From: "+15550009999", To: GHOSTLINE_NUMBER };

beforeEach(() => {
  vi.stubEnv("MOCK_TELEPHONY", "true");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NODE_ENV", "development"); // signature bypass is development-only (audit fix #6)
  vi.stubEnv("PUBLIC_BASE_URL", BASE_URL);
  vi.stubEnv("TWILIO_PHONE_NUMBER", "+15550001111");
  db.getHouseholdByPhone.mockResolvedValue(householdFixture());
  db.isTrustedContact.mockResolvedValue(false);
  db.upsertCall.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("POST /api/voice/incoming", () => {
  it("unknown caller: speaks the opening line, gathers speech, redirects to /turn", async () => {
    const res = await POST(twilioRequest("/api/voice/incoming", FORM));
    const xml = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/xml");
    expect(parseTwiml(xml)).toEqual(["Gather", "Say", "Redirect"]);
    expect(xml).toContain('input="speech"');
    expect(xml).toContain(`action="${BASE_URL}/api/voice/turn"`);
    expect(xml).toContain(
      "You've reached the Sun residence. This call is screened by Ghostline. " +
        "Please say your name and why you're calling.",
    );
    expect(db.upsertCall).toHaveBeenCalledWith(
      expect.objectContaining({ call_sid: "CA_TEST_0001", from_number: "+15550009999", state: "screening" }),
    );
  });

  it("trusted contact: dials the senior with the Ghostline number as caller ID, no screening", async () => {
    db.isTrustedContact.mockResolvedValue(true);

    const res = await POST(twilioRequest("/api/voice/incoming", FORM));
    const xml = await res.text();

    expect(parseTwiml(xml)).toEqual(["Dial", "Number"]);
    expect(xml).toContain('callerId="+15550001111"');
    expect(xml).toContain(`${SENIOR_PHONE}</Number>`);
    expect(xml).not.toContain("Gather");
    expect(db.upsertCall).toHaveBeenCalledWith(
      expect.objectContaining({ state: "completed", outcome: "transferred" }),
    );
  });

  it("unknown household: falls back to Say + Record", async () => {
    db.getHouseholdByPhone.mockResolvedValue(null);

    const xml = await (await POST(twilioRequest("/api/voice/incoming", FORM))).text();

    expect(parseTwiml(xml)).toEqual(["Say", "Record", "Hangup"]);
    expect(db.upsertCall).not.toHaveBeenCalled();
  });

  it("database error: falls back to Say + Record instead of dead air", async () => {
    db.getHouseholdByPhone.mockRejectedValue(new Error("db down"));

    const res = await POST(twilioRequest("/api/voice/incoming", FORM));

    expect(res.status).toBe(200);
    expect(parseTwiml(await res.text())).toEqual(["Say", "Record", "Hangup"]);
  });
});

describe("signature validation on /api/voice/incoming", () => {
  beforeEach(() => {
    vi.stubEnv("MOCK_TELEPHONY", "false");
    vi.stubEnv("TWILIO_AUTH_TOKEN", "test-auth-token");
  });

  it("rejects a missing signature with 403 and no TwiML", async () => {
    const res = await POST(twilioRequest("/api/voice/incoming", FORM));
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("<Response>");
    expect(db.upsertCall).not.toHaveBeenCalled();
  });

  it("rejects a wrong signature with 403", async () => {
    const res = await POST(
      twilioRequest("/api/voice/incoming", FORM, { "X-Twilio-Signature": "bogus" }),
    );
    expect(res.status).toBe(403);
  });

  it("accepts a correct signature", async () => {
    const signature = twilio.getExpectedTwilioSignature(
      "test-auth-token",
      `${BASE_URL}/api/voice/incoming`,
      FORM,
    );
    const res = await POST(
      twilioRequest("/api/voice/incoming", FORM, { "X-Twilio-Signature": signature }),
    );
    expect(res.status).toBe(200);
    expect(parseTwiml(await res.text())).toContain("Gather");
  });

  it("never skips validation in production, even with MOCK_TELEPHONY=true", async () => {
    vi.stubEnv("MOCK_TELEPHONY", "true");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("NODE_ENV", "production");

    const res = await POST(twilioRequest("/api/voice/incoming", FORM));
    expect(res.status).toBe(403);
  });
});

describe("household lookup by the dialled Ghostline number (audit fix #1)", () => {
  it("looks the household up by To (the twilio_number), never by the senior's phone", async () => {
    await POST(twilioRequest("/api/voice/incoming", FORM));
    expect(db.getHouseholdByPhone).toHaveBeenCalledTimes(1);
    expect(db.getHouseholdByPhone).toHaveBeenCalledWith(GHOSTLINE_NUMBER);
    expect(db.getHouseholdByPhone).not.toHaveBeenCalledWith(SENIOR_PHONE);
  });

  it("a trusted call dials senior_phone, not the number that was dialled", async () => {
    db.isTrustedContact.mockResolvedValue(true);
    const xml = await (await POST(twilioRequest("/api/voice/incoming", FORM))).text();
    expect(xml).toContain(`<Number>${SENIOR_PHONE}</Number>`);
    expect(xml).not.toContain(`<Number>${GHOSTLINE_NUMBER}</Number>`);
    expect(SENIOR_PHONE).not.toBe(GHOSTLINE_NUMBER);
  });
});

describe("Twilio retries of /api/voice/incoming (audit fix #32)", () => {
  it("creates the call with upsertCall, keyed by CallSid", async () => {
    await POST(twilioRequest("/api/voice/incoming", FORM));
    expect(db.upsertCall).toHaveBeenCalledWith(expect.objectContaining({ call_sid: "CA_TEST_0001" }));
  });

  it("a retry with the same CallSid returns the same greeting, not voicemail", async () => {
    const first = await (await POST(twilioRequest("/api/voice/incoming", FORM))).text();
    const second = await (await POST(twilioRequest("/api/voice/incoming", FORM))).text();
    expect(parseTwiml(second)).toEqual(["Gather", "Say", "Redirect"]);
    expect(second).toBe(first);
    expect(db.upsertCall).toHaveBeenCalledTimes(2);
  });

  it("a retry of a trusted call dials the senior again", async () => {
    db.isTrustedContact.mockResolvedValue(true);
    const first = await (await POST(twilioRequest("/api/voice/incoming", FORM))).text();
    const second = await (await POST(twilioRequest("/api/voice/incoming", FORM))).text();
    expect(second).toBe(first);
    expect(parseTwiml(second)).toEqual(["Dial", "Number"]);
  });
});