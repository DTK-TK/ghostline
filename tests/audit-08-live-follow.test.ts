/**
 * Audit fix #8: /live keeps polling for the household's next call.
 * Audit fix #8b: a new simulation switches /live at once, and a 429 shows a
 * countdown message. The React parts are thin; the rules are tested here.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { IDLE_POLL_MS, initialFollow, stepFollow, type FollowState } from "@/lib/live-follow";
import { describeRefusal, secondsLeft, waitMessage } from "@/lib/simulator/wait";

const db = vi.hoisted(() => ({ getDemoHousehold: vi.fn(), getSimulatedCallStarts: vi.fn() }));
vi.mock("@/lib/db", () => db);

const ENDED = "2026-01-01T00:05:00.000Z";
const running = (id: string) => ({ id, ended_at: null });
const ended = (id: string) => ({ id, ended_at: ENDED });
const INTERVAL = 2000;

describe("stepFollow on the Live page (follows the active call)", () => {
  it("polls at the normal interval while a call is running", () => {
    const s = stepFollow(initialFollow(null), running("a"), true, INTERVAL);
    expect(s.delayMs).toBe(INTERVAL);
    expect(s.next).toMatchObject({ shownId: "a", lockedId: "a", endedFetches: 0 });
    expect(s.resetView).toBe(false);
  });

  it("confirms the ended state with one more fast fetch, then goes idle and asks for the active call", () => {
    let st: FollowState = stepFollow(initialFollow(null), running("a"), true, INTERVAL).next;
    const first = stepFollow(st, ended("a"), true, INTERVAL);
    expect(first.delayMs).toBe(INTERVAL);
    expect(first.next.lockedId).toBe("a");
    const second = stepFollow(first.next, ended("a"), true, INTERVAL);
    expect(second.delayMs).toBe(IDLE_POLL_MS);
    expect(second.next.lockedId).toBeNull();
    expect(second.next.shownId).toBe("a");
    expect(IDLE_POLL_MS).toBeGreaterThan(INTERVAL);
  });

  it("never stops polling, however long it idles", () => {
    let st: FollowState = { shownId: "a", lockedId: null, endedFetches: 2 };
    for (let i = 0; i < 50; i++) {
      const s = stepFollow(st, null, true, INTERVAL);
      expect(s.delayMs).toBe(IDLE_POLL_MS);
      expect(s.resetView).toBe(false);
      st = s.next;
    }
    expect(st.shownId).toBe("a"); // the last call stays on screen
  });

  it("a new call after an ended one replaces the view and polls fast again", () => {
    const idle: FollowState = { shownId: "a", lockedId: null, endedFetches: 2 };
    const s = stepFollow(idle, running("b"), true, INTERVAL);
    expect(s.resetView).toBe(true);
    expect(s.next).toMatchObject({ shownId: "b", lockedId: "b", endedFetches: 0 });
    expect(s.delayMs).toBe(INTERVAL);
  });

  it("the second call goes through the same cycle", () => {
    let st: FollowState = { shownId: "a", lockedId: null, endedFetches: 2 };
    st = stepFollow(st, running("b"), true, INTERVAL).next;
    st = stepFollow(st, ended("b"), true, INTERVAL).next;
    const s = stepFollow(st, ended("b"), true, INTERVAL);
    expect(s.delayMs).toBe(IDLE_POLL_MS);
    expect(s.next.lockedId).toBeNull();
  });

  it("before any call, keeps polling at the normal interval", () => {
    const s = stepFollow(initialFollow(null), null, true, INTERVAL);
    expect(s.delayMs).toBe(INTERVAL);
    expect(s.resetView).toBe(false);
  });
});

describe("stepFollow on a call details page (fixed id)", () => {
  it("still stops once the ended state is confirmed", () => {
    let st = initialFollow("a");
    st = stepFollow(st, running("a"), false, INTERVAL).next;
    const first = stepFollow(st, ended("a"), false, INTERVAL);
    expect(first.delayMs).toBe(INTERVAL);
    const second = stepFollow(first.next, ended("a"), false, INTERVAL);
    expect(second.delayMs).toBeNull();
    expect(second.next.lockedId).toBe("a");
  });
});

describe("switching to a simulated call (audit fix #8b)", () => {
  it("a call that arrives while another is shown resets the view, even a running one", () => {
    const mid: FollowState = { shownId: "old", lockedId: "old", endedFetches: 0 };
    const s = stepFollow(mid, running("sim"), true, INTERVAL);
    expect(s.resetView).toBe(true);
    expect(s.next.shownId).toBe("sim");
  });

  it("the same call never resets the view", () => {
    const mid: FollowState = { shownId: "a", lockedId: "a", endedFetches: 0 };
    expect(stepFollow(mid, running("a"), true, INTERVAL).resetView).toBe(false);
  });

  it("a forced start (shownId null) locks onto the new call without a reset flag", () => {
    const s = stepFollow(initialFollow("sim"), running("sim"), true, INTERVAL);
    expect(s.resetView).toBe(false);
    expect(s.next.lockedId).toBe("sim");
  });
});

describe("cooldown message", () => {
  it("words the wait as asked", () => {
    expect(waitMessage(20)).toBe("Please wait 20 s before the next simulation");
    expect(waitMessage(0.2)).toBe("Please wait 1 s before the next simulation");
    expect(waitMessage(-5)).toBe("Please wait 0 s before the next simulation");
    expect(waitMessage(Number.NaN)).toBe("Please wait 0 s before the next simulation");
  });

  it("counts down from a deadline, rounding up, never below zero", () => {
    const until = 1_000_000 + 20_000;
    expect(secondsLeft(until, 1_000_000)).toBe(20);
    expect(secondsLeft(until, 1_000_000 + 500)).toBe(20);
    expect(secondsLeft(until, 1_000_000 + 1_000)).toBe(19);
    expect(secondsLeft(until, until)).toBe(0);
    expect(secondsLeft(until, until + 9_000)).toBe(0);
  });

  it("uses the body's wait, else the Retry-After header, else 30 s", () => {
    expect(describeRefusal({ reason: "too_soon", retryAfterSeconds: 20 }, "7")).toMatchObject({
      cooldown: true,
      seconds: 20,
      message: "Please wait 20 s before the next simulation",
    });
    expect(describeRefusal({ reason: "too_soon" }, "12").seconds).toBe(12);
    expect(describeRefusal({ reason: "too_soon" }, null).seconds).toBe(30);
    expect(describeRefusal(null, "abc").seconds).toBe(30);
  });

  it("the daily cap is a message, not a countdown", () => {
    const r = describeRefusal({ reason: "daily_cap", retryAfterSeconds: 3600 }, "3600");
    expect(r.cooldown).toBe(false);
    expect(r.message).toMatch(/daily/i);
  });
});

describe("POST /api/simulate refusal carries the wait", () => {
  beforeEach(() => {
    vi.stubEnv("ENABLE_SIMULATOR", "true");
    db.getDemoHousehold.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111" });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it("429 too_soon includes retryAfterSeconds and the Retry-After header", async () => {
    const { handleStart } = await import("@/lib/simulator/handlers");
    const now = new Date("2026-06-01T10:00:30.000Z");
    db.getSimulatedCallStarts.mockResolvedValue(["2026-06-01T10:00:20.000Z"]); // 10 s ago
    const r = await handleStart({ scenarioId: "cra" }, now);
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ reason: "too_soon", retryAfterSeconds: 20 });
    expect(r.headers).toEqual({ "Retry-After": "20" });
    const shown = describeRefusal(r.body as any, r.headers!["Retry-After"]);
    expect(shown.message).toBe("Please wait 20 s before the next simulation");
  });
});