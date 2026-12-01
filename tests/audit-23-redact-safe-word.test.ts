/**
 * Audit fix #23: a caller turn that matches the safe word is redacted
 * wherever it is said, not only during the challenge.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { callFixture, householdFixture } from "./helpers/voice";

const WORD = "teapot";
const stored: Record<string, any>[] = [];
let events: Record<string, any>[] = [];

const db = vi.hoisted(() => ({
  getCallBySid: vi.fn(),
  getHousehold: vi.fn(),
  updateCall: vi.fn(),
  appendEvent: vi.fn(),
  getCallEvents: vi.fn(),
}));
const engine = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => db);
vi.mock("@/lib/conversation", () => ({ engine }));

import { processTurn } from "@/lib/turn";

beforeEach(() => {
  stored.length = 0;
  events = [];
  const hash = bcrypt.hashSync(WORD, 4);
  db.getCallBySid.mockResolvedValue(callFixture());
  db.getHousehold.mockResolvedValue({ ...householdFixture(), safe_word_hash: hash });
  db.updateCall.mockResolvedValue({});
  db.appendEvent.mockImplementation(async (e: Record<string, any>) => {
    stored.push(e);
    events.push({ ...e, id: String(events.length), created_at: new Date().toISOString() });
  });
  db.getCallEvents.mockImplementation(async () => events);
  engine.mockResolvedValue({
    reply: "Thank you.",
    nextState: "screening",
    riskUpdate: { score: 0, level: "low" },
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

const callerLines = () =>
  stored.filter((e) => e.type === "transcript" && e.payload.speaker === "caller").map((e) => e.payload.text);

describe("safe word said outside the challenge", () => {
  it("stores [redacted] and hands the engine [redacted], never the word", async () => {
    await processTurn({ callSid: "CA_TEST_0001", speech: "Teapot", source: "twilio" });
    expect(callerLines()).toEqual(["[redacted]"]);
    expect(engine.mock.calls[0]![0].speechResult).toBe("[redacted]");
    expect(JSON.stringify([stored, engine.mock.calls])).not.toMatch(/teapot/i);
  });

  it("also redacts a spoken lead-in form", async () => {
    await processTurn({ callSid: "CA_TEST_0001", speech: "the word is teapot", source: "twilio" });
    expect(callerLines()).toEqual(["[redacted]"]);
  });

  it("redacts on an already ended call too (the line is still stored)", async () => {
    db.getCallBySid.mockResolvedValue(callFixture({ state: "completed" }));
    await processTurn({ callSid: "CA_TEST_0001", speech: "teapot", source: "twilio" });
    expect(callerLines()).toEqual(["[redacted]"]);
    expect(engine).not.toHaveBeenCalled();
  });

  it("leaves ordinary speech alone", async () => {
    await processTurn({ callSid: "CA_TEST_0001", speech: "Hi, I am calling about an appointment", source: "twilio" });
    expect(callerLines()).toEqual(["Hi, I am calling about an appointment"]);
    expect(engine.mock.calls[0]![0].speechResult).toBe("Hi, I am calling about an appointment");
  });

  it("does no bcrypt work for silence", async () => {
    const spy = vi.spyOn(bcrypt, "compare");
    await processTurn({ callSid: "CA_TEST_0001", speech: "", source: "twilio" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("safe word said inside the challenge", () => {
  it("still stores the placeholder and passes the real speech to the engine (it compares and drops it)", async () => {
    events = [
      {
        id: "s1",
        type: "transcript",
        payload: { type: "transcript", speaker: "system", text: "What's the family word?" },
        created_at: new Date().toISOString(),
      },
    ];
    await processTurn({ callSid: "CA_TEST_0001", speech: "teapot", source: "twilio" });
    expect(callerLines()).toEqual(["[safe word attempt]"]);
    expect(engine.mock.calls[0]![0].speechResult).toBe("teapot");
  });
});
