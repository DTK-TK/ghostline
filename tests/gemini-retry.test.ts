/**
 * Gemini inside the 8 s route deadline: flash-lite first, one retry on flash
 * after a fast failure (429, 503, 400, ...) when at least 2.5 s of the AI
 * budget remains, never past the 5.3 s hard stop. Only the last 6 history
 * entries are sent. Per-turn dev log lines name the model and the retry.
 *
 * The SDK is mocked; time is virtual where the test is about timing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));
vi.mock("@/lib/db", () => ({
  getCallBySid: vi.fn(async () => ({ id: "call-1", household_id: "hh-1", claimed_identity: null, summary: null, risk_score: 0, risk_level: "low" })),
  getHousehold: vi.fn(async () => ({ id: "hh-1", family_name: "Sun", time_waster_enabled: false })),
  getCallEvents: vi.fn(async () => []),
  updateCall: vi.fn(async () => undefined),
  appendEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import {
  DEFAULT_GEMINI_FALLBACK_MODEL,
  DEFAULT_GEMINI_MODEL,
  GEMINI_HISTORY_TURNS,
  GeminiAI,
  geminiFallbackModel,
  geminiModel,
  shouldRetry,
  thinkingConfigFor,
  type AITrace,
} from "@/lib/providers/ai";
import { callGemini } from "@/lib/scoring/ai";
import { aiTurnLines } from "@/lib/ai-turn-log";
import { engine } from "@/lib/conversation";
import {
  AI_BUDGET_MS,
  AI_FAST_FAILURE_MS,
  AI_HARD_LIMIT_MS,
  AI_RETRY_MIN_REMAINING_MS,
  CALLBACK_START_TIMEOUT_MS,
  VOICE_DEADLINE_MS,
} from "@/lib/deadline";

const ctx = { familyName: "Sun", inTimeWaster: false };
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
const ok = () => ({ text: JSON.stringify(valid), candidates: [{ finishReason: "STOP" }] });
const apiError = (status: number) => Object.assign(new Error(`HTTP ${status} quota for caller Quentin`), { name: "ApiError", status });
const modelsCalled = () => generateContent.mock.calls.map((c) => c[0].model as string);
const logs = () => vi.mocked(console.log).mock.calls.map((c) => c.join(" "));
/** Resolves with the rejection; fails the test if the promise resolves instead. */
function failure(p: Promise<unknown>): Promise<{ reason?: string; message: string }> {
  return p.then(
    () => {
      throw new Error("expected a failure");
    },
    (e: unknown) => e as { reason?: string; message: string },
  );
}

/** A request that answers (or fails) after `ms` of virtual time, honouring the abort signal. */
function after(ms: number, outcome: () => unknown, fail = false) {
  return (req: { config: { abortSignal: AbortSignal } }) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => (fail ? reject(outcome()) : resolve(outcome())), ms);
      req.config.abortSignal.addEventListener("abort", () => {
        clearTimeout(t);
        reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      });
    });
}

