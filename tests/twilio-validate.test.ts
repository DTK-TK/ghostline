import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import twilio from "twilio";
import { validateTwilioRequest, TwilioSignatureError } from "@/lib/twilio-validate";

const TOKEN = "test-auth-token-value";
const FORM = { CallSid: "CA_TEST_0001", From: "+15550009999", To: "+15555550100" };

function req(base: string, path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(FORM).toString(),
  });
}

function sign(url: string): string {
  return twilio.getExpectedTwilioSignature(TOKEN, url, FORM);
}

beforeEach(() => {
  vi.stubEnv("TWILIO_AUTH_TOKEN", TOKEN);
  vi.stubEnv("PUBLIC_BASE_URL", "https://ghostline.test");
  vi.stubEnv("MOCK_TELEPHONY", "true");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("signature bypass is development-only (audit fix #6)", () => {
  it("skips the signature only when NODE_ENV is development", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const params = await validateTwilioRequest(req("https://ghostline.test", "/api/voice/incoming"));
    expect(params["CallSid"]).toBe("CA_TEST_0001");
  });

  it.each([
    ["test", ""],
    ["production", ""],
    ["production", "preview"],
    ["production", "production"],
  ])("rejects an unsigned request when NODE_ENV=%s VERCEL_ENV=%s", async (nodeEnv, vercelEnv) => {
    vi.stubEnv("NODE_ENV", nodeEnv);
    vi.stubEnv("VERCEL_ENV", vercelEnv);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      validateTwilioRequest(req("https://ghostline.test", "/api/voice/incoming")),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });

  it("MOCK_TELEPHONY=false in development still validates", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("MOCK_TELEPHONY", "false");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      validateTwilioRequest(req("https://ghostline.test", "/api/voice/incoming")),
    ).rejects.toBeInstanceOf(TwilioSignatureError);
  });
});

describe("PUBLIC_BASE_URL is normalised before signing (audit fix #7)", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MOCK_TELEPHONY", "false");
  });

  it("accepts a correct signature when PUBLIC_BASE_URL has a trailing slash", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "https://ghostline.test/");
    const signature = sign("https://ghostline.test/api/voice/incoming");
    const params = await validateTwilioRequest(
      req("https://ghostline.test", "/api/voice/incoming", { "X-Twilio-Signature": signature }),
    );
    expect(params["From"]).toBe("+15550009999");
  });

  it("includes the query string in the signed URL", async () => {
    const signature = sign("https://ghostline.test/api/voice/hold-check?n=2");
    const params = await validateTwilioRequest(
      req("https://ghostline.test", "/api/voice/hold-check?n=2", { "X-Twilio-Signature": signature }),
    );
    expect(params["CallSid"]).toBe("CA_TEST_0001");
  });

  it("logs the path and expected URL on rejection, with no secrets", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      validateTwilioRequest(
        req("https://ghostline.test", "/api/voice/turn?secret=abc", { "X-Twilio-Signature": "bogus-signature-value" }),
      ),
    ).rejects.toBeInstanceOf(TwilioSignatureError);

    expect(spy).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(spy.mock.calls[0]);
    expect(logged).toContain("/api/voice/turn");
    expect(logged).toContain("https://ghostline.test/api/voice/turn");
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain("bogus-signature-value");
    expect(logged).not.toContain("secret=abc");
    expect(logged).not.toContain("+15550009999");
  });

  it("fails with a clear error when PUBLIC_BASE_URL is blank", async () => {
    vi.stubEnv("PUBLIC_BASE_URL", "  /  ");
    await expect(
      validateTwilioRequest(req("https://ghostline.test", "/api/voice/incoming")),
    ).rejects.toThrow(/PUBLIC_BASE_URL/);
  });
});
