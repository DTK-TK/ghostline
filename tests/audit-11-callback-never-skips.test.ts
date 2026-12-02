/**
 * Audit fix #11: the callback never silently skips. With no clean name it asks
 * about "someone", and the family-claim pattern is ORed with the AI's
 * claims_family on every turn. Runs the real processTurn() and engine() with an
 * in-memory database and a recorded AI call.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { callbackPromptText } from "@/lib/twiml";

const mem = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  household: {} as Record<string, any>,
  targets: [] as Record<string, any>[],
  callbackCall: vi.fn(),
  gemini: vi.fn(),
  seq: 0,
}));
vi.mock("@/lib/db", () => ({
  getHousehold: async () => mem.household,
  getCallBySid: async () => (mem.call ? { ...mem.call } : null),
  updateCall: async (_sid: string, patch: Record<string, any>) => {
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) mem.call![k] = v;
    return { ...mem.call };
  },
  appendEvent: async (e: Record<string, any>) => {
    const row = { id: String(++mem.seq), created_at: new Date().toISOString(), ...e };
    mem.events.push(row);
    return row;
  },
  getCallEvents: async () => mem.events.slice(),
  getCallbackTargets: async () => mem.targets,
}));
vi.mock("@/lib/providers", () => ({
  getTelephony: () => ({ startCallbackCall: mem.callbackCall }),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));
vi.mock("@/lib/scoring/ai", async (orig) => {
  const real = await orig<typeof import("@/lib/scoring/ai")>();
  return { ...real, callGemini: (...a: unknown[]) => mem.gemini(...a) };
});

import { processTurn } from "@/lib/turn";
import { HOLD_REPLY } from "@/lib/callback";

const AI = {
  reply: "Thank you. Who are you calling for?",
  risk_score: 0,
  flags: [] as string[],
  claims_family: false,
  claimed_identity: null as string | null,
  summary: "",
  requested_amount: null,
  payment_method: null,
};

beforeEach(() => {
  mem.events = [];
  mem.targets = [{ id: "t1", name: "Alex", phone: "+15550100001" }];
  mem.callbackCall.mockReset();
  mem.callbackCall.mockResolvedValue(undefined);
  mem.gemini.mockReset();
  mem.gemini.mockResolvedValue(AI);
  mem.household = {
    id: "hh",
    family_name: "Sun",
    senior_phone: "+15550000000",
    safe_word_hash: "not-a-hash",
    time_waster_enabled: false,
  };
  mem.call = {
    id: "call-1",
    call_sid: "CA_cb",
    household_id: "hh",
    state: "screening",
    risk_score: 0,
    risk_level: "low",
    claimed_identity: null,
    summary: null,
    is_simulated: false,
  };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function say(speech: string) {
  const r = await processTurn({ callSid: "CA_cb", speech, source: "twilio" });
  if (r.kind !== "turn") throw new Error("not found");
  mem.call!.state = r.nextState;
  return r;
}

describe("the callback never silently skips", () => {
  it('no clean name: the family member is called about "someone" and the caller is held', async () => {
    const r = await say("Grandma it's me, I'm in trouble.");
    expect(r.hold).toBe(true);
    expect(r.reply).toBe(HOLD_REPLY);
    expect(mem.callbackCall).toHaveBeenCalledTimes(1);
    expect(mem.callbackCall.mock.calls[0]![2]).toBe("someone");
    expect(mem.events.some((e) => e.type === "callback_started")).toBe(true);
  });

  it("a clean name in the speech is used even when the AI returns none", async () => {
    await say("Hi Grandma, it's Emma. I'm coming on Saturday.");
    expect(mem.callbackCall.mock.calls[0]![2]).toBe("Emma");
    expect(mem.call!.claimed_identity).toBe("Emma");
  });

  it('an AI name that is not a name ("in trouble") is dropped, not stored and not spoken', async () => {
    mem.gemini.mockResolvedValue({ ...AI, claimed_identity: "in trouble" });
    await say("Grandma it's me, I'm in trouble.");
    // Never spoken as a name. Stored as the relationship the caller claimed ("it's me, grandma").
    expect(mem.callbackCall.mock.calls[0]![2]).toBe("someone");
    expect(mem.call!.claimed_identity).toBe("grandchild");
  });

  it("the AI's name is used when the caller really said it", async () => {
    mem.gemini.mockResolvedValue({ ...AI, claims_family: true, claimed_identity: "Jordan Lee" });
    await say("Hello, Jordan Lee here.");
    expect(mem.callbackCall.mock.calls[0]![2]).toBe("Jordan Lee");
  });

  it("an AI name the caller never said is dropped (identity comes only from explicit claims)", async () => {
    mem.gemini.mockResolvedValue({ ...AI, claims_family: true, claimed_identity: "Jordan" });
    await say("Hello, it's me.");
    expect(mem.callbackCall.mock.calls[0]![2]).toBe("someone");
    expect(mem.call!.claimed_identity).toBe("family member");
  });
});

describe("the family-claim pattern is ORed with the AI's claims_family", () => {
  it("challenges a family claim the AI missed (AI up, claims_family false)", async () => {
    // Simulated calls never dial, so the reply is the challenge itself.
    mem.call!.is_simulated = true;
    const r = await say("Grandma it's me, I'm in trouble.");
    expect(r.reply).toBe("What's the family word?");
    expect(r.nextState).toBe("screening");
    expect(mem.callbackCall).not.toHaveBeenCalled();
  });

  it("does not challenge a caller who only talks about a relative", async () => {
    mem.call!.is_simulated = true;
    const r = await say("I'm calling about your grandson's prescription.");
    expect(r.reply).not.toBe("What's the family word?");
    expect(mem.callbackCall).not.toHaveBeenCalled();
  });
});

describe("the callback prompt", () => {
  it('says "someone claiming to be a family member" when there is no name', () => {
    expect(callbackPromptText("someone", "Sun")).toContain("Someone claiming to be a family member is calling the Sun family");
    expect(callbackPromptText("someone", "Sun")).not.toMatch(/they are someone/i);
  });

  it("names the caller when there is a name", () => {
    expect(callbackPromptText("Emma", "Sun")).toContain("Someone saying they are Emma is calling the Sun family");
  });
});
