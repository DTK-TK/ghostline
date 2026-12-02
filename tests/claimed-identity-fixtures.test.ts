/**
 * Judge bug 3: claimed identity came out as "Still Waiting" from "I am still
 * waiting...". Identity now comes only from explicit identity claims:
 *   "it's me, grandma"      -> "grandchild"
 *   "this is your grandson" -> "grandson"
 *   "from the CRA"          -> "CRA agent"
 * and is null ("Unknown") otherwise. Cases live in tests/fixtures/claimed-identity.json.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fixtures from "./fixtures/claimed-identity.json";
import {
  aiIdentityFromSpeech,
  cleanClaimedName,
  extractClaimedIdentity,
  isValidIdentity,
  safeClaimedIdentity,
} from "@/lib/claimed-identity";
import { deriveCallerLabel } from "@/lib/live-status";
import { toCallListRow } from "@/lib/calls-list";
import type { CallRow } from "@/lib/db";

interface Case {
  speech: string;
  expected: string | null;
  note?: string;
}

describe("extractClaimedIdentity fixtures", () => {
  it.each((fixtures as Case[]).map((c) => [c.speech, c.expected] as const))("%j -> %j", (speech, expected) => {
    expect(extractClaimedIdentity(speech)).toBe(expected);
  });

  it("the three reported lines give Unknown (null)", () => {
    for (const speech of ["I am still waiting...", "I am in trouble", "I'm calling about"]) {
      expect(extractClaimedIdentity(speech)).toBeNull();
    }
  });
});

describe("stored and AI values", () => {
  it('"Still Waiting" is not a valid identity', () => {
    expect(isValidIdentity("Still Waiting")).toBe(false);
    expect(cleanClaimedName("Still Waiting")).toBeNull();
    expect(safeClaimedIdentity("Still Waiting")).toBeNull();
  });

  it("our labels, names and organisations are valid", () => {
    for (const ok of ["grandson", "grandchild", "family member", "CRA agent", "Emma", "Maple Clinic"]) {
      expect(isValidIdentity(ok)).toBe(true);
    }
  });

  it("an AI value is accepted only when the caller said it", () => {
    const said = ["Hello, Jordan Lee here about the appointment."];
    expect(aiIdentityFromSpeech("Jordan Lee", said)).toBe("Jordan Lee");
    expect(aiIdentityFromSpeech("Jordan Lee", ["Hello, who is this?"])).toBeNull();
    expect(aiIdentityFromSpeech("Still Waiting", ["I am still waiting for you."])).toBeNull();
    expect(aiIdentityFromSpeech("in trouble", ["I'm in trouble"])).toBeNull();
    expect(aiIdentityFromSpeech(null, said)).toBeNull();
  });
});

describe("where it is shown", () => {
  const call = (claimed: string | null) =>
    ({
      id: "c1",
      started_at: "2026-01-01T00:00:00.000Z",
      from_number: "+15550100000",
      claimed_identity: claimed,
      risk_level: "low",
      risk_score: 0,
      outcome: null,
      is_simulated: false,
      ended_at: null,
    }) as unknown as CallRow;

  it("the Calls list shows null (rendered as Unknown) for a stored bad value", () => {
    expect(toCallListRow(call("Still Waiting"), null).claimedIdentity).toBeNull();
    expect(toCallListRow(call(null), null).claimedIdentity).toBeNull();
    expect(toCallListRow(call("grandson"), null).claimedIdentity).toBe("grandson");
    expect(toCallListRow(call("CRA agent"), null).claimedIdentity).toBe("CRA agent");
  });

  it("/live says Unknown caller for a stored bad value", () => {
    expect(deriveCallerLabel(call("Still Waiting"), [])).toBe("Unknown caller");
    expect(deriveCallerLabel(call("CRA agent"), [])).toBe("CRA agent");
  });
});

// ---------------------------------------------------------------------------
// Through the real engine: a bad AI value is never stored.
// ---------------------------------------------------------------------------
const mem = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  gemini: vi.fn(),
  seq: 0,
}));
vi.mock("@/lib/db", async (orig) => {
  const real = await orig<typeof import("@/lib/db")>();
  return {
    ...real,
    getHousehold: async () => ({ id: "hh", family_name: "Sun", senior_phone: "+15550000000", safe_word_hash: "x", time_waster_enabled: false }),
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
    getCallbackTargets: async () => [],
  };
});
vi.mock("@/lib/providers", () => ({ getTelephony: () => ({ startCallbackCall: vi.fn() }) }));
vi.mock("@/lib/alert-call", () => ({ alertCall: vi.fn(async () => undefined) }));
vi.mock("@/lib/scoring/ai", async (orig) => {
  const real = await orig<typeof import("@/lib/scoring/ai")>();
  return { ...real, callGemini: (...a: unknown[]) => mem.gemini(...a) };
});

import { processTurn } from "@/lib/turn";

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

describe("engine stores only explicit claims", () => {
  beforeEach(() => {
    mem.events = [];
    mem.gemini.mockReset();
    mem.gemini.mockResolvedValue(AI);
    mem.call = {
      id: "call-1",
      call_sid: "CA_id",
      household_id: "hh",
      state: "screening",
      risk_score: 0,
      risk_level: "low",
      claimed_identity: null,
      summary: null,
      is_simulated: true,
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());
  const say = (speech: string) => processTurn({ callSid: "CA_id", speech, source: "simulator" });

  it.each(["I am still waiting for you to do what I asked.", "I am in trouble", "I'm calling about"])(
    '%j with an AI that guesses "Still Waiting" stores nothing',
    async (speech) => {
      mem.gemini.mockResolvedValue({ ...AI, claimed_identity: "Still Waiting" });
      await say(speech);
      expect(mem.call!.claimed_identity ?? null).toBeNull();
    },
  );

  it("stores the relationship, organisation or name the caller claimed", async () => {
    await say("this is your grandson");
    expect(mem.call!.claimed_identity).toBe("grandson");
    mem.call!.claimed_identity = null;
    mem.call!.state = "screening";
    mem.events = [];
    await say("I'm calling from the CRA about your file.");
    expect(mem.call!.claimed_identity).toBe("CRA agent");
  });

  it("keeps the first claim; a later line does not replace it", async () => {
    await say("this is your grandson");
    await say("I am still waiting for you.");
    expect(mem.call!.claimed_identity).toBe("grandson");
  });
});
