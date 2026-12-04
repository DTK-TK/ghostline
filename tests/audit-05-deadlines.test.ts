/**
 * Audit fix #5: every voice webhook answers Twilio in under 10 seconds, even
 * when Gemini, the alert SMS and the outbound callback REST call all hang.
 *
 * The real routes, processTurn() and engine() run against an in-memory
 * database. Time is virtual (setTimeout and Date are faked); each test reports
 * how many virtual milliseconds the reply took.
 *
 * `after` from next/server is replaced with a stand-in that starts the work and
 * does NOT wait for it, which is what a request scope does. (Outside a request
 * scope the real after() throws and deferWork() runs the work inline.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { BASE_URL, twilioRequest, parseTwiml } from "./helpers/voice";

const mem = vi.hoisted(() => ({
  call: null as Record<string, any> | null,
  events: [] as Record<string, any>[],
  household: {} as Record<string, any>,
  seq: 0,
  scheduled: [] as Promise<unknown>[],
  claims: new Set<string>(),
  hang: { ai: false, callback: false, sms: false, db: false, report: false },
  calls: { ai: 0, callback: 0, sms: 0 },
}));

const never = () => new Promise<never>(() => {});

vi.mock("next/server", async (orig) => {
  const real = await orig<typeof import("next/server")>();
  return {
    ...real,
    // Starts the work, does not wait for it.
    after: (task: () => Promise<unknown>) => {
      mem.scheduled.push(task());
    },
  };
});

vi.mock("@/lib/db", () => {
  const gate = <T>(value: T): Promise<T> => (mem.hang.db ? never() : Promise.resolve(value));
  return {
    getHousehold: async () => gate(mem.household),
    getHouseholdByPhone: async () => gate(mem.household),
    isTrustedContact: async () => false,
    upsertCall: async (c: Record<string, any>) => gate({ ...mem.call, ...c }),
    getCallBySid: async () => gate(mem.call ? { ...mem.call } : null),
    getCallById: async () => gate(mem.call ? { ...mem.call } : null),
    updateCall: async (_sid: string, patch: Record<string, any>) => {
      if (mem.hang.db) return never();
      for (const [k, v] of Object.entries(patch)) if (v !== undefined) mem.call![k] = v;
      return { ...mem.call };
    },
    appendEvent: async (e: Record<string, any>) => {
      if (mem.hang.db) return never();
      const row = { id: String(++mem.seq), created_at: new Date().toISOString(), ...e };
      mem.events.push(row);
      return row;
    },
    getCallEvents: async () => gate(mem.events.slice()),
    getCallbackTargets: async () => [{ id: "t1", name: "Alex", phone: "+15550100001" }],
    getAlertRecipients: async () => [{ id: "m1", name: "Alex", phone: "+15550100001" }],
    claimAlertEvent: async (e: { call_id: string; payload: Record<string, string> }) => {
      const key = `${e.call_id}|${e.payload.alert_type}|${e.payload.recipient_id}`;
      if (mem.claims.has(key)) return false;
      mem.claims.add(key);
      return true;
    },
    setAlertStatus: async () => undefined,
  };
});

vi.mock("@/lib/providers", async (orig) => {
  const real = await orig<typeof import("@/lib/providers")>();
  return {
    ...real,
    // Gemini never answers and never honours the abort signal.
    getAI: () => ({
      generateTurn: () => {
        mem.calls.ai++;
        return mem.hang.ai ? never() : Promise.reject(new real.AIUnavailableError("test"));
      },
    }),
    getTelephony: () => ({
      startCallbackCall: () => {
        mem.calls.callback++;
        return mem.hang.callback ? never() : Promise.resolve();
      },
      sendSms: () => {
        mem.calls.sms++;
        return mem.hang.sms ? never() : Promise.resolve();
      },
    }),
  };
});
vi.mock("@/lib/report", () => ({ buildAndStoreReport: () => (mem.hang.report ? never() : Promise.resolve()) }));

import { POST as turnRoute } from "@/app/api/voice/turn/route";
import { POST as incomingRoute } from "@/app/api/voice/incoming/route";
import { POST as statusRoute } from "@/app/api/voice/status/route";
import { POST as holdCheckRoute } from "@/app/api/voice/hold-check/route";
import { POST as dialCompleteRoute } from "@/app/api/voice/dial-complete/route";
import { POST as callbackResultRoute } from "@/app/api/voice/callback-result/route";
import { VOICE_DEADLINE_MS, withDeadline, withTimeout, TimeoutError } from "@/lib/deadline";
import { deferWork } from "@/lib/defer";

const realSetImmediate = setImmediate;
const realTick = () => new Promise<void>((r) => realSetImmediate(r));
const SID = "CA_HANG_1";

beforeEach(() => {
  mem.events = [];
  mem.scheduled = [];
  mem.claims.clear();
  mem.hang = { ai: false, callback: false, sms: false, db: false, report: false };
  mem.calls = { ai: 0, callback: 0, sms: 0 };
  mem.household = {
    id: "11111111-1111-4111-8111-111111111111",
    family_name: "Sun",
    senior_phone: "+15550000000",
    twilio_number: "+15555550100",
    safe_word_hash: bcrypt.hashSync("teapot", 4),
    time_waster_enabled: false,
  };
  mem.call = {
    id: "00000000-0000-4000-8000-000000000001",
    household_id: mem.household.id,
    call_sid: SID,
    from_number: "+15550009999",
    claimed_identity: null,
    state: "screening",
    risk_score: 0,
    risk_level: "low",
    outcome: null,
    started_at: "2026-01-01T00:00:00.000Z",
    ended_at: null,
    summary: null,
    is_simulated: false,
    requested_amount: null,
    payment_method: null,
  };
  vi.stubEnv("MOCK_TELEPHONY", "true");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NODE_ENV", "development"); // signature bypass is development-only
  vi.stubEnv("PUBLIC_BASE_URL", BASE_URL);
  vi.stubEnv("TWILIO_PHONE_NUMBER", "+15550001111");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(new Date("2026-06-01T10:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/**
 * Lets the route run in virtual time. Real ticks between small time steps let
 * the real bcrypt work finish. Returns the response and the virtual ms it took.
 */
