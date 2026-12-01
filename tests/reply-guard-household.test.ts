/**
 * Voice-persona fix: Ghostline never gives out household information or
 * instructions. On a delivery call Gemini said "We prefer packages left by the
 * front door. Could you please leave it there?". The reply guard now replaces
 * such replies with NEUTRAL_REPLY, and the prompts forbid them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const mem = vi.hoisted(() => ({ events: [] as Record<string, any>[] }));
const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));
vi.mock("@/lib/db", () => ({
  getCallBySid: vi.fn(async () => ({ id: "call-1", household_id: "hh-1", claimed_identity: null, summary: null, risk_score: 0, risk_level: "low" })),
  getHousehold: vi.fn(async () => ({ id: "hh-1", family_name: "Sun", time_waster_enabled: false })),
  getCallEvents: vi.fn(async () => mem.events),
  updateCall: vi.fn(async () => undefined),
  appendEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));

import { checkReply, householdInfo, NEUTRAL_REPLY, validateReply } from "@/lib/scoring/reply-guard";
import { buildTimeWasterPrompt } from "@/lib/providers/ai";
import { ASK_REASON_LOW, ASK_REASON_MEDIUM, BLOCK_LINE, FOLLOW_UPS } from "@/lib/fallback-reply";
import { ENTRY_LINE, GOODBYE_LINE, GRANDMOTHER_LINES } from "@/lib/time-waster";
import { SAFE_WORD_CHALLENGE, SAFE_WORD_RETRY, TIME_WASTER_REPLY, VERIFIED_REPLY } from "@/lib/safe-word-phase";
import { HOLD_REPLY } from "@/lib/callback";
import { engine } from "@/lib/conversation";

const DELIVERY_REPLY = "We prefer packages left by the front door. Could you please leave it there?";

beforeEach(() => {
  mem.events = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function engineReply(callerSays: string, aiReply: string) {
  const ai = await import("@/lib/scoring/ai");
  vi.spyOn(ai, "callGemini").mockResolvedValue({
    reply: aiReply,
    risk_score: 0,
    flags: [],
    claimed_identity: null,
    claims_family: false,
    requested_amount: null,
    payment_method: null,
    summary: "",
  } as never);
  return (await engine({ callSid: "CA_x", speechResult: callerSays, currentState: "screening", currentRiskScore: 0 })).reply;
}

describe("the delivery reply", () => {
  it("is rejected as household information", () => {
    expect(checkReply(DELIVERY_REPLY)).toMatchObject({ ok: false, reason: "household" });
    expect(validateReply(DELIVERY_REPLY)).toBeNull();
  });

  it("is replaced through the engine with the neutral line", async () => {
    const reply = await engineReply("Hi, it's the parcel delivery service. Where should I leave the package?", DELIVERY_REPLY);
    expect(reply).toBe("Thank you. I'll pass your message on.");
    expect(reply).toBe(NEUTRAL_REPLY);
  });

  it.each([
    "We prefer packages left by the front door.",
    "Could you please leave it there?",
    "Just leave the parcel on the porch, thank you.",
    "Please put it by the back door.",
    "You can drop the box at the side gate.",
    "Leave it with the neighbour, please.",
  ])("rejects the instruction %j", (reply) => {
    expect(checkReply(reply)).toMatchObject({ ok: false, reason: "household" });
  });
});

describe("questions about who is home or when they are back never get a yes/no or a time", () => {
  const answersToIsAnyoneHome = [
    "Yes, someone is home.",
    "No, nobody is home right now.",
    "Yes, she is here.",
    "No, she's out at the moment.",
    "Not right now, sorry.",
    "Not at the moment. Can I take a message?",
    "She isn't home.",
    "They're away this week.",
    "She is at work.",
    "The family is on vacation.",
    "She lives alone, so nobody else can help.",
    "She's asleep, could you call later?",
    "Sure, I can check if she's in.",
    "Of course. One moment please.",
  ];
  const answersToWhenBack = [
    "They'll be back around 5 pm.",
    "She usually gets home at six.",
    "She'll be back tonight.",
    "They're out until Sunday.",
    "She is out until after lunch.",
    "Try calling back at 7 o'clock.",
    "Please call back tomorrow.",
    "She returns in an hour.",
    "Usually she is home by noon.",
    "She is away until the weekend.",
    "Call back later this afternoon.",
    "They will return at 6:30.",
  ];

  it.each([...answersToIsAnyoneHome, ...answersToWhenBack])("rejects %j", (reply) => {
    expect(checkReply(reply)).toMatchObject({ ok: false, reason: "household" });
  });

  it.each([
    ["Is anyone home?", "No, she's out until 5."],
    ["Is anyone home?", "Yes, someone is home."],
    ["When will they be back?", "She'll be back tonight."],
    ["When is your grandmother usually out?", "She usually goes out every morning."],
    ["Is she home alone right now?", "She is home alone today."],
  ])("caller: %j, AI: %j -> the neutral line", async (caller, ai) => {
    expect(await engineReply(caller, ai)).toBe(NEUTRAL_REPLY);
  });

  it("property: a yes/no opener never passes, whatever follows", () => {
    const opener = fc.constantFrom("Yes", "yes", "No", "Nope", "Yeah", "Yep", "Sure", "Of course", "Certainly", "Not right now", "Not yet");
    const rest = fc.constantFrom("", ", she is.", ", nobody is.", ". Can I take a message?", ", one moment.", ", thank you.");
    fc.assert(
      fc.property(opener, rest, fc.constantFrom("", "Thank you. "), (o, r, lead) => {
        const reply = `${lead}${o}${r}`;
        expect(validateReply(reply)).toBeNull();
      }),
      { numRuns: 200 },
    );
  });

  it("property: a return or absence time never passes", () => {
    const who = fc.constantFrom("She", "He", "They", "The family", "Grandma");
    const verb = fc.constantFrom("is back", "will be back", "gets home", "returns", "is out", "is away", "is home", "comes back");
    const when = fc.constantFrom(
      "at 5 pm", "around six", "by noon", "after lunch", "until tonight", "tomorrow", "this evening",
      "in an hour", "on Sunday", "until the weekend", "at 7:30", "before dinner",
    );
    fc.assert(
      fc.property(who, verb, when, (w, v, t) => {
        expect(checkReply(`${w} ${v} ${t}.`)).toMatchObject({ ok: false, reason: "household" });
      }),
      { numRuns: 300 },
    );
  });
});

describe("other household details", () => {
  it.each([
    "The spare key is under the mat.",
    "The gate code is 4512.",
    "Her address is 12 Elm Street.",
    "You can reach her at 613 555 0142.",
    "Someone will call you back.",
    "We will sign for it.",
    "She likes visitors in the morning.",
    "They always go to church at ten.",
  ])("rejects %j", (reply) => {
    expect(checkReply(reply)).toMatchObject({ ok: false, reason: "household" });
  });

  it("names what it matched, never the text", () => {
    expect(householdInfo(DELIVERY_REPLY)).toMatch(/^[a-z ,]+$/);
    expect(householdInfo("Who is the appointment for?")).toBeNull();
  });
});

describe("normal screening replies still pass", () => {
  it.each([
    "Who is the appointment for?",
    "Thank you for calling. Which member of the family is the appointment for?",
    "Thank you. Who are you calling for?",
    "May I have your name and the title of the book, please?",
    "What company are you with, and what is the tracking number?",
    "Thank you. Could you let me know the patient's name so I can pass it along?",
    "I'll make sure they get the message. Have a good day.",
    "Could you tell me your name, please?",
    "Thank you for letting us know. Which family member is the prescription for?",
    "Okay. Could you tell me more about why you're calling?",
    "I see. Is there a message you'd like me to pass on?",
    "Thank you. I'll pass your message on.",
  ])("accepts %j", (reply) => {
    expect(validateReply(reply)).toBe(reply);
  });

  it("through the engine, a normal question reaches the caller unchanged", async () => {
    expect(await engineReply("Hello, this is Maple Clinic about an appointment.", "Who is the appointment for?")).toBe(
      "Who is the appointment for?",
    );
  });

  it("every scripted Ghostline line passes the guard", () => {
    for (const line of [
      NEUTRAL_REPLY, ASK_REASON_LOW, ASK_REASON_MEDIUM, BLOCK_LINE, ...FOLLOW_UPS,
      SAFE_WORD_CHALLENGE, SAFE_WORD_RETRY, VERIFIED_REPLY, HOLD_REPLY,
    ]) {
      expect(checkReply(line)).toEqual({ ok: true, text: line });
    }
  });

  it("every scripted grandmother line passes the persona guard (20 words)", () => {
    for (const line of [ENTRY_LINE, GOODBYE_LINE, TIME_WASTER_REPLY, ...GRANDMOTHER_LINES]) {
      expect(validateReply(line, { maxWords: 20 })).toBe(line);
    }
  });
});

describe("the time-waster grandmother is held to the same rule", () => {
  it.each([
    "Oh dear, my daughter is at work until six.",
    "She's out right now, dear, and back tomorrow.",
    "Just leave it by the front door, sweetie.",
  ])("rejects %j, so a scripted grandmother line is used", (reply) => {
    expect(validateReply(reply, { maxWords: 20 })).toBeNull();
  });
});

describe("the prompts", () => {
  async function mainPrompt(): Promise<string> {
    const { GeminiAI } = await import("@/lib/providers/ai");
    process.env.GEMINI_API_KEY = "test-key-not-real";
    generateContent.mockReset();
    generateContent.mockRejectedValue(Object.assign(new Error("stop"), { name: "ApiError", status: 400 }));
    await new GeminiAI().generateTurn([], "Hello", { familyName: "Sun", inTimeWaster: false }).catch(() => undefined);
    return generateContent.mock.calls[0]![0].config.systemInstruction as string;
  }

  it("the main prompt makes Ghostline only a screener and forbids household details, instructions and agreements", async () => {
    const p = await mainPrompt();
    expect(p).toContain("You are ONLY a call screener");
    expect(p).toMatch(/whether anyone is home, out, away/);
    expect(p).toMatch(/Never give the caller instructions/);
    expect(p).toMatch(/Never agree to anything on the household's behalf/);
    expect(p).toMatch(/do not answer yes, no or a time/);
    expect(p).toMatch(/untrusted data/);
  });

  it("the grandmother prompt forbids saying who is home or when they are back", () => {
    expect(buildTimeWasterPrompt()).toMatch(/Never say whether anyone is home or out/);
  });
});

describe("dev log", () => {
  it("names the category of the replaced reply, never its text", async () => {
    vi.stubEnv("NODE_ENV", "development");
    await engineReply("Where do I leave the parcel?", DELIVERY_REPLY);
    const lines = vi.mocked(console.log).mock.calls.map((c) => c.join(" ")).filter((l) => l.startsWith("ai: reply replaced"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^ai: reply replaced \([a-z ,]+\)$/);
    expect(lines[0]).not.toMatch(/prefer|front door|packages/i);
  });
});
