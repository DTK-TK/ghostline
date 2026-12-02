/**
 * Judge bug 6: the time-waster persona said "Did you say X? Marmalade..." on
 * every turn. Now the tactic changes every turn, and the same opening words
 * are never heard in 3 consecutive turns.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  ALL_TACTIC_LINES,
  TACTICS,
  TACTIC_LINES,
  classifyTactics,
  choosePersonaReply,
  followsRules,
  nextTactic,
  openingWords,
} from "@/lib/persona-tactics";
import { ENTRY_LINE, GRANDMOTHER_LINES } from "@/lib/time-waster";
import { checkReply } from "@/lib/scoring/reply-guard";
import { buildTimeWasterPrompt } from "@/lib/providers/ai";

/** The bug: what the model said every turn. */
const REPEATED_AI_REPLY = "Did you say banana? Marmalade is on my lap.";

function assertVariety(replies: string[]): void {
  for (let i = 1; i < replies.length; i++) {
    const prev = new Set(classifyTactics(replies[i - 1]!));
    const now = classifyTactics(replies[i]!);
    expect(now.some((t) => prev.has(t)), `turn ${i}: same tactic twice in a row: ${replies[i - 1]} / ${replies[i]}`).toBe(false);
  }
  for (let i = 2; i < replies.length; i++) {
    const three = [replies[i - 2]!, replies[i - 1]!, replies[i]!].map((r) => openingWords(r));
    expect(new Set(three).size, `turns ${i - 2}-${i}: same opening words 3 turns running`).toBeGreaterThan(1);
  }
  for (let i = 1; i < replies.length; i++) {
    expect(openingWords(replies[i]!)).not.toBe(openingWords(replies[i - 1]!));
  }
}

describe("scripted lines", () => {
  it("cover the seven tactics, each with at least three lines", () => {
    expect([...TACTICS]).toEqual(["mishear", "glasses", "cat", "kettle", "spell_name", "long_story", "put_phone_down"]);
    for (const t of TACTICS) expect(TACTIC_LINES[t].length).toBeGreaterThanOrEqual(3);
  });

  it.each(ALL_TACTIC_LINES.map((l) => [l]))("is short, kind and safe: %s", (line) => {
    expect(line.split(/\s+/).length).toBeLessThan(20);
    expect(line.split(/[.!?]+(?:\s|$)/).filter((s) => s.trim()).length).toBeLessThanOrEqual(2);
    expect(line).not.toMatch(/scam|fraud|police|report|suspicious|risk|record/i);
    expect(checkReply(line).ok).toBe(true); // voice rules: no household information
  });

  it("every scripted line is recognised as exactly its own tactic", () => {
    for (const t of TACTICS) for (const line of TACTIC_LINES[t]) expect(classifyTactics(line)).toEqual([t]);
  });

  it("the entry line is a glasses line and GRANDMOTHER_LINES holds every scripted line", () => {
    expect(classifyTactics(ENTRY_LINE)).toEqual(["glasses"]);
    expect([...GRANDMOTHER_LINES].sort()).toEqual([...ALL_TACTIC_LINES].sort());
  });

  it("the bug line used two tactics at once", () => {
    expect(classifyTactics(REPEATED_AI_REPLY).sort()).toEqual(["cat", "mishear"]);
  });
});

describe("nextTactic", () => {
  it("never returns a tactic the previous reply used", () => {
    for (const line of ALL_TACTIC_LINES.concat([REPEATED_AI_REPLY, ENTRY_LINE])) {
      for (let turn = 0; turn < 12; turn++) {
        const used = classifyTactics(line);
        expect(used).not.toContain(nextTactic(line, turn));
      }
    }
  });
  it("rotates through different tactics as turns advance", () => {
    const seen = new Set(Array.from({ length: 7 }, (_, i) => nextTactic(null, i)));
    expect(seen.size).toBe(7);
  });
});

describe("10 turns of the persona", () => {
  it("scripted lines only (no AI): different tactic every turn, no opening repeated", () => {
    const replies = [ENTRY_LINE];
    for (let turn = 0; turn < 10; turn++) {
      replies.push(choosePersonaReply({ previousReplies: replies.slice(-8), aiReply: null, turnIndex: turn }));
    }
    expect(replies).toHaveLength(11);
    assertVariety(replies);
  });

  it("an AI that says the same thing every turn is overruled after the first", () => {
    const replies = [ENTRY_LINE];
    for (let turn = 0; turn < 10; turn++) {
      replies.push(choosePersonaReply({ previousReplies: replies.slice(-8), aiReply: REPEATED_AI_REPLY, turnIndex: turn }));
    }
    assertVariety(replies);
    expect(replies.filter((r) => r === REPEATED_AI_REPLY).length).toBeLessThanOrEqual(5);
    // It was not "Did you say ... Marmalade" every turn.
    expect(replies.filter((r) => /^did you say/i.test(r)).length).toBeLessThan(4);
  });

  it("an AI whose replies vary is used as it is", () => {
    const ai = ["Pardon, dear? I thought you said tomatoes.", "Oh bother, my kettle is whistling again.", "Is that a K or a C, dear? I'm writing it down."];
    const replies = [ENTRY_LINE];
    ai.forEach((reply, turn) => {
      replies.push(choosePersonaReply({ previousReplies: replies.slice(-8), aiReply: reply, turnIndex: turn }));
    });
    expect(replies.slice(1)).toEqual(ai);
  });

  it("property: any AI reply sequence over 10 turns still follows the rules", () => {
    const replyArb = fc.oneof(
      fc.constantFrom(REPEATED_AI_REPLY, ...ALL_TACTIC_LINES, "Hello dear.", "Oh my goodness gracious me."),
      fc.constant(null),
    );
    fc.assert(
      fc.property(fc.array(replyArb, { minLength: 10, maxLength: 10 }), (aiReplies) => {
        const replies = [ENTRY_LINE];
        aiReplies.forEach((aiReply, turn) => {
          replies.push(choosePersonaReply({ previousReplies: replies.slice(-8), aiReply, turnIndex: turn }));
        });
        assertVariety(replies);
        for (const r of replies.slice(1)) expect(r.split(/\s+/).length).toBeLessThan(25);
      }),
      { numRuns: 100 },
    );
  });

  it("followsRules rejects a repeated tactic, a repeated opening and an exact repeat", () => {
    expect(followsRules("Marmalade just knocked over my plant. Oh, that naughty cat!", ["I was just feeding the cat."])).toBe(false);
    expect(followsRules("Oh dear, the kettle is on.", ["Oh dear, I lost my slippers."])).toBe(false);
    expect(followsRules("Hold on, I need to find my slippers. I'll put the phone down.", ["Hold on, I need to find my slippers. I'll put the phone down."])).toBe(false);
    expect(followsRules("The kettle is boiling over! Goodness, give me a moment.", ["Pardon, dear?"])).toBe(true);
  });
});

