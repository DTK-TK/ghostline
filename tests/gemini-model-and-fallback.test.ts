/**
 * Every /dev/phone reply was the rules-only fallback with AI_PROVIDER=gemini.
 * Cause: gemini-2.5-flash is still in the model list, but generateContent
 * answers HTTP 404 "no longer available to new users", so every turn failed
 * before any usage was counted.
 *
 * Covers the fix (model, 5 s abort), the dev logs (startup provider line and
 * one line per turn), and the smarter fallback replies.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));
const mem = vi.hoisted(() => ({ events: [] as Record<string, any>[] }));
vi.mock("@/lib/db", () => ({
  getCallBySid: vi.fn(async () => ({
    id: "call-1",
    household_id: "hh-1",
    claimed_identity: null,
    summary: null,
    risk_score: 0,
    risk_level: "low",
  })),
  getHousehold: vi.fn(async () => ({ id: "hh-1", family_name: "Sun", time_waster_enabled: false })),
  getCallEvents: vi.fn(async () => mem.events),
  updateCall: vi.fn(async () => undefined),
  appendEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import { DEFAULT_GEMINI_MODEL, GeminiAI, geminiModel } from "@/lib/providers/ai";
import { selectedAIProviderName } from "@/lib/providers";
import { aiTurnLine, logAITurn, startupProviderLine } from "@/lib/ai-turn-log";
import {
  ASK_REASON_LOW,
  ASK_REASON_MEDIUM,
  BLOCK_LINE,
  FOLLOW_UPS,
  fallbackReply,
  hasGivenReason,
} from "@/lib/fallback-reply";
import { AI_HARD_LIMIT_MS, CALLBACK_START_TIMEOUT_MS, GEMINI_TIMEOUT_MS, VOICE_DEADLINE_MS } from "@/lib/deadline";
import { engine } from "@/lib/conversation";

const valid = {
  reply: "Thank you. Who are you calling for?",
  risk_score: 5,
  flags: [],
  claimed_identity: null,
  claims_family: false,
  requested_amount: null,
  payment_method: null,
  summary: "A call.",
};
/** The real error shape @google/genai throws for the retired model. */
function retiredModelError() {
  return Object.assign(
    new Error('{"error":{"code":404,"message":"This model models/gemini-2.5-flash is no longer available to new users.","status":"NOT_FOUND"}}'),
    { name: "ApiError", status: 404 },
  );
}
const logs = () => vi.mocked(console.log).mock.calls.map((c) => c.join(" "));

beforeEach(() => {
  generateContent.mockReset();
  mem.events = [];
  process.env.GEMINI_API_KEY = "test-key-not-real";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the Gemini model and limits", () => {
  it("defaults to gemini-3.5-flash-lite, never the retired gemini-2.5-flash", () => {
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-3.5-flash-lite");
    expect(geminiModel({})).toBe("gemini-3.5-flash-lite");
    expect(DEFAULT_GEMINI_MODEL).not.toMatch(/2\.5/);
  });

  it("GEMINI_MODEL overrides it; a malformed value falls back to the default", () => {
    expect(geminiModel({ GEMINI_MODEL: "gemini-3.6-flash" })).toBe("gemini-3.6-flash");
    expect(geminiModel({ GEMINI_MODEL: "  gemini-3.6-flash " })).toBe("gemini-3.6-flash");
    for (const bad of ["", " ", "../models/x", "gemini flash", "a", "x".repeat(80)]) {
      expect(geminiModel({ GEMINI_MODEL: bad })).toBe(DEFAULT_GEMINI_MODEL);
    }
  });

  it("the request uses that model with MINIMAL thinking (lite rejects 0), 1024 tokens and a 5 s abort", async () => {
    generateContent.mockResolvedValue({ text: JSON.stringify(valid) });
    const spy = vi.spyOn(AbortSignal, "timeout");
    await new GeminiAI().generateTurn([], "Hello", { familyName: "Sun", inTimeWaster: false });
    const req = generateContent.mock.calls[0]![0];
    expect(req.model).toBe("gemini-3.5-flash-lite");
    expect(req.config).toMatchObject({ maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: "MINIMAL" } });
    expect(req.config.thinkingConfig).not.toHaveProperty("thinkingBudget");
    expect(spy).toHaveBeenCalledWith(5000);
  });

  it("5 s abort, 5.3 s hard stop, and the 8 s route deadline still holds with the callback start", () => {
    expect(GEMINI_TIMEOUT_MS).toBe(5000);
    expect(AI_HARD_LIMIT_MS).toBe(5300);
    expect(VOICE_DEADLINE_MS).toBe(8000);
    expect(AI_HARD_LIMIT_MS + CALLBACK_START_TIMEOUT_MS).toBeLessThanOrEqual(VOICE_DEADLINE_MS - 1000);
  });

  it("the retired-model 404 becomes a short, safe reason", async () => {
    generateContent.mockRejectedValue(retiredModelError());
    const err = (await new GeminiAI()
      .generateTurn([], "Hello", { familyName: "Sun", inTimeWaster: false })
      .then(
        () => null,
        (e: unknown) => e,
      )) as { reason?: string } | null;
    expect(err?.reason).toBe("ApiError HTTP 404");
  });
});

