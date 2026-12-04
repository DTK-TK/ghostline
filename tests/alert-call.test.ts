import { describe, it, expect, vi, beforeEach } from "vitest";

const m = vi.hoisted(() => ({
  call: null as Record<string, unknown> | null,
  events: [] as Record<string, unknown>[],
  sendAlerts: vi.fn(),
  sendMessageRelay: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  getCallById: async () => m.call,
  getCallEvents: async () => m.events,
}));
vi.mock("@/lib/alerts", () => ({ sendAlerts: m.sendAlerts, sendMessageRelay: m.sendMessageRelay }));

import { alertCall } from "@/lib/alert-call";

function setCall(over: Record<string, unknown>) {
  m.call = {
    id: "c1",
    state: "screening",
    ended_at: null,
    risk_level: "low",
    claimed_identity: "CRA",
    requested_amount: "$500",
    payment_method: "gift card",
    ...over,
  };
}

beforeEach(() => {
  m.events = [];
  m.sendAlerts.mockReset();
  m.sendAlerts.mockResolvedValue(undefined);
  m.sendMessageRelay.mockReset();
  m.sendMessageRelay.mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("alertCall", () => {
  it("HIGH sends immediately with context built from the database", async () => {
    setCall({ risk_level: "high" });
    m.events = [
      { type: "safe_word_attempt", payload: { matched: false } },
      { type: "callback_started", payload: {} },
    ];
    await alertCall("c1");
    expect(m.sendAlerts).toHaveBeenCalledTimes(1);
    expect(m.sendAlerts.mock.calls[0]![0]).toMatchObject({
      level: "high",
      claimedIdentity: "CRA",
      requestedAmount: "$500",
      paymentMethod: "gift card",
      safeWordResult: "failed",
      callbackResult: "pending",
    });
  });

  it("MEDIUM waits for the end, unless a message was taken", async () => {
    setCall({ risk_level: "medium" });
    await alertCall("c1");
    expect(m.sendAlerts).not.toHaveBeenCalled();
    await alertCall("c1", { messageTaken: true });
    expect(m.sendAlerts).toHaveBeenCalledTimes(1);
    setCall({ risk_level: "medium", ended_at: "2026-01-01T00:00:00Z" });
    await alertCall("c1");
    expect(m.sendAlerts).toHaveBeenCalledTimes(2);
  });

  it("LOW and missing calls send nothing", async () => {
    setCall({ risk_level: "low", ended_at: "2026-01-01T00:00:00Z" });
    await alertCall("c1");
    m.call = null;
    await alertCall("c1");
    expect(m.sendAlerts).not.toHaveBeenCalled();
  });

  it("never throws, and logs no phone numbers", async () => {
    setCall({ risk_level: "high" });
    m.sendAlerts.mockRejectedValue(new Error("fail +15551234567"));
    await expect(alertCall("c1")).resolves.toBeUndefined();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("5551234567");
  });
});

describe("message relay (a LOW or MEDIUM caller left a message)", () => {
  const said = (text: string) => ({ type: "transcript", payload: { speaker: "caller", text } });
  const ghost = (text: string) => ({ type: "transcript", payload: { speaker: "system", text } });
  const ENDED = "2026-01-01T00:00:00Z";

  it.each(["low", "medium", null])("%s: screening finished into completed sends one message SMS, no risk alert", async (lvl) => {
    setCall({ risk_level: lvl, claimed_identity: null });
    m.events = [said("Hi, this is the pharmacy. Your prescription is ready."), { type: "state_change", payload: { from: "screening", to: "completed" } }];
    await alertCall("c1");
    expect(m.call!.ended_at).toBeNull(); // not ended yet: the state_change alone does not send
    expect(m.sendMessageRelay).not.toHaveBeenCalled();
    await alertCall("c1", { messageTaken: true });
    expect(m.sendMessageRelay).toHaveBeenCalledTimes(1);
    expect(m.sendMessageRelay.mock.calls[0]![0]).toMatchObject({ level: lvl, summary: "Hi, this is the pharmacy. Your prescription is ready." });
    expect(m.sendAlerts).not.toHaveBeenCalled();
  });

  it("the reply guard's NEUTRAL_REPLY counts as a message taken once the call ends", async () => {
    setCall({ risk_level: "low", ended_at: ENDED });
    m.events = [said("Is anyone home on Saturday? I have a parcel."), ghost("Thank you. I'll pass your message on.")];
    await alertCall("c1");
    expect(m.sendMessageRelay).toHaveBeenCalledTimes(1);
    expect(m.sendAlerts).not.toHaveBeenCalled();
  });

  it("never both: no message when a risk alert went out, no risk alert when a message did", async () => {
    setCall({ risk_level: "medium", ended_at: ENDED });
    m.events = [said("Please call me back."), ghost("Thank you. I'll pass your message on."), { type: "alert_sent", payload: { alert_type: "risk" } }];
    await alertCall("c1");
    expect(m.sendMessageRelay).not.toHaveBeenCalled();

    setCall({ risk_level: "high" });
    m.events = [said("Please call me back."), { type: "alert_sent", payload: { alert_type: "message" } }];
    await alertCall("c1");
    expect(m.sendAlerts).not.toHaveBeenCalled();
  });

  it("a call put through to the resident sends nothing", async () => {
    for (const over of [{ state: "verified" }, { state: "completed", outcome: "transferred" }]) {
      setCall({ risk_level: "medium", ended_at: ENDED, ...over });
      m.events = [said("It's Emma."), ghost("Thank you. I'll pass your message on.")];
      await alertCall("c1", { messageTaken: true });
    }
    expect(m.sendMessageRelay).not.toHaveBeenCalled();
    expect(m.sendAlerts).not.toHaveBeenCalled();
  });

  it("no message without words: silence and safe word placeholders do not count", async () => {
    setCall({ risk_level: "low", ended_at: ENDED });
    m.events = [said(""), said("[safe word attempt]"), said("my word is [redacted]"), { type: "state_change", payload: { from: "screening", to: "completed" } }];
    await alertCall("c1");
    expect(m.sendMessageRelay).not.toHaveBeenCalled();
  });

  it("MEDIUM that ends without a message keeps the risk alert", async () => {
    setCall({ risk_level: "medium", ended_at: ENDED });
    m.events = [said("I need your bank details.")];
    await alertCall("c1");
    expect(m.sendAlerts).toHaveBeenCalledTimes(1);
    expect(m.sendMessageRelay).not.toHaveBeenCalled();
  });

  it("quotes the turn that carries the reason: the one after the introduction", async () => {
    const { messageSummary } = await import("@/lib/alert-call");
    const ev = [
      said("Hello, this is Maple Clinic calling for Mrs. Whitfield."),
      said("We are confirming your appointment on Thursday at ten. Please call us back if you need to change it."),
      said("That is all from us. Thank you, and have a good day."),
    ] as never[];
    // Never the AI summary, even a good one: the SMS quotes the caller's own words.
    expect(messageSummary({ summary: "Maple Clinic confirming an appointment." } as never, ev)).toBe(
      "We are confirming your appointment on Thursday at ten. Please call us back if you need to change it.",
    );
  });

  it("without an introduction: the longest turn that is not a greeting or sign-off", async () => {
    const { messageSummary } = await import("@/lib/alert-call");
    const ev = [said("Hi there."), said("Your parcel could not be delivered, we will try again tomorrow."), said("Thanks, bye.")] as never[];
    expect(messageSummary({ summary: null } as never, ev)).toBe("Your parcel could not be delivered, we will try again tomorrow.");
  });

  it("an introduction alone is quoted, and the next turn is skipped if it is only a sign-off", async () => {
    const { messageSummary } = await import("@/lib/alert-call");
    const ev = [said("Hello, this is Bob from the hardware store."), said("Thank you, goodbye.")] as never[];
    expect(messageSummary({ summary: null } as never, ev)).toBe("Hello, this is Bob from the hardware store.");
  });

  it("never quotes a safe word attempt, a redacted line or the AI summary", async () => {
    const { messageSummary } = await import("@/lib/alert-call");
    const ev = [said("It's Emma."), said("[safe word attempt]"), said("the word is [redacted] okay")] as never[];
    const out = messageSummary({ summary: "Caller was asked for the safe word." } as never, ev);
    expect(out).toBe("It's Emma.");
    expect(out).not.toMatch(/redacted|safe word/i);
  });;
});
