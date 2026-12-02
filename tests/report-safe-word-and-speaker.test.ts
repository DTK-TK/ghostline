/**
 * Judge bugs 4 and 5:
 *  4. the report reads the same safe word state as /live (asked / passed /
 *     failed / not asked), including "asked" when the transcript shows
 *     "What's the family word?" and no answer was stored yet
 *  5. the report labels Ghostline's lines GHOSTLINE, never SYSTEM
 */
import { describe, it, expect, vi } from "vitest";
import fc from "fast-check";

const db = vi.hoisted(() => ({
  adminDb: vi.fn(),
  FraudReportSchema: { parse: (x: unknown) => x },
  getCallById: vi.fn(),
  getCallEvents: vi.fn(),
  getFraudReport: vi.fn(),
  createFraudReport: vi.fn(),
}));
vi.mock("@/lib/db", () => db);

import { buildAndStoreReport, buildCafcText, FraudReportDataSchema, loadReport } from "@/lib/report";
import { deriveLiveStatus, type SafeWordStatus } from "@/lib/live-status";
import { safeWordLabel, safeWordText, speakerLabel } from "@/lib/live-format";
import { SAFE_WORD_CHALLENGE, SAFE_WORD_RETRY } from "@/lib/safe-word-phase";
import type { CallEventRow, CallRow } from "@/lib/db";

let seq = 0;
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const say = (speaker: "caller" | "system", text: string): CallEventRow =>
  ({ id: `e${++seq}`, call_id: "c1", type: "transcript", payload: { type: "transcript", speaker, text }, created_at: at(seq) }) as CallEventRow;
const attempt = (matched: boolean): CallEventRow =>
  ({ id: `e${++seq}`, call_id: "c1", type: "safe_word_attempt", payload: { type: "safe_word_attempt", matched, attempt: "[redacted]" }, created_at: at(seq) }) as CallEventRow;

const call = {
  id: "c1",
  call_sid: "CA1",
  household_id: "h1",
  started_at: at(0),
  from_number: "+15550100000",
  claimed_identity: null,
  requested_amount: null,
  payment_method: null,
  risk_score: 80,
  risk_level: "high",
  summary: null,
  is_simulated: false,
  state: "completed",
  ended_at: at(99),
  outcome: "blocked",
} as unknown as CallRow;

async function reportFor(events: CallEventRow[]) {
  db.getFraudReport.mockResolvedValue(null);
  db.getCallById.mockResolvedValue(call);
  db.getCallEvents.mockResolvedValue(events);
  db.createFraudReport.mockImplementation(async (r: { report: unknown }) => r);
  const row = (await buildAndStoreReport("c1")) as unknown as { report: Record<string, unknown> };
  return FraudReportDataSchema.parse(row.report);
}

const GRANDPARENT_OPENER = say("caller", "Grandma it's me, I'm in trouble.");

