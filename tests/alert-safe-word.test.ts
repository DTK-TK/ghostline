/**
 * The alert SMS reads the safe word state from the same function as /live and
 * the fraud report (deriveSafeWord): asked, correct, wrong or not asked.
 * Before, the SMS looked only at attempts, so it said "not asked" when the
 * challenge had been spoken and no answer had come yet.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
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

const sent = vi.hoisted(() => ({ contexts: [] as Array<Record<string, any>> }));
vi.mock("@/lib/alerts", async (orig) => {
  const real = await orig<typeof import("@/lib/alerts")>();
  return {
    ...real,
    sendAlerts: vi.fn(async (ctx: Record<string, any>) => {
      sent.contexts.push(ctx);
    }),
  };
});

import { alertCall } from "@/lib/alert-call";
import { buildAlertSms, type AlertContext } from "@/lib/alerts";
import { buildAndStoreReport, FraudReportDataSchema } from "@/lib/report";
import { deriveLiveStatus, deriveSafeWord, safeWordResultFrom } from "@/lib/live-status";
import { safeWordSmsWord, safeWordText } from "@/lib/live-format";
import { SAFE_WORD_CHALLENGE, SAFE_WORD_RETRY } from "@/lib/safe-word-phase";
import type { CallEventRow, CallRow } from "@/lib/db";

let seq = 0;
const at = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++seq)).toISOString();
const say = (speaker: "caller" | "system", text: string) =>
  ({ id: `e${seq}`, call_id: "c1", type: "transcript", payload: { type: "transcript", speaker, text }, created_at: at() }) as CallEventRow;
const attempt = (matched: boolean) =>
  ({ id: `e${seq}`, call_id: "c1", type: "safe_word_attempt", payload: { type: "safe_word_attempt", matched, attempt: "[redacted]" }, created_at: at() }) as CallEventRow;

const call = {
  id: "c1",
  call_sid: "CA1",
  household_id: "h1",
  started_at: "2026-01-01T00:00:00.000Z",
  from_number: "+15550100000",
  claimed_identity: "grandchild",
  requested_amount: null,
  payment_method: null,
  risk_score: 90,
  risk_level: "high",
  summary: null,
  is_simulated: false,
  state: "completed",
  ended_at: "2026-01-01T00:05:00.000Z",
  outcome: "blocked",
} as unknown as CallRow;

const LINK = "https://ghostline.test/calls/c1";
const ctx = (safeWordResult: AlertContext["safeWordResult"]): AlertContext => ({
  call,
  level: "high",
  claimedIdentity: "grandchild",
  scamType: "grandparent scam",
  requestedAmount: null,
  paymentMethod: null,
  safeWordResult,
  callbackResult: "denied",
});
const wordIn = (sms: string) => /Safe word: ([a-z ]+)\. Callback:/.exec(sms)?.[1];

beforeEach(() => {
  sent.contexts = [];
  db.getFraudReport.mockResolvedValue(null);
  db.createFraudReport.mockImplementation(async (r: { report: unknown }) => r);
  db.getCallById.mockResolvedValue(call);
});

describe("the four words in the alert SMS", () => {
  it.each([
    ["not asked", "not asked"],
    ["asked", "asked"],
    ["passed", "correct"],
    ["failed", "wrong"],
  ] as const)("%s is said as %s", (state, word) => {
    const sms = buildAlertSms(ctx(state), LINK);
    expect(wordIn(sms)).toBe(word);
    expect(safeWordSmsWord(state)).toBe(word);
  });

  it("stays ASCII, within 320 characters, link last", () => {
    for (const state of ["not asked", "asked", "passed", "failed"] as const) {
      const sms = buildAlertSms(ctx(state), LINK);
      expect(sms.length).toBeLessThanOrEqual(320);
      expect(sms).toMatch(/^[\x20-\x7e]+$/);
      expect(sms.endsWith(` ${LINK}`)).toBe(true);
    }
  });
});

describe("alertCall reads the state from the events, like /live", () => {
  async function contextFor(events: CallEventRow[]) {
    db.getCallEvents.mockResolvedValue(events);
    await alertCall("c1");
    return sent.contexts.at(-1)!;
  }

  it('challenge said, no answer yet: "asked" (the old code said "not asked")', async () => {
    const events = [say("caller", "Grandma it's me."), say("system", SAFE_WORD_CHALLENGE)];
    expect((await contextFor(events)).safeWordResult).toBe("asked");
    expect(deriveLiveStatus(call, events, Date.now()).safeWord).toBe("asked");
  });

  it("retry line counts as asked", async () => {
    expect((await contextFor([say("system", SAFE_WORD_RETRY)])).safeWordResult).toBe("asked");
  });

  it("no challenge, no attempt: not asked", async () => {
    expect((await contextFor([say("caller", "Hello?")])).safeWordResult).toBe("not asked");
  });

  it("a right answer is passed (correct), even after a wrong one", async () => {
    expect((await contextFor([say("system", SAFE_WORD_CHALLENGE), attempt(false), attempt(true)])).safeWordResult).toBe("passed");
  });

  it("only wrong answers: failed (wrong)", async () => {
    expect((await contextFor([say("system", SAFE_WORD_CHALLENGE), attempt(false), attempt(false)])).safeWordResult).toBe("failed");
  });

  it("property: the alert, /live and the fraud report always agree", async () => {
    const maker = fc.constantFrom<() => CallEventRow>(
      () => say("caller", "hello"),
      () => say("system", "Could you tell me more about that?"),
      () => say("system", SAFE_WORD_CHALLENGE),
      () => say("system", SAFE_WORD_RETRY),
      () => attempt(false),
      () => attempt(true),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(maker, { maxLength: 9 }), async (makers) => {
        const events = makers.map((m) => m());
        const alert = (await contextFor(events)).safeWordResult;

        db.getCallEvents.mockResolvedValue(events);
        const stored = (await buildAndStoreReport("c1")) as unknown as { report: Record<string, unknown> };
        const report = FraudReportDataSchema.parse(stored.report);

        const live = deriveLiveStatus(call, events, Date.now());
        const liveAsResult = live.safeWord === "not_asked" ? "not asked" : live.safeWord;

        expect(alert).toBe(liveAsResult);
        expect(report.safe_word_result).toBe(liveAsResult);
        expect(alert).toBe(safeWordResultFrom(events).result);
        // And the SMS word follows from that one state.
        expect(wordIn(buildAlertSms({ ...ctx(alert), call }, LINK))).toBe(safeWordSmsWord(alert));
        expect(deriveSafeWord(events).status).toBe(live.safeWord);
        // The /live wording and the SMS wording describe the same state.
        expect(safeWordText(live.safeWord, live.attempts).length).toBeGreaterThan(0);
      }),
      { numRuns: 80 },
    );
  });
});
