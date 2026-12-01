/**
 * Audit fix #11b: a claimed name is taken only from "it's Emma", "this is
 * Emma", "I'm Emma" and "my name is Emma", never from "I'm in trouble".
 */
import { describe, expect, it } from "vitest";
import { cleanClaimedName, extractClaimedName } from "@/lib/claimed-identity";
import { MockAI } from "@/lib/providers/ai";
import { deriveCallerLabel, deriveLiveStatus } from "@/lib/live-status";
import { SAFE_WORD_CHALLENGE } from "@/lib/safe-word-phase";
import type { CallEventRow, CallRow } from "@/lib/db";

describe("extractClaimedName", () => {
  it.each([
    ["Hi Grandma, it's Emma.", "Emma"],
    ["this is Emma", "Emma"],
    ["I'm Emma", "Emma"],
    ["I am Emma", "Emma"],
    ["my name is Emma", "Emma"],
    ["My name is emma sun and I am coming to visit", "Emma Sun"],
    ["it's emma, I'm coming on Saturday", "Emma"],
    ["Hi Nana, it\u2019s Jordan", "Jordan"],
  ])("%j gives %j", (speech, name) => {
    expect(extractClaimedName(speech)).toBe(name);
  });

  it("does not turn \"it's me, I'm in trouble\" into \"in trouble\"", () => {
    expect(extractClaimedName("it's me, I'm in trouble")).toBeNull();
    expect(extractClaimedName("Grandma it's me, I'm in trouble. I was in an accident and I'm in jail.")).toBeNull();
  });

  it.each(["trouble", "sorry", "calling", "here", "okay", "fine", "scared", "in", "at", "me"])(
    "rejects %s after every lead-in",
    (word) => {
      for (const lead of ["it's", "this is", "I'm", "I am", "my name is", "it is"]) {
        expect(extractClaimedName(`${lead} ${word}`)).toBeNull();
        expect(extractClaimedName(`${lead} ${word.toUpperCase()}`)).toBeNull();
      }
    },
  );

  it("skips a bad match and takes the next clean one", () => {
    expect(extractClaimedName("it's me, I'm scared. It's Emma.")).toBe("Emma");
  });

  it("keeps only the name words when a stop word follows", () => {
    expect(extractClaimedName("I'm Emma and I need help")).toBe("Emma");
    expect(extractClaimedName("this is Emma calling")).toBe("Emma");
  });

  it("needs a lead-in: a bare word is not a name", () => {
    expect(extractClaimedName("Emma")).toBeNull();
    expect(extractClaimedName("tell Emma I called")).toBeNull();
    expect(extractClaimedName("")).toBeNull();
    expect(extractClaimedName(null)).toBeNull();
    expect(extractClaimedName(undefined)).toBeNull();
  });
});

describe("cleanClaimedName (AI values)", () => {
  it("rejects values that are not names and keeps names and organisations", () => {
    expect(cleanClaimedName("in trouble")).toBeNull();
    expect(cleanClaimedName("me")).toBeNull();
    expect(cleanClaimedName("  ")).toBeNull();
    expect(cleanClaimedName(null)).toBeNull();
    expect(cleanClaimedName("Emma")).toBe("Emma");
    expect(cleanClaimedName("CRA")).toBe("CRA");
    expect(cleanClaimedName(" Maple  Clinic ")).toBe("Maple Clinic");
  });
});

describe("MockAI claimed_identity", () => {
  const ask = (speech: string) =>
    new MockAI().generateTurn([], speech, { familyName: "Sun", inTimeWaster: false });

  it("is null for the grandparent scam opener", async () => {
    const out = await ask("Grandma it's me, I'm in trouble. I was in an accident and I'm in jail.");
    expect(out.claimed_identity).toBeNull();
    expect(out.claims_family).toBe(true);
  });

  it("is the name for the real grandchild", async () => {
    expect((await ask("Hi Grandma, it's Emma. I'm coming to visit on Saturday.")).claimed_identity).toBe("Emma");
  });

  it("still reports an organisation for a business caller", async () => {
    const out = await ask("This is the Canada Revenue Agency. There is an arrest warrant in your name.");
    expect(out.claimed_identity).toMatch(/Canada/);
  });
});

const call: CallRow = {
  id: "00000000-0000-4000-8000-000000000001",
  household_id: "00000000-0000-4000-8000-000000000002",
  call_sid: "CA1",
  from_number: "+15550100000",
  claimed_identity: null,
  state: "screening",
  risk_score: 20,
  risk_level: "low",
  outcome: null,
  started_at: "2026-01-01T00:00:00.000Z",
  ended_at: null,
  summary: null,
  is_simulated: false,
  requested_amount: null,
  payment_method: null,
};
let n = 0;
function line(speaker: "caller" | "system", text: string): CallEventRow {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    call_id: call.id,
    type: "transcript",
    payload: { type: "transcript", speaker, text },
    created_at: new Date(Date.parse("2026-01-01T00:00:00.000Z") + n * 1000).toISOString(),
  };
}

describe("caller label on the dashboard", () => {
  it('shows "Claims to be family" when there is a family claim and no clean name', () => {
    const events = [line("caller", "Grandma it's me, I'm in trouble.")];
    expect(deriveCallerLabel(call, events)).toBe("Claims to be family");
    expect(deriveLiveStatus(call, events, 0).callerLabel).toBe("Claims to be family");
  });

  it("also does so once the challenge was asked", () => {
    expect(deriveCallerLabel(call, [line("system", SAFE_WORD_CHALLENGE)])).toBe("Claims to be family");
  });

  it('ignores a stored value that is not a name ("in trouble")', () => {
    const bad = { ...call, claimed_identity: "in trouble" };
    expect(deriveCallerLabel(bad, [line("caller", "Grandma it's me")])).toBe("Claims to be family");
    expect(deriveCallerLabel(bad, [line("caller", "I have a question")])).toBe("Unknown caller");
  });

  it("shows the name when there is one, and Unknown caller otherwise", () => {
    expect(deriveCallerLabel({ ...call, claimed_identity: "Emma" }, [line("caller", "Hi Grandma")])).toBe("Emma");
    expect(deriveCallerLabel(call, [line("caller", "Hello, this is about your car warranty")])).toBe("Unknown caller");
    expect(deriveCallerLabel(call, [])).toBe("Unknown caller");
  });
});