describe("startup line: which provider runs", () => {
  it.each([
    [{}, "ai provider: gemini"],
    [{ AI_PROVIDER: "gemini" }, "ai provider: gemini"],
    [{ AI_PROVIDER: " Gemini " }, "ai provider: gemini"],
    [{ AI_PROVIDER: "mock" }, "ai provider: mock"],
    [{ AI_PROVIDER: "ollama" }, "ai provider: ollama"],
  ])("%j -> %s", (env, line) => {
    expect(startupProviderLine(env)).toBe(line);
    expect(selectedAIProviderName(env)).toBe(line.replace("ai provider: ", ""));
  });

  it("instrumentation prints it once at startup in development", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("AI_PROVIDER", "gemini");
    const { register } = await import("@/instrumentation");
    await register();
    expect(logs().filter((l) => l.startsWith("ai provider:"))).toEqual(["ai provider: gemini"]);
  });

  it("instrumentation prints nothing outside development", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "test");
    const { register } = await import("@/instrumentation");
    await register();
    expect(logs().some((l) => l.startsWith("ai provider:"))).toBe(false);
  });
});

describe("one dev log line per turn", () => {
  it("formats success and fallback lines", () => {
    expect(aiTurnLine({ ok: true, ms: 812.4 }, { AI_PROVIDER: "gemini" })).toBe("ai: gemini ok (812 ms)");
    expect(aiTurnLine({ ok: false, reason: "ApiError HTTP 404" })).toBe("ai: rules-fallback (ApiError HTTP 404)");
    expect(aiTurnLine({ ok: false, reason: "" })).toBe("ai: rules-fallback (unknown)");
  });

  it("prints only in development", () => {
    logAITurn({ ok: true, ms: 5 }, { NODE_ENV: "production" });
    logAITurn({ ok: true, ms: 5 }, { NODE_ENV: "test" });
    expect(logs()).toEqual([]);
    logAITurn({ ok: true, ms: 5 }, { NODE_ENV: "development" });
    expect(logs()).toEqual(["ai: gemini ok (5 ms)"]);
  });

  async function turn(speech: string) {
    return engine({ callSid: "CA_x", speechResult: speech, currentState: "screening", currentRiskScore: 0 });
  }

  it("a Gemini answer logs 'ai: <model> ok (<ms> ms)' and the reply is Gemini's", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AI_PROVIDER", "gemini");
    generateContent.mockResolvedValue({ text: JSON.stringify(valid), candidates: [{ finishReason: "STOP" }] });
    const out = await turn("Hello, this is Maple Clinic about Thursday");
    expect(out.reply).toBe(valid.reply);
    expect(logs().filter((l) => l.startsWith("ai:"))).toEqual([
      expect.stringMatching(/^ai: gemini-3\.5-flash-lite ok \(\d+ ms\)$/),
    ]);
  });

  it("a 404 on both models logs the retry, then 'ai: rules-fallback (ApiError HTTP 404)', with no caller text", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AI_PROVIDER", "gemini");
    generateContent.mockRejectedValue(retiredModelError());
    await turn("my grandson Quentin is calling about 5000 dollars");
    const aiLines = logs().filter((l) => l.startsWith("ai:"));
    expect(aiLines).toEqual([
      "ai: retry gemini-3.5-flash after ApiError HTTP 404",
      "ai: rules-fallback (ApiError HTTP 404)",
    ]);
    const everything = [...logs(), ...vi.mocked(console.error).mock.calls.flat().map(String)].join(" ");
    expect(everything).not.toMatch(/Quentin|5000|grandson/);
    expect(everything).not.toContain("test-key-not-real");
  });
});

