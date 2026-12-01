/**
 * Audit fix #10: the Live page detects "safe word asked" with isChallengeLine,
 * using the real lines the engine speaks.
 */
import { describe, expect, it } from "vitest";
import { deriveLiveStatus } from "@/lib/live-status";
import { SAFE_WORD_CHALLENGE, SAFE_WORD_RETRY, isChallengeLine } from "@/lib/safe-word-phase";
import type { CallEventRow, CallRow } from "@/lib/db";

const T0 = Date.parse("2026-01-01T00:00:00.000Z");
const call: CallRow = {
  id: "00000000-0000-4000-8000-000000000001",
  household_id: "00000000-0000-4000-8000-000000000002",
  call_sid: "CA1",
  from_number: "+15550100000",
  claimed_identity: null,
  state: "screening",
  risk_score: 10,
  risk_level: "low",
  outcome: null,
  started_at: new Date(T0).toISOString(),
  ended_at: null,
  summary: null,
  is_simulated: false,
  requested_amount: null,
  payment_method: null,
};
let n = 0;
function system(text: string, speaker: "system" | "caller" = "system"): CallEventRow {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    call_id: call.id,
    type: "transcript",
    payload: { type: "transcript", speaker, text },
    created_at: new Date(T0 + n * 1000).toISOString(),
  };
}

describe("live status: safe word asked", () => {
  it("the real challenge and retry lines are what isChallengeLine accepts", () => {
    expect(isChallengeLine(SAFE_WORD_CHALLENGE)).toBe(true);
    expect(isChallengeLine(SAFE_WORD_RETRY)).toBe(true);
  });

  it("is 'asked' after the real challenge line", () => {
    expect(SAFE_WORD_CHALLENGE).toBe("What's the family word?");
    expect(deriveLiveStatus(call, [system(SAFE_WORD_CHALLENGE)], T0).safeWord).toBe("asked");
  });

  it("is 'asked' after the retry line", () => {
    expect(deriveLiveStatus(call, [system(SAFE_WORD_RETRY)], T0).safeWord).toBe("asked");
  });

  it("is not asked for other system lines, even ones that mention a word", () => {
    const events = [system("Thank you. Could you tell me more about why you're calling?"), system("I know a safe word.")];
    expect(deriveLiveStatus(call, events, T0).safeWord).toBe("not_asked");
  });

  it("is not asked when the CALLER says the challenge text", () => {
    expect(deriveLiveStatus(call, [system(SAFE_WORD_CHALLENGE, "caller")], T0).safeWord).toBe("not_asked");
  });
});
