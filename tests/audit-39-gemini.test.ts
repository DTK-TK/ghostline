/**
 * Audit fix #39: Gemini runs with no thinking budget, enough output tokens for
 * the whole JSON and a 4 s limit. A truncated or invalid response falls back to
 * rules-only scoring and is logged without caller text.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));
vi.mock("@/lib/db", () => ({
  getCallBySid: vi.fn(async () => ({
    id: "call-1",
    household_id: "hh-1",
    claimed_identity: null,
    summary: null,
    risk_score: 0,
    risk_level: "low",
  })),
  getHousehold: vi.fn(async () => ({ id: "hh-1", family_name: "Testerson", time_waster_enabled: false })),
  getCallEvents: vi.fn(async () => []),
  updateCall: vi.fn(async () => undefined),
  appendEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import {
  AIFailure,
  AIUnavailableError,
  GEMINI_MAX_OUTPUT_TOKENS,
  GEMINI_THINKING_BUDGET,
  GeminiAI,
  parseTurnResponse,
} from "@/lib/providers/ai";
import { callGemini } from "@/lib/scoring/ai";
import { engine } from "@/lib/conversation";
import { AI_HARD_LIMIT_MS, GEMINI_TIMEOUT_MS } from "@/lib/deadline";

const ctx = { familyName: "Smith", inTimeWaster: false };
const CALLER_WORDS = "my secret grandson Quentin needs 5000 dollars";
const valid = {
  reply: "Thank you. Who are you calling for?",
  risk_score: 10,
  flags: [],
  claimed_identity: null,
  claims_family: false,
  requested_amount: null,
  payment_method: null,
  summary: "A call.",
};

beforeEach(() => {
  generateContent.mockReset();
  process.env.GEMINI_API_KEY = "test-key";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the Gemini request", () => {
  it("turns thinking off, leaves room for the JSON, and limits the wait to 5 s", async () => {
    // Thinking can be off on flash; the lite primary takes MINIMAL (see gemini-retry.test.ts).
    vi.stubEnv("GEMINI_MODEL", "gemini-3.5-flash");
    generateContent.mockResolvedValue({ text: JSON.stringify(valid) });
    const spy = vi.spyOn(AbortSignal, "timeout");
    await new GeminiAI().generateTurn([], "Hi", ctx);
    const config = generateContent.mock.calls[0]![0].config;
    expect(config.thinkingConfig).toEqual({ thinkingBudget: 0 });
    expect(GEMINI_THINKING_BUDGET).toBe(0);
    expect(config.maxOutputTokens).toBe(GEMINI_MAX_OUTPUT_TOKENS);
    expect(config.maxOutputTokens).toBeGreaterThanOrEqual(1024);
    expect(GEMINI_TIMEOUT_MS).toBe(5000);
    expect(spy).toHaveBeenCalledWith(5000);
  });

  it("the output limit is far above the size of a real reply", () => {
    const tokens = Math.ceil(JSON.stringify(valid).length / 3); // generous: 3 chars per token
    expect(GEMINI_MAX_OUTPUT_TOKENS).toBeGreaterThan(tokens * 5);
  });
});

describe("a truncated or invalid response is a failure with a safe reason", () => {
  it("MAX_TOKENS with JSON cut off", async () => {
    generateContent.mockResolvedValue({
      text: `{"reply":"Thank you ${CALLER_WORDS}`,
      candidates: [{ finishReason: "MAX_TOKENS" }],
    });
    const err = await new GeminiAI().generateTurn([], CALLER_WORDS, ctx).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AIUnavailableError);
    expect((err as AIUnavailableError).reason).toBe("response truncated (output limit)");
    expect((err as Error).message).not.toContain("Quentin");
  });

  it("MAX_TOKENS even when the cut-off text happens to parse", async () => {
    generateContent.mockResolvedValue({ text: JSON.stringify(valid), candidates: [{ finishReason: "MAX_TOKENS" }] });
    await expect(new GeminiAI().generateTurn([], "Hi", ctx)).rejects.toMatchObject({
      reason: "response truncated (output limit)",
    });
  });

  it("MAX_TOKENS with no text at all", async () => {
    generateContent.mockResolvedValue({ text: undefined, candidates: [{ finishReason: "MAX_TOKENS" }] });
    await expect(new GeminiAI().generateTurn([], "Hi", ctx)).rejects.toMatchObject({
      reason: "response truncated (output limit)",
    });
  });

  it("invalid JSON: the reason does not quote the text", async () => {
    generateContent.mockResolvedValue({ text: `not json ${CALLER_WORDS}` });
    const err = (await new GeminiAI().generateTurn([], "Hi", ctx).catch((e: unknown) => e)) as AIUnavailableError;
    expect(err.reason).toBe("invalid JSON");
    expect(err.message).toBe("AI unavailable: invalid JSON");
  });

  it("wrong shape: the reason does not quote the values", async () => {
    generateContent.mockResolvedValue({ text: JSON.stringify({ ...valid, reply: CALLER_WORDS, risk_score: 150 }) });
    const err = (await new GeminiAI().generateTurn([], "Hi", ctx).catch((e: unknown) => e)) as AIUnavailableError;
    expect(err.reason).toBe("response failed validation");
    expect(err.message).not.toContain("Quentin");
  });

  it("a provider error never has its own text in the message", async () => {
    generateContent.mockRejectedValue(Object.assign(new Error(`bad request: ${CALLER_WORDS}`), { name: "ApiError", status: 400 }));
    const err = (await new GeminiAI().generateTurn([], "Hi", ctx).catch((e: unknown) => e)) as AIUnavailableError;
    expect(err.message).toBe("AI unavailable: ApiError HTTP 400");
  });

  it("a normal STOP response is accepted", async () => {
    generateContent.mockResolvedValue({ text: JSON.stringify(valid), candidates: [{ finishReason: "STOP" }] });
    await expect(new GeminiAI().generateTurn([], "Hi", ctx)).resolves.toMatchObject({ risk_score: 10 });
  });

  it("parseTurnResponse: finish reason 'length' (Ollama) is truncation too", () => {
    expect(() => parseTurnResponse('{"reply":"x', "length")).toThrow(AIFailure);
    expect(() => parseTurnResponse(JSON.stringify(valid), "stop")).not.toThrow();
  });
});

describe("the engine falls back and logs without caller text", () => {
  async function runEngine(response: Record<string, unknown>) {
    generateContent.mockResolvedValue(response);
    const out = await engine({
      callSid: "CA_x",
      speechResult: CALLER_WORDS,
      currentState: "screening",
      currentRiskScore: 0,
    });
    const logged = vi
      .mocked(console.error)
      .mock.calls.flat()
      .map((a) => (a instanceof Error ? `${a.name} ${a.message}` : String(a)))
      .join(" ");
    return { out, logged };
  }

  it("truncated response: rules-only reply, reason logged, no caller words", async () => {
    const { out, logged } = await runEngine({
      text: `{"reply":"${CALLER_WORDS}`,
      candidates: [{ finishReason: "MAX_TOKENS" }],
    });
    // CALLER_WORDS is a reason, so the fallback moves on instead of re-asking it.
    expect(out.reply).toBe("Thank you. Is there a number where they can reach you?");
    expect(out.riskUpdate.level).toBe("low");
    expect(logged).toContain("Gemini unavailable");
    expect(logged).toContain("truncated");
    expect(logged).not.toMatch(/Quentin|5000|grandson|secret/i);
  });

  it("invalid JSON that quotes the caller: nothing of it is logged", async () => {
    const { out, logged } = await runEngine({ text: `{"reply": ${CALLER_WORDS} oops` });
    expect(out.reply.length).toBeGreaterThan(0);
    expect(logged).toContain("invalid JSON");
    expect(logged).not.toMatch(/Quentin|5000|grandson|secret/i);
  });
});

describe("a hung Gemini call", () => {
  it("callGemini gives up at the hard limit with AIUnavailableError (timeout)", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // The SDK never answers and never honours the abort signal.
      generateContent.mockImplementation(() => new Promise(() => {}));
      const settled = callGemini("Smith", [], "Hello").then(
        () => "resolved",
        (e: unknown) => e,
      );
      await vi.advanceTimersByTimeAsync(AI_HARD_LIMIT_MS - 1);
      let early = true;
      void settled.then(() => (early = false));
      await Promise.resolve();
      expect(early).toBe(true);
      await vi.advanceTimersByTimeAsync(2);
      const err = await settled;
      expect(err).toBeInstanceOf(AIUnavailableError);
      expect((err as AIUnavailableError).reason).toBe("timeout");
      expect(AI_HARD_LIMIT_MS).toBeLessThan(5500);
    } finally {
      vi.useRealTimers();
    }
  });
});