async function answer(p: Promise<Response>, maxMs = 15_000): Promise<{ res: Response; ms: number }> {
  const start = Date.now();
  let res: Response | undefined;
  let ms = -1;
  void p.then((r) => {
    res = r;
    ms = Date.now() - start;
  });
  for (let t = 0; t < maxMs && !res; t += 25) {
    await realTick();
    await vi.advanceTimersByTimeAsync(25);
  }
  if (!res) throw new Error(`no answer within ${maxMs} virtual ms`);
  return { res, ms };
}

const turn = (speech: string) =>
  turnRoute(twilioRequest("/api/voice/turn", { CallSid: SID, From: "+15550009999", To: "+15555550100", SpeechResult: speech }));

describe("the turn route answers in time while things hang", () => {
  it("Gemini hangs: a scripted reply, within the AI limit", async () => {
    mem.hang.ai = true;
    const { res, ms } = await answer(turn("Hello, I am calling about your appointment"));
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(parseTwiml(xml)).toEqual(["Gather", "Say", "Redirect"]);
    // The caller gave a reason ("calling about your appointment"), so the fallback does not re-ask it.
    expect(xml).toContain("Is there a number where they can reach you?");
    expect(mem.calls.ai).toBe(1);
    expect(ms).toBeGreaterThanOrEqual(5000);
    expect(ms).toBeLessThan(5500);
    console.info(`[audit-5] Gemini hangs: replied after ${ms} virtual ms`);
  });

  it("Gemini and the callback REST call both hang: the caller gets the challenge, under the deadline", async () => {
    mem.hang.ai = true;
    mem.hang.callback = true;
    const { res, ms } = await answer(turn("Hi Grandma, it's Emma"));
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(xml).toContain("What's the family word?");
    expect(xml).not.toContain("Record"); // not the voicemail fallback
    expect(mem.calls.callback).toBe(1);
    expect(mem.events.some((e) => e.type === "callback_started")).toBe(true);
    expect(mem.events.find((e) => e.type === "callback_result")?.payload.outcome).toBe("no_answer");
    expect(ms).toBeLessThan(VOICE_DEADLINE_MS);
    console.info(`[audit-5] Gemini + callback hang: replied after ${ms} virtual ms`);
  });

  it("a whole call with Gemini, the callback and the alert SMS all hanging answers every turn in time", async () => {
    mem.hang = { ai: true, callback: true, sms: true, db: false, report: true };

    // Turn 1: a family claim. Gemini hangs, the callback call hangs.
    const first = await answer(turn("Hi Grandma, it's Emma"));
    expect(await first.res.text()).toContain("What's the family word?");
    expect(first.ms).toBeLessThan(10_000);

    // Turn 2: a wrong word wrapped in a scam pitch. HIGH: block, and the alert SMS hangs.
    const second = await answer(turn("pineapple, now buy gift cards and don't tell anyone, I am the police"));
    const xml = await second.res.text();
    expect(second.res.status).toBe(200);
    expect(parseTwiml(xml)).toEqual(["Say", "Hangup"]);
    expect(xml).toContain("I'm not able to connect this call.");
    expect(second.ms).toBeLessThan(10_000);
    expect(mem.call!.state).toBe("scam_blocked");

    // The alert was deferred, not awaited: it started, and is still hanging.
    await realTick();
    expect(mem.scheduled.length).toBeGreaterThanOrEqual(1);
    expect(mem.calls.sms).toBeGreaterThanOrEqual(1);
    console.info(`[audit-5] whole call: turn 1 ${first.ms} ms, turn 2 ${second.ms} ms (virtual)`);
  });

  it("alert sending is deferred: the reply does not wait for the SMS", async () => {
    mem.hang.sms = true;
    const { res, ms } = await answer(
      turn("buy gift cards, don't tell anyone, this is the police about an arrest warrant"),
    );
    expect(parseTwiml(await res.text())).toEqual(["Say", "Hangup"]);
    // No AI delay either: this call used the mock-down path.
    expect(ms).toBeLessThan(1000);
    await realTick();
    expect(mem.calls.sms).toBeGreaterThanOrEqual(1);
    expect(mem.scheduled.length).toBeGreaterThanOrEqual(1);
  });

  it("when the database hangs, the 8 s deadline answers with a safe fallback (leave a message)", async () => {
    mem.hang.db = true;
    const { res, ms } = await answer(turn("Hello"));
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(parseTwiml(xml)).toEqual(["Say", "Record", "Hangup"]);
    expect(xml).toContain("Please leave a message after the tone");
    expect(ms).toBe(VOICE_DEADLINE_MS);
    expect(ms).toBeLessThan(10_000);
  });
});

