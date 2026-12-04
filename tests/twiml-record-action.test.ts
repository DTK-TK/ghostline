/**
 * Docs check via Context7 (docs/kiro-evidence/07-mcp-docs-check.md): Twilio's
 * default <Record> action is the CURRENT document URL. Every leave-a-message
 * TwiML must therefore name its own action (/api/voice/recorded, which hangs
 * up) and end with <Hangup/>, so the caller is never asked to leave a message
 * again after leaving one.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const v = vi.hoisted(() => ({ valid: true }));
vi.mock("@/lib/twilio-validate", () => ({
  validateTwilioRequest: async () => {
    if (!v.valid) throw new Error("bad signature");
    return {};
  },
  twimlResponse: (xml: string) => new Response(xml, { headers: { "Content-Type": "text/xml" } }),
}));

import { errorFallbackTwiml, messageTwiml, RECORDED_PATH, silenceGoodbyeTwiml } from "@/lib/twiml";
import { POST } from "@/app/api/voice/recorded/route";
import { config } from "@/proxy";

beforeEach(() => {
  v.valid = true;
});

describe("leave-a-message TwiML", () => {
  it.each([
    ["messageTwiml", messageTwiml],
    ["silenceGoodbyeTwiml", silenceGoodbyeTwiml],
    ["errorFallbackTwiml", errorFallbackTwiml],
  ])("%s records with an explicit action to /api/voice/recorded, then hangs up", (_name, build) => {
    const xml = build();
    const record = /<Record [^>]*\/>/.exec(xml)?.[0] ?? "";
    expect(record).toContain(`action="${RECORDED_PATH}"`);
    expect(record).toContain('method="POST"');
    expect(record).toContain('maxLength="120"');
    expect(xml.indexOf("<Record")).toBeLessThan(xml.indexOf("<Hangup/>"));
    expect(xml.trim().endsWith("<Hangup/></Response>")).toBe(true);
    // The action must never point back at a webhook that asks for a message again.
    expect(record).not.toMatch(/\/api\/voice\/(turn|incoming|dial-complete)/);
  });
});

describe("POST /api/voice/recorded", () => {
  it("hangs up", async () => {
    const res = await POST(new Request("https://g.test/api/voice/recorded", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<Hangup/>");
  });
  it("refuses a request without a valid Twilio signature", async () => {
    v.valid = false;
    expect((await POST(new Request("https://g.test/api/voice/recorded", { method: "POST" }))).status).toBe(403);
  });
  it("is outside the passcode proxy like every Twilio webhook", () => {
    expect(new RegExp(`^${config.matcher[0]}$`).test(RECORDED_PATH)).toBe(false);
  });
});
