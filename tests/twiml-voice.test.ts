/**
 * Every <Say> on the real phone line uses one shared female voice
 * (GHOSTLINE_VOICE), not Twilio's default voice (male).
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  GHOSTLINE_VOICE,
  blockTwiml,
  callbackPromptTwiml,
  callbackThanksTwiml,
  connectTwiml,
  errorFallbackTwiml,
  goodbyeTwiml,
  greetingTwiml,
  holdEndTwiml,
  holdTwiml,
  messageTwiml,
  replyTwiml,
  silenceGoodbyeTwiml,
  timeWasteTwiml,
} from "@/lib/twiml";

const BASE = "https://ghostline.test";

/** Every builder that can contain a <Say>, called with text so each one speaks. */
const BUILDERS: Array<[string, () => string]> = [
  ["greetingTwiml", () => greetingTwiml("Sun", BASE)],
  ["replyTwiml", () => replyTwiml("Could you tell me more?", BASE)],
  ["timeWasteTwiml", () => timeWasteTwiml("Oh dear, my kettle is whistling.", BASE)],
  ["connectTwiml (say)", () => connectTwiml("+15550100000", "+15550100001", BASE, { say: "One moment." })],
  ["blockTwiml", () => blockTwiml()],
  ["goodbyeTwiml", () => goodbyeTwiml("Goodbye.")],
  ["messageTwiml", () => messageTwiml()],
  ["holdTwiml (say)", () => holdTwiml(BASE, 0, "Please hold.")],
  ["holdEndTwiml", () => holdEndTwiml("What's the family word?", BASE)],
  ["callbackPromptTwiml", () => callbackPromptTwiml("Emma", "Sun", `${BASE}/api/voice/callback-result`)],
  ["callbackThanksTwiml", () => callbackThanksTwiml()],
  ["silenceGoodbyeTwiml", () => silenceGoodbyeTwiml()],
  ["errorFallbackTwiml", () => errorFallbackTwiml()],
];

describe("the shared voice", () => {
  it("is a female Polly neural voice in US English", () => {
    expect(GHOSTLINE_VOICE).toEqual({ voice: "Polly.Joanna-Neural", language: "en-US" });
  });

  it.each(BUILDERS)("%s: every <Say> carries the voice and language", (_name, build) => {
    const xml = build();
    const says = xml.match(/<Say\b[^>]*>/g) ?? [];
    expect(says.length).toBeGreaterThan(0);
    for (const tag of says) {
      expect(tag).toContain('voice="Polly.Joanna-Neural"');
      expect(tag).toContain('language="en-US"');
    }
  });

  it("no builder leaves a bare <Say> with the default voice", () => {
    for (const [, build] of BUILDERS) expect(build()).not.toMatch(/<Say>/);
  });

  it("keeps the spoken text intact", () => {
    expect(blockTwiml()).toContain("I'm not able to connect this call. Goodbye.");
    expect(greetingTwiml("Sun", BASE)).toContain("reached the Sun residence. This call is screened by Ghostline.");
  });
});

describe("no other <Say> in the voice code", () => {
  const root = join(__dirname, "..");
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return files(full);
      return /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  }

  it("every .say( in lib/twiml.ts passes GHOSTLINE_VOICE", () => {
    const source = readFileSync(join(root, "lib/twiml.ts"), "utf8");
    const calls = source.match(/\.say\([^)]*/g) ?? [];
    // 12 since the three leave-a-message prompts share recordThenEnd(); the scan must still find them all.
    expect(calls.length).toBeGreaterThanOrEqual(12);
    for (const call of calls) expect(call).toContain("GHOSTLINE_VOICE");
  });

  it("the voice routes and the rest of lib build speech only through lib/twiml.ts", () => {
    const sources = [...files(join(root, "app/api/voice")), ...files(join(root, "lib"))].filter(
      (f) => !f.replace(/\\/g, "/").endsWith("lib/twiml.ts"),
    );
    expect(sources.length).toBeGreaterThan(10);
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/<Say\b/);
      expect(text, file).not.toMatch(/\.say\(/);
    }
  });
});