describe("rules-fallback replies", () => {
  const sys = (lines: string[]) => ({ systemLines: lines });

  it("asks for the reason only while none has been given", () => {
    expect(fallbackReply("low", { callerLines: [""], ...sys([]) })).toBe(ASK_REASON_LOW);
    expect(fallbackReply("low", { callerLines: ["Hello?"], ...sys([]) })).toBe(ASK_REASON_LOW);
    expect(fallbackReply("medium", { callerLines: ["Hi there"], ...sys([]) })).toBe(ASK_REASON_MEDIUM);
    expect(fallbackReply("low", { callerLines: ["[safe word attempt]", "[redacted]"], ...sys([]) })).toBe(ASK_REASON_LOW);
  });

  it.each([
    "I'm calling about your appointment",
    "It's regarding the delivery",
    "I need to speak to Margaret",
    "This is an emergency",
    "We are confirming the visit on Thursday at ten",
  ])("treats %j as a reason", (line) => {
    expect(hasGivenReason([line])).toBe(true);
  });

  it("rotates three neutral follow-ups once the reason is known, never repeating back to back", () => {
    const callerLines = ["I'm calling about your appointment"];
    const said: string[] = [];
    for (let i = 0; i < 6; i++) said.push(fallbackReply("low", { callerLines, systemLines: said }));
    expect(said).toEqual([...FOLLOW_UPS, ...FOLLOW_UPS]);
    for (let i = 1; i < said.length; i++) expect(said[i]).not.toBe(said[i - 1]);
  });

  it("MEDIUM also moves on to the follow-ups; HIGH always gets the block line", () => {
    expect(fallbackReply("medium", { callerLines: ["I need help right now"], ...sys([]) })).toBe(FOLLOW_UPS[0]);
    expect(fallbackReply("high", { callerLines: [], ...sys([]) })).toBe(BLOCK_LINE);
    expect(fallbackReply("critical", { callerLines: ["about the bill"], ...sys([]) })).toBe(BLOCK_LINE);
  });

  it("property: after any reason, no fallback reply asks why again", () => {
    const reasonLine = fc.constantFrom(
      "calling about your prescription",
      "it is regarding your account",
      "we need to confirm Thursday",
      "this is about the parcel at the door today",
    );
    const anyLine = fc.oneof(fc.constant(""), fc.constant("Hello?"), fc.string({ maxLength: 40 }));
    fc.assert(
      fc.property(fc.array(anyLine, { maxLength: 4 }), reasonLine, fc.array(anyLine, { maxLength: 4 }),
        fc.constantFrom("low", "medium") as fc.Arbitrary<"low" | "medium">,
        fc.array(fc.constantFrom(...FOLLOW_UPS, ASK_REASON_LOW), { maxLength: 5 }),
        (before, reason, after, level, systemLines) => {
          const reply = fallbackReply(level, { callerLines: [...before, reason, ...after], systemLines });
          expect(reply).not.toMatch(/why you're calling|reason for calling/i);
          expect(FOLLOW_UPS).toContain(reply);
        }),
    );
  });

  it("every line follows the voice persona: 2 sentences max, under 25 words, never accusing", () => {
    for (const line of [ASK_REASON_LOW, ASK_REASON_MEDIUM, BLOCK_LINE, ...FOLLOW_UPS]) {
      expect(line.split(/\s+/).length).toBeLessThan(25);
      expect((line.match(/[.?!](\s|$)/g) ?? []).length).toBeLessThanOrEqual(2);
      expect(line).not.toMatch(/scam|fraud|liar|police/i);
    }
  });

  it("through the engine, a second fallback turn after a reason is a different follow-up, not a re-ask", async () => {
    const ai = await import("@/lib/scoring/ai");
    vi.spyOn(ai, "callGemini").mockRejectedValue(new ai.GeminiUnavailableError("down"));
    mem.events = [
      { type: "transcript", payload: { speaker: "caller", text: "Hello, I'm calling about the bill" } },
      { type: "transcript", payload: { speaker: "system", text: FOLLOW_UPS[0] } },
      { type: "transcript", payload: { speaker: "caller", text: "Yes, 555 0100" } },
    ];
    const out = await engine({ callSid: "CA_x", speechResult: "Yes, 555 0100", currentState: "screening", currentRiskScore: 0 });
    expect(out.reply).toBe(FOLLOW_UPS[1]);
  });
});
