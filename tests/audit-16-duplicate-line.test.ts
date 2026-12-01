/**
 * Audit fix #16: the latest caller line goes once to the rules scoring and
 * once to the AI. processTurn stores the line before engine() runs, so the
 * stored copy must not be sent as well.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallEventRow } from "@/lib/db";
import { withoutCurrentCallerTurn } from "@/lib/current-turn";

let events: CallEventRow[] = [];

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
  getCallEvents: vi.fn(async () => events),
  updateCall: vi.fn(async () => undefined),
  appendEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

let seq = 0;
function transcript(speaker: "caller" | "system", text: string): CallEventRow {
  return {
    id: `e${++seq}`,
    call_id: "call-1",
    type: "transcript",
    payload: { type: "transcript", speaker, text },
    created_at: new Date(1_700_000_000_000 + seq * 1000).toISOString(),
  };
}

describe("withoutCurrentCallerTurn", () => {
  it("drops the trailing caller line that equals the current speech", () => {
    const evs = [transcript("caller", "hello"), transcript("system", "who is this"), transcript("caller", "it is Bob")];
    const out = withoutCurrentCallerTurn(evs, "it is Bob");
    expect(out.map((e) => e.payload["text"])).toEqual(["hello", "who is this"]);
  });

  it("keeps an earlier identical line (only the last one is the current turn)", () => {
    const evs = [transcript("caller", "hello"), transcript("system", "who?"), transcript("caller", "hello")];
    expect(withoutCurrentCallerTurn(evs, "hello")).toHaveLength(2);
  });

  it("returns the events unchanged when the last transcript is not the current line", () => {
    const evs = [transcript("caller", "hello"), transcript("system", "who?")];
    expect(withoutCurrentCallerTurn(evs, "hello")).toBe(evs);
    expect(withoutCurrentCallerTurn([], "hello")).toEqual([]);
  });

  it("treats an empty (silent) stored turn as the current turn", () => {
    const evs = [transcript("caller", "hi"), transcript("system", "name?"), transcript("caller", "")];
    expect(withoutCurrentCallerTurn(evs, "")).toHaveLength(2);
  });
});

describe("engine sends the latest caller line once", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    seq = 0;
    events = [
      transcript("caller", "Hello, this is the clinic."),
      transcript("system", "Thank you. Could you tell me more about why you're calling?"),
      transcript("caller", "You must pay with gift cards."),
    ];
  });
  afterEach(() => vi.restoreAllMocks());

  it("passes the AI a history without the current line, and the line as latestSpeech", async () => {
    const ai = await import("@/lib/scoring/ai");
    const spy = vi.spyOn(ai, "callGemini").mockResolvedValue({
      reply: "Thank you.",
      risk_score: 0,
      flags: [],
      claims_family: false,
      claimed_identity: null,
      requested_amount: null,
      payment_method: null,
      summary: "",
    } as any);
    const { engine } = await import("@/lib/conversation");
    await engine({
      callSid: "CA_x",
      speechResult: "You must pay with gift cards.",
      currentState: "screening",
      currentRiskScore: 0,
    });
    const [, history, latest] = spy.mock.calls[0]!;
    expect(latest).toBe("You must pay with gift cards.");
    expect(history.map((t) => t.text)).toEqual([
      "Hello, this is the clinic.",
      "Thank you. Could you tell me more about why you're calling?",
    ]);
  });

  it("gives the rules scorer each caller line exactly once, in order", async () => {
    const ai = await import("@/lib/scoring/ai");
    vi.spyOn(ai, "callGemini").mockRejectedValue(new ai.GeminiUnavailableError(new Error("down")));
    const rules = await import("@/lib/scoring/rules");
    const spy = vi.spyOn(rules, "scoreRules");
    const { engine } = await import("@/lib/conversation");
    await engine({
      callSid: "CA_x",
      speechResult: "You must pay with gift cards.",
      currentState: "screening",
      currentRiskScore: 0,
    });
    expect(spy.mock.calls[0]![0]).toEqual(["Hello, this is the clinic.", "You must pay with gift cards."]);
  });
});
