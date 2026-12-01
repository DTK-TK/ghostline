import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { normaliseBaseUrl, publicBaseUrl } from "@/lib/base-url";
import { greetingTwiml, holdTwiml } from "@/lib/twiml";

describe("normaliseBaseUrl (audit fix #7)", () => {
  it("strips one or many trailing slashes", () => {
    expect(normaliseBaseUrl("https://x.example/")).toBe("https://x.example");
    expect(normaliseBaseUrl("https://x.example///")).toBe("https://x.example");
  });

  it("leaves a clean URL and a path prefix alone", () => {
    expect(normaliseBaseUrl("https://x.example")).toBe("https://x.example");
    expect(normaliseBaseUrl("https://x.example/app/")).toBe("https://x.example/app");
  });

  it("trims whitespace and handles unset values", () => {
    expect(normaliseBaseUrl("  https://x.example/  ")).toBe("https://x.example");
    expect(normaliseBaseUrl(undefined)).toBe("");
    expect(normaliseBaseUrl(null)).toBe("");
    expect(normaliseBaseUrl("")).toBe("");
  });

  it("publicBaseUrl reads PUBLIC_BASE_URL and normalises it", () => {
    expect(publicBaseUrl({ PUBLIC_BASE_URL: "https://x.example/" })).toBe("https://x.example");
    expect(publicBaseUrl({})).toBe("");
  });

  it.each([
    ["a/ /", "a"],
    ["https://x.example/ /", "https://x.example"],
    [" /\t/", ""],
    ["https://x.example/// ", "https://x.example"],
  ])("strips mixed trailing slashes and whitespace: %j -> %j", (raw, out) => {
    expect(normaliseBaseUrl(raw)).toBe(out);
    expect(normaliseBaseUrl(out)).toBe(out);
  });

  it("property: never ends with a slash and is idempotent", () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const once = normaliseBaseUrl(s);
        expect(once.endsWith("/")).toBe(false);
        expect(normaliseBaseUrl(once)).toBe(once);
      }),
      { numRuns: 200 },
    );
  });
});

describe("TwiML URLs use the normalised base", () => {
  it("greeting action and redirect have no double slash", () => {
    const xml = greetingTwiml("Sun", "https://x.example/");
    expect(xml).toContain('action="https://x.example/api/voice/turn"');
    expect(xml).not.toContain("//api/voice");
  });

  it("hold redirect has no double slash", () => {
    const xml = holdTwiml("https://x.example//", 1);
    expect(xml).toContain("https://x.example/api/voice/hold-check?n=1");
    expect(xml).not.toContain("//api/voice");
  });
});