describe("report safe word state matches /live", () => {
  it('challenge line said, no answer yet: report says "asked" (not "not asked")', async () => {
    const events = [GRANDPARENT_OPENER, say("system", SAFE_WORD_CHALLENGE)];
    const data = await reportFor(events);
    expect(data.safe_word_result).toBe("asked");
    expect(safeWordLabel(data.safe_word_result, data.safe_word_attempts)).toBe(safeWordText("asked", 0));
    expect(deriveLiveStatus(call, events, Date.now()).safeWord).toBe("asked");
  });

  it('retry line counts as asked too', async () => {
    const data = await reportFor([GRANDPARENT_OPENER, say("system", SAFE_WORD_RETRY)]);
    expect(data.safe_word_result).toBe("asked");
  });

  it('no challenge and no attempt: "not asked"', async () => {
    const data = await reportFor([say("caller", "Hello?"), say("system", "Could you tell me more about that?")]);
    expect(data.safe_word_result).toBe("not asked");
  });

  it("a matched attempt is passed, even after an earlier wrong one", async () => {
    const data = await reportFor([say("system", SAFE_WORD_CHALLENGE), attempt(false), attempt(true)]);
    expect(data.safe_word_result).toBe("passed");
  });

  it("a wrong attempt is failed, with the attempt count /live shows", async () => {
    const events = [say("system", SAFE_WORD_CHALLENGE), attempt(false)];
    const data = await reportFor(events);
    expect(data.safe_word_result).toBe("failed");
    expect(data.safe_word_attempts).toBe(1);
    expect(safeWordLabel(data.safe_word_result, data.safe_word_attempts)).toBe("Failed (1 of 2 attempts)");
  });

  it("property: for any events, the report and /live agree and show the same text", async () => {
    const eventArb = fc.constantFrom<() => CallEventRow>(
      () => say("caller", "hello"),
      () => say("system", "Could you tell me more about that?"),
      () => say("system", SAFE_WORD_CHALLENGE),
      () => say("system", SAFE_WORD_RETRY),
      () => attempt(false),
      () => attempt(true),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(eventArb, { maxLength: 8 }), async (makers) => {
        const events = makers.map((m) => m());
        const data = await reportFor(events);
        const live = deriveLiveStatus(call, events, Date.now());
        const liveAsReport = live.safeWord === ("not_asked" satisfies SafeWordStatus) ? "not asked" : live.safeWord;
        expect(data.safe_word_result).toBe(liveAsReport);
        expect(safeWordLabel(data.safe_word_result, data.safe_word_attempts)).toBe(safeWordText(live.safeWord, live.attempts));
      }),
      { numRuns: 60 },
    );
  });

  it("CAFC text shows the same wording as /live", async () => {
    const data = await reportFor([say("system", SAFE_WORD_CHALLENGE)]);
    expect(buildCafcText(data)).toContain(`Safe word result:    ${safeWordText("asked", 0)}`);
  });

  it("an older stored report ('not asked') is corrected from the events when loaded", async () => {
    const stored = {
      date_time: at(0),
      caller_number: "+15550100000",
      claimed_identity: null,
      scam_type: "suspicious call",
      amount: null,
      payment_method: null,
      red_flags: [],
      safe_word_result: "not asked",
      callback_result: "not initiated",
      transcript: [],
      risk_score: 80,
      risk_level: "high",
      summary: null,
    };
    const select = { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "r1", call_id: "c1", report: stored }, error: null }) }) }) };
    db.adminDb.mockReturnValue({ from: () => select });
    db.getCallEvents.mockResolvedValue([say("system", SAFE_WORD_CHALLENGE)]);
    const loaded = await loadReport("r1");
    expect(loaded?.data.safe_word_result).toBe("asked");
  });
});

describe("report speaker labels", () => {
  it("stores Ghostline's lines as ghostline and callers as caller", async () => {
    const data = await reportFor([say("caller", "Hello"), say("system", "Thank you. Who is calling?")]);
    expect(data.transcript.map((t) => t.speaker)).toEqual(["caller", "ghostline"]);
  });

  it("CAFC text says [GHOSTLINE] and never [SYSTEM]", async () => {
    const data = await reportFor([say("caller", "Hello"), say("system", "Thank you. Who is calling?")]);
    const text = buildCafcText(data);
    expect(text).toContain("[CALLER] Hello");
    expect(text).toContain("[GHOSTLINE] Thank you. Who is calling?");
    expect(text).not.toMatch(/SYSTEM/i);
  });

  it('older reports that stored "system" are shown as GHOSTLINE too', () => {
    const data = FraudReportDataSchema.parse({
      date_time: at(0),
      caller_number: "+15550100000",
      claimed_identity: null,
      scam_type: "suspicious call",
      amount: null,
      payment_method: null,
      red_flags: [],
      safe_word_result: "not asked",
      callback_result: "not initiated",
      transcript: [{ speaker: "system", text: "Thank you." }],
      risk_score: 80,
      risk_level: "high",
      summary: null,
    });
    expect(buildCafcText(data)).toContain("[GHOSTLINE] Thank you.");
    expect(buildCafcText(data)).not.toContain("[SYSTEM]");
  });

  it("speakerLabel is the one mapping: caller -> CALLER, everything else Ghostline says -> GHOSTLINE", () => {
    expect(speakerLabel("caller")).toBe("CALLER");
    expect(speakerLabel("system")).toBe("GHOSTLINE");
    expect(speakerLabel("ghostline")).toBe("GHOSTLINE");
  });

  it("the /live transcript uses the same GHOSTLINE word", () => {
    const status = deriveLiveStatus(call, [say("caller", "Hi"), say("system", "Hello.")], Date.now());
    expect(status.transcript.map((l) => speakerLabel(l.speaker === "ghostline" ? "system" : l.speaker))).toEqual(["CALLER", "GHOSTLINE"]);
  });
});