beforeEach(() => {
  generateContent.mockReset();
  process.env.GEMINI_API_KEY = "test-key-not-real";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("models", () => {
  it("flash-lite is the primary and flash the fallback", () => {
    expect(DEFAULT_GEMINI_MODEL).toBe("gemini-3.5-flash-lite");
    expect(DEFAULT_GEMINI_FALLBACK_MODEL).toBe("gemini-3.5-flash");
    expect(geminiModel({})).toBe("gemini-3.5-flash-lite");
    expect(geminiFallbackModel({})).toBe("gemini-3.5-flash");
  });

  it("GEMINI_MODEL and GEMINI_FALLBACK_MODEL override them", () => {
    const env = { GEMINI_MODEL: "gemini-3.6-flash", GEMINI_FALLBACK_MODEL: "gemini-3.6-flash-lite" };
    expect(geminiModel(env)).toBe("gemini-3.6-flash");
    expect(geminiFallbackModel(env)).toBe("gemini-3.6-flash-lite");
  });

  it("no retry model when the fallback would be the primary again", () => {
    expect(geminiFallbackModel({ GEMINI_MODEL: "gemini-3.5-flash" })).toBeNull();
    expect(geminiFallbackModel({ GEMINI_FALLBACK_MODEL: "gemini-3.5-flash-lite" })).toBeNull();
  });

  it("a malformed fallback falls back to the default", () => {
    expect(geminiFallbackModel({ GEMINI_FALLBACK_MODEL: "../x y" })).toBe("gemini-3.5-flash");
  });

  it("thinking: off for flash, MINIMAL for lite (which rejects 0 with HTTP 400)", () => {
    expect(thinkingConfigFor("gemini-3.5-flash")).toEqual({ thinkingBudget: 0 });
    expect(thinkingConfigFor("gemini-3.5-flash-lite")).toEqual({ thinkingLevel: "MINIMAL" });
    expect(thinkingConfigFor("gemini-3.1-flash-lite")).toEqual({ thinkingLevel: "MINIMAL" });
  });
});

describe("the retry rule", () => {
  it("retries only a fast, non-timeout failure with at least 2.5 s left, and only with a fallback", () => {
    const base = { elapsedMs: 200, remainingMs: 4900, timedOut: false, hasFallback: true };
    expect(shouldRetry(base)).toBe(true);
    expect(shouldRetry({ ...base, elapsedMs: AI_FAST_FAILURE_MS })).toBe(true);
    expect(shouldRetry({ ...base, elapsedMs: AI_FAST_FAILURE_MS + 1 })).toBe(false);
    expect(shouldRetry({ ...base, remainingMs: AI_RETRY_MIN_REMAINING_MS - 1 })).toBe(false);
    expect(shouldRetry({ ...base, timedOut: true })).toBe(false);
    expect(shouldRetry({ ...base, hasFallback: false })).toBe(false);
  });

  it("the budget fits: a retry after a 1.5 s failure still gets at least 2.5 s, all under the hard stop", () => {
    expect(AI_BUDGET_MS).toBeLessThan(AI_HARD_LIMIT_MS);
    expect(AI_BUDGET_MS - AI_FAST_FAILURE_MS).toBeGreaterThanOrEqual(AI_RETRY_MIN_REMAINING_MS);
    expect(AI_HARD_LIMIT_MS).toBe(5300);
    expect(AI_HARD_LIMIT_MS + CALLBACK_START_TIMEOUT_MS).toBeLessThanOrEqual(VOICE_DEADLINE_MS - 1000);
  });
});

describe("one retry on the other model", () => {
  it.each([429, 503, 400, 500])("primary fails fast with HTTP %i: flash answers, trace records it", async (status) => {
    generateContent.mockRejectedValueOnce(apiError(status)).mockResolvedValueOnce(ok());
    const trace: AITrace = {};
    const out = await new GeminiAI().generateTurn([], "Hello", ctx, trace);
    expect(out.reply).toBe(valid.reply);
    expect(modelsCalled()).toEqual(["gemini-3.5-flash-lite", "gemini-3.5-flash"]);
    expect(trace).toEqual({
      model: "gemini-3.5-flash",
      retry: { from: "gemini-3.5-flash-lite", to: "gemini-3.5-flash", reason: `ApiError HTTP ${status}` },
    });
    // Each model gets its own thinking config.
    expect(generateContent.mock.calls[0]![0].config.thinkingConfig).toEqual({ thinkingLevel: "MINIMAL" });
    expect(generateContent.mock.calls[1]![0].config.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it("a fast invalid-JSON answer is retried too", async () => {
    generateContent.mockResolvedValueOnce({ text: "not json" }).mockResolvedValueOnce(ok());
    const trace: AITrace = {};
    await new GeminiAI().generateTurn([], "Hello", ctx, trace);
    expect(trace.retry?.reason).toBe("invalid JSON");
    expect(trace.model).toBe("gemini-3.5-flash");
  });

  it("only once: both failing gives AIUnavailableError with the second reason", async () => {
    generateContent.mockRejectedValueOnce(apiError(429)).mockRejectedValueOnce(apiError(503));
    const trace: AITrace = {};
    const err = await failure(new GeminiAI().generateTurn([], "Hello", ctx, trace));
    expect(err.reason).toBe("ApiError HTTP 503");
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(trace.model).toBeUndefined();
    expect(trace.retry?.to).toBe("gemini-3.5-flash");
  });

  it("no retry when the primary answers", async () => {
    generateContent.mockResolvedValueOnce(ok());
    const trace: AITrace = {};
    await new GeminiAI().generateTurn([], "Hello", ctx, trace);
    expect(modelsCalled()).toEqual(["gemini-3.5-flash-lite"]);
    expect(trace).toEqual({ model: "gemini-3.5-flash-lite" });
  });

  it("no retry when the fallback is the primary", async () => {
    vi.stubEnv("GEMINI_FALLBACK_MODEL", "gemini-3.5-flash-lite");
    generateContent.mockRejectedValueOnce(apiError(429));
    await expect(new GeminiAI().generateTurn([], "Hello", ctx)).rejects.toMatchObject({ reason: "ApiError HTTP 429" });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("the reason never carries the provider's message text", async () => {
    generateContent.mockRejectedValueOnce(apiError(429)).mockRejectedValueOnce(apiError(429));
    const trace: AITrace = {};
    const err = await failure(new GeminiAI().generateTurn([], "Hello", ctx, trace));
    expect(JSON.stringify([trace, err.message])).not.toContain("Quentin");
  });
});

describe("timing: never past the 5.3 s hard stop", () => {
  /** Abort delays requested by the provider, in order. */
  let aborts: number[] = [];
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    // AbortSignal.timeout runs on a timer the fake clock does not control:
    // route it through the (fake) setTimeout so aborts fire in virtual time.
    aborts = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms: number) => {
      aborts.push(ms);
      const c = new AbortController();
      setTimeout(() => c.abort(), ms);
      return c.signal;
    });
  });

  it("a slow failure (2 s) is not retried", async () => {
    generateContent.mockImplementationOnce(after(2000, () => apiError(503), true));
    const p = failure(new GeminiAI().generateTurn([], "Hello", ctx));
    await vi.advanceTimersByTimeAsync(2001);
    expect((await p).reason).toBe("ApiError HTTP 503");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("a primary timeout at 5 s is not retried", async () => {
    generateContent.mockImplementationOnce(after(60_000, ok));
    const p = failure(new GeminiAI().generateTurn([], "Hello", ctx));
    await vi.advanceTimersByTimeAsync(5001);
    expect((await p).reason).toBe("timeout");
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it("the retry's abort is what is left of the budget, so a slow retry ends before the hard stop", async () => {
    generateContent
      .mockImplementationOnce(after(1000, () => apiError(429), true))
      .mockImplementationOnce(after(60_000, ok));
    const start = Date.now();
    const p = failure(callGemini("Sun", [], "Hello"));
    await vi.advanceTimersByTimeAsync(AI_HARD_LIMIT_MS + 100);
    const err = await p;
    expect(err.reason).toBe("timeout");
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(aborts[0]).toBe(5000);
    expect(aborts[1]).toBeLessThanOrEqual(AI_BUDGET_MS - 1000);
    expect(aborts[1]).toBeGreaterThanOrEqual(AI_RETRY_MIN_REMAINING_MS);
    expect(Date.now() - start).toBeLessThanOrEqual(AI_HARD_LIMIT_MS + 100);
  });

  it("property: whatever the two requests do, callGemini settles by the hard stop", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.record({ ms: fc.integer({ min: 0, max: 8000 }), fail: fc.boolean() }),
        fc.record({ ms: fc.integer({ min: 0, max: 8000 }), fail: fc.boolean() }),
        async (a, b) => {
          generateContent.mockReset();
          generateContent
            .mockImplementationOnce(after(a.ms, () => (a.fail ? apiError(429) : ok()), a.fail))
            .mockImplementationOnce(after(b.ms, () => (b.fail ? apiError(503) : ok()), b.fail));
          const start = Date.now();
          let settledAt = -1;
          void callGemini("Sun", [], "Hello").then(
            () => (settledAt = Date.now()),
            () => (settledAt = Date.now()),
          );
          await vi.advanceTimersByTimeAsync(AI_HARD_LIMIT_MS + 50);
          expect(settledAt).toBeGreaterThanOrEqual(start);
          expect(settledAt - start).toBeLessThanOrEqual(AI_HARD_LIMIT_MS);
          expect(generateContent.mock.calls.length).toBeLessThanOrEqual(2);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe("temperature and the bank examples (false alarm on a real bank callback)", () => {
  it("screening (the scoring call) runs at temperature 0", async () => {
    generateContent.mockResolvedValue(ok());
    await new GeminiAI().generateTurn([], "Hello", ctx);
    expect(generateContent.mock.calls[0]![0].config.temperature).toBe(0);
  });

  it("the time-waster persona keeps 0.2 so its lines vary", async () => {
    generateContent.mockResolvedValue(ok());
    await new GeminiAI().generateTurn([], "Hello", { familyName: "Sun", inTimeWaster: true });
    expect(generateContent.mock.calls[0]![0].config.temperature).toBe(0.2);
  });

  it("a retry on the fallback model uses the same temperature", async () => {
    generateContent.mockRejectedValueOnce(apiError(429)).mockResolvedValueOnce(ok());
    await new GeminiAI().generateTurn([], "Hello", ctx);
    expect(generateContent.mock.calls.map((c) => c[0].config.temperature)).toEqual([0, 0]);
  });

  it("the screening prompt contrasts a real bank callback (LOW) with a bank scam (HIGH)", async () => {
    generateContent.mockResolvedValue(ok());
    await new GeminiAI().generateTurn([], "Hello", ctx);
    const prompt = generateContent.mock.calls[0]![0].config.systemInstruction as string;
    expect(prompt).toMatch(/is NOT a red flag by\s+itself/);
    expect(prompt).toMatch(/Please hang up and call the number on the\s+back of your card[^\n]*-> 10, \[\]/);
    expect(prompt).toMatch(/LOW: it asks for no code, PIN, card number, payment or transfer/);
    expect(prompt).toMatch(/Confirm your PIN, read me the code we texted/);
    expect(prompt).toMatch(/-> 95,\s+\[credential_request, payment_method, authority\]/);
  });
});

describe("history: only the last 6 entries", () => {
  it("sends at most 6 earlier entries, newest kept, plus the latest line", async () => {
    generateContent.mockResolvedValue(ok());
    const history = Array.from({ length: 11 }, (_, i) => ({
      speaker: (i % 2 === 0 ? "caller" : "system") as "caller" | "system",
      text: `entry-${i}`,
    }));
    await new GeminiAI().generateTurn(history, "latest-line", ctx);
    const prompt = generateContent.mock.calls[0]![0].contents as string;
    expect(GEMINI_HISTORY_TURNS).toBe(6);
    // Whole prompt lines, so "entry-1" is not found inside "entry-10".
    const lines = prompt.split("\n").filter((l) => /^(CALLER|GHOSTLINE): /.test(l));
    expect(lines).toEqual([
      "GHOSTLINE: entry-5",
      "CALLER: entry-6",
      "GHOSTLINE: entry-7",
      "CALLER: entry-8",
      "GHOSTLINE: entry-9",
      "CALLER: entry-10",
      "CALLER: latest-line",
    ]);
  });

  it("a short history is sent whole", async () => {
    generateContent.mockResolvedValue(ok());
    await new GeminiAI().generateTurn([{ speaker: "caller", text: "first" }], "second", ctx);
    const prompt = generateContent.mock.calls[0]![0].contents as string;
    expect(prompt).toContain("first");
    expect(prompt.match(/^(CALLER|GHOSTLINE): /gm)).toHaveLength(2);
  });
});

describe("dev log lines", () => {
  it("formats ok, retry and rules-fallback", () => {
    expect(aiTurnLines({ ok: true, ms: 736.2, model: "gemini-3.5-flash-lite" })).toEqual([
      "ai: gemini-3.5-flash-lite ok (736 ms)",
    ]);
    expect(
      aiTurnLines({ ok: true, ms: 1900, model: "gemini-3.5-flash", retry: { to: "gemini-3.5-flash", reason: "ApiError HTTP 429" } }),
    ).toEqual(["ai: retry gemini-3.5-flash after ApiError HTTP 429", "ai: gemini-3.5-flash ok (1900 ms)"]);
    expect(aiTurnLines({ ok: false, reason: "timeout" })).toEqual(["ai: rules-fallback (timeout)"]);
  });

  it("through the engine in dev: a 429 on lite, then flash answers", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AI_PROVIDER", "gemini");
    generateContent.mockRejectedValueOnce(apiError(429)).mockResolvedValueOnce(ok());
    const out = await engine({ callSid: "CA_x", speechResult: "my grandson Quentin, 5000 dollars", currentState: "screening", currentRiskScore: 0 });
    expect(out.reply).toBe(valid.reply);
    const lines = logs().filter((l) => l.startsWith("ai:"));
    expect(lines).toEqual([
      "ai: retry gemini-3.5-flash after ApiError HTTP 429",
      expect.stringMatching(/^ai: gemini-3\.5-flash ok \(\d+ ms\)$/),
    ]);
    const everything = [...logs(), ...vi.mocked(console.error).mock.calls.flat().map(String)].join(" ");
    expect(everything).not.toMatch(/Quentin|5000|grandson|test-key-not-real/);
  });

  it("nothing is printed outside development", async () => {
    vi.stubEnv("NODE_ENV", "test");
    generateContent.mockResolvedValueOnce(ok());
    await engine({ callSid: "CA_x", speechResult: "Hello", currentState: "screening", currentRiskScore: 0 });
    expect(logs().some((l) => l.startsWith("ai:"))).toBe(false);
  });
});