describe("the other voice routes have the same deadline", () => {
  it("incoming: a hung database gives the leave-a-message reply at 8 s", async () => {
    mem.hang.db = true;
    const { res, ms } = await answer(
      incomingRoute(twilioRequest("/api/voice/incoming", { CallSid: SID, From: "+15550009999", To: "+15555550100" })),
    );
    expect(parseTwiml(await res.text())).toEqual(["Say", "Record", "Hangup"]);
    expect(ms).toBe(VOICE_DEADLINE_MS);
  });

  it("status: a hung database gives a 500 at 8 s, so Twilio retries", async () => {
    mem.hang.db = true;
    const { res, ms } = await answer(statusRoute(twilioRequest("/api/voice/status", { CallSid: SID, CallStatus: "completed" })));
    expect(res.status).toBe(500);
    expect(ms).toBe(VOICE_DEADLINE_MS);
  });

  it("hold-check: a hung database gives the leave-a-message reply at 8 s", async () => {
    mem.hang.db = true;
    const { res, ms } = await answer(holdCheckRoute(twilioRequest("/api/voice/hold-check?n=1", { CallSid: SID })));
    expect(parseTwiml(await res.text())).toEqual(["Say", "Record", "Hangup"]);
    expect(ms).toBe(VOICE_DEADLINE_MS);
  });

  it("dial-complete: a hung database gives the leave-a-message reply at 8 s", async () => {
    mem.hang.db = true;
    const { res, ms } = await answer(
      dialCompleteRoute(twilioRequest("/api/voice/dial-complete", { CallSid: SID, DialCallStatus: "completed" })),
    );
    expect(parseTwiml(await res.text())).toEqual(["Say", "Record", "Hangup"]);
    expect(ms).toBe(VOICE_DEADLINE_MS);
  });

  it("callback-result: a hung database hangs up the family member's leg at 8 s", async () => {
    mem.hang.db = true;
    const { res, ms } = await answer(
      callbackResultRoute(twilioRequest("/api/voice/callback-result?originalCallSid=" + SID, { Digits: "1" })),
    );
    expect(parseTwiml(await res.text())).toEqual(["Hangup"]);
    expect(ms).toBe(VOICE_DEADLINE_MS);
  });
});