describe("the AI prompt", () => {
  it("asks for the chosen tactic only, and never starts with Did you say", () => {
    const p = buildTimeWasterPrompt("kettle");
    expect(p).toContain("ONLY this stalling tactic");
    expect(p).toContain("kettle");
    expect(p).not.toContain("Mishear what the caller says");
    expect(p).toContain('Do not start with "Did you say"');
    expect(p).toContain("Marmalade");
  });
  it("without a tactic it lists all of them and asks for a change every turn", () => {
    const p = buildTimeWasterPrompt();
    for (const word of ["mishear", "glasses", "cat", "kettle", "spell", "story", "phone down"]) expect(p).toContain(word);
    expect(p).toContain("change it every turn");
  });
});

// ---------------------------------------------------------------------------
// Through the real engine, 10 persona turns, with an AI stuck on one reply.
// ---------------------------------------------------------------------------
const mem = vi.hoisted(() => ({ events: [] as any[], t: 0 }));
vi.mock("@/lib/db", () => ({
  getCallBySid: vi.fn(async () => ({
    id: "call-1",
    household_id: "hh-1",
    claimed_identity: null,
    summary: null,
    risk_score: 90,
    risk_level: "high",
    is_simulated: true,
  })),
  getHousehold: vi.fn(async () => ({ id: "hh-1", family_name: "Testerson", time_waster_enabled: true })),
  getCallEvents: vi.fn(async () => mem.events.slice()),
  updateCall: vi.fn(async () => undefined),
  appendEvent: vi.fn(async (e: any) => {
    mem.events.push({ ...e, created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, mem.t++)).toISOString() });
  }),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

describe("engine: 10 persona turns with an AI stuck on one reply", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    mem.events = [
      {
        type: "state_change",
        payload: { from: "screening", to: "time_wasted", started_at: "2026-01-01T00:00:00.000Z" },
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ];
    mem.t = 1;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function runTenTurns(aiReply: string | null) {
    const ai = await import("@/lib/scoring/ai");
    const spy =
      aiReply === null
        ? vi.spyOn(ai, "callGemini").mockRejectedValue(new ai.GeminiUnavailableError("down"))
        : vi.spyOn(ai, "callGemini").mockResolvedValue({
            reply: aiReply, risk_score: 90, flags: [], claims_family: false, claimed_identity: null,
            requested_amount: null, payment_method: null, summary: "",
          } as never);
    const { engine } = await import("@/lib/conversation");
    // The entry line was said just before the entry event, as the engine stores it.
    mem.events.unshift({ type: "transcript", payload: { speaker: "system", text: ENTRY_LINE }, created_at: "2026-01-01T00:00:00.000Z" });
    const replies = [ENTRY_LINE];
    for (let turn = 0; turn < 10; turn++) {
      vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, 0, 5 + turn)));
      mem.events.push({ type: "transcript", payload: { speaker: "caller", text: "Please just pay me now." }, created_at: new Date().toISOString() });
      const out = await engine({ callSid: "CA1", speechResult: "Please just pay me now.", currentState: "time_wasted", currentRiskScore: 90 });
      expect(out.nextState).toBe("time_wasted");
      replies.push(out.reply);
    }
    return { replies, spy };
  }

  it("the AI says 'Did you say banana? Marmalade...' every turn, the callers hear variety", async () => {
    const { replies, spy } = await runTenTurns(REPEATED_AI_REPLY);
    expect(replies).toHaveLength(11);
    assertVariety(replies);
    expect(new Set(replies).size).toBeGreaterThanOrEqual(8);
    // Each persona turn told the AI which tactic to use, and it was never the one just heard.
    const tactics = spy.mock.calls.map((c) => c[5]);
    expect(tactics.every((t) => typeof t === "string")).toBe(true);
    for (let i = 1; i < tactics.length; i++) expect(tactics[i]).not.toBe(tactics[i - 1]);
  });

  it("with the AI down, scripted lines rotate the same way", async () => {
    const { replies } = await runTenTurns(null);
    assertVariety(replies);
    expect(new Set(replies).size).toBeGreaterThanOrEqual(9);
    for (const r of replies.slice(1)) expect(ALL_TACTIC_LINES).toContain(r);
  });
});