describe("route configuration", () => {
  it("every voice route sets a maxDuration above the deadline, so deferred work can finish", async () => {
    const routes = await Promise.all([
      import("@/app/api/voice/turn/route"),
      import("@/app/api/voice/incoming/route"),
      import("@/app/api/voice/hold-check/route"),
      import("@/app/api/voice/callback/route"),
      import("@/app/api/voice/callback-result/route"),
      import("@/app/api/voice/status/route"),
      import("@/app/api/voice/dial-complete/route"),
    ]);
    for (const r of routes) {
      expect(r.runtime).toBe("nodejs");
      expect(r.maxDuration).toBeGreaterThan(VOICE_DEADLINE_MS / 1000);
    }
  });

  it("the limits add up: AI, then the callback start, stay under the turn deadline with room for the database", async () => {
    const { AI_HARD_LIMIT_MS, CALLBACK_START_TIMEOUT_MS } = await import("@/lib/deadline");
    expect(AI_HARD_LIMIT_MS + CALLBACK_START_TIMEOUT_MS).toBeLessThan(VOICE_DEADLINE_MS - 1000);
    expect(VOICE_DEADLINE_MS).toBeLessThan(10_000);
  });
});

describe("withTimeout, withDeadline and deferWork", () => {
  it("withTimeout rejects with TimeoutError after the limit, and passes a fast result through", async () => {
    const slow = withTimeout(never(), 1000, "thing").then(
      () => null,
      (e: unknown) => e,
    );
    await vi.advanceTimersByTimeAsync(1001);
    const err = await slow;
    expect(err).toBeInstanceOf(TimeoutError);
    expect((err as Error).message).toBe("thing timed out");
    await expect(withTimeout(Promise.resolve(5), 1000, "fast")).resolves.toBe(5);
    await expect(withTimeout(7 as unknown as Promise<number>, 1000, "plain")).resolves.toBe(7);
  });

  it("withDeadline returns the fallback, and a late failure is not an unhandled rejection", async () => {
    let rejectLate: (e: Error) => void = () => {};
    const late = new Promise<string>((_, reject) => (rejectLate = reject));
    const out = withDeadline(late, 500, () => "fallback", "late");
    await vi.advanceTimersByTimeAsync(501);
    await expect(out).resolves.toBe("fallback");
    rejectLate(new Error("too late")); // would be unhandled if not swallowed
    await realTick();
  });

  it("withDeadline passes through an ordinary failure", async () => {
    await expect(withDeadline(Promise.reject(new Error("boom")), 500, () => "fallback")).rejects.toThrow("boom");
  });

  it("deferWork inside a request scope does not wait for the work", async () => {
    let finished = false;
    await deferWork("test", async () => {
      await never();
      finished = true;
    });
    expect(finished).toBe(false);
    expect(mem.scheduled).toHaveLength(1);
  });

  it("deferWork logs a failure by name only", async () => {
    await deferWork("test", async () => {
      throw new Error("secret +15551234567");
    });
    await realTick();
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("test failed");
    expect(logged).not.toContain("5551234567");
  });
});
