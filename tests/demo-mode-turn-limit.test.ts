/**
 * DEMO_MODE: at most 30 browser-phone turns per session per 10 minutes on
 * POST /api/dev/phone/turn.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";

const h = vi.hoisted(() => ({
  times: [] as string[],
  recorded: [] as string[],
  queried: [] as { sessionId: string; since: string }[],
  fail: false,
  processTurn: vi.fn(),
  getCallEvents: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  getDevPhoneTurnTimes: async (sessionId: string, since: string) => {
    if (h.fail) throw new Error("db down");
    h.queried.push({ sessionId, since });
    return h.times;
  },
  recordDevPhoneTurn: async (sessionId: string) => {
    h.recorded.push(sessionId);
  },
  getCallEvents: h.getCallEvents,
}));
vi.mock("@/lib/turn", () => ({ processTurn: h.processTurn }));

import {
  SESSION_COOKIE,
  TURN_LIMIT,
  TURN_WINDOW_MS,
  checkTurnLimit,
  validSessionId,
} from "@/lib/dev-phone/turn-limit";
import { applyTurnLimit } from "@/lib/dev-phone/session-limit";
import { POST } from "@/app/api/dev/phone/turn/route";
import { authHeaders, stubDevPasscode } from "./helpers/dev-auth";

const NOW = new Date("2026-03-01T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const SID = "0b0e8f0e-5b5e-4c39-9d3c-2f4f6a1d7a11";

describe("checkTurnLimit", () => {
  it("allows 29 turns in the window and blocks at 30", () => {
    expect(checkTurnLimit(Array.from({ length: TURN_LIMIT - 1 }, () => ago(1000)), NOW).ok).toBe(true);
    expect(checkTurnLimit(Array.from({ length: TURN_LIMIT }, () => ago(1000)), NOW).ok).toBe(false);
  });
  it("ignores turns older than 10 minutes", () => {
    const old = Array.from({ length: 50 }, () => ago(TURN_WINDOW_MS + 1));
    expect(checkTurnLimit(old, NOW).ok).toBe(true);
  });
  it("tells how long until room opens (the 30th newest turn leaves the window)", () => {
    const times = Array.from({ length: 30 }, (_, i) => ago(60_000 + i * 1000)); // 60 s .. 89 s old
    const r = checkTurnLimit(times, NOW);
    expect(r).toEqual({ ok: false, retryAfterSeconds: (TURN_WINDOW_MS - 89_000) / 1000 });
  });
  it("property: blocked exactly when 30 or more turns are inside the window", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2 * TURN_WINDOW_MS }), { maxLength: 80 }), (ages) => {
        const inWindow = ages.filter((a) => a < TURN_WINDOW_MS).length;
        const r = checkTurnLimit(ages.map(ago), NOW);
        expect(r.ok).toBe(inWindow < TURN_LIMIT);
        if (!r.ok) expect(r.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      }),
    );
  });
  it("ignores unparseable timestamps", () => {
    expect(checkTurnLimit(Array.from({ length: 40 }, () => "garbage"), NOW).ok).toBe(true);
  });
});

describe("validSessionId", () => {
  it("accepts a uuid only", () => {
    expect(validSessionId(SID)).toBe(SID);
    for (const v of [undefined, "", "abc", "' or 1=1 --", SID + "x"]) expect(validSessionId(v)).toBeNull();
  });
});

beforeEach(() => {
  h.times = [];
  h.recorded = [];
  h.queried = [];
  h.fail = false;
  h.processTurn.mockReset().mockResolvedValue({
    kind: "reply", call: { id: "c1" }, reply: "Hello.", nextState: "screening", riskScore: 0, riskLevel: "low",
  });
  h.getCallEvents.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.unstubAllEnvs());

describe("applyTurnLimit", () => {
  const withCookie = (c?: string) => new Request("http://x/api/dev/phone/turn", { headers: c ? { cookie: c } : {} });
  it("does nothing outside demo mode (no cookie, no database)", async () => {
    const r = await applyTurnLimit(withCookie(), NOW, {});
    expect(r).toEqual({ allowed: true, setCookie: null });
    expect(h.recorded).toEqual([]);
  });
  it("issues an httpOnly session cookie to a new visitor and records the turn", async () => {
    const r = await applyTurnLimit(withCookie(), NOW, { DEMO_MODE: "true" });
    expect(r.allowed).toBe(true);
    expect(r.setCookie).toMatch(new RegExp(`^${SESSION_COOKIE}=[0-9a-f-]{36}; Path=/api/dev;.*HttpOnly; SameSite=Lax`));
    expect(h.recorded).toHaveLength(1);
  });
  it("reuses the session id from the cookie and counts only the last 10 minutes of that session", async () => {
    const r = await applyTurnLimit(withCookie(`${SESSION_COOKIE}=${SID}`), NOW, { DEMO_MODE: "true" });
    expect(r).toEqual({ allowed: true, setCookie: null });
    expect(h.queried).toEqual([{ sessionId: SID, since: ago(TURN_WINDOW_MS) }]);
    expect(h.recorded).toEqual([SID]);
  });
  it("blocks the 31st turn and records nothing", async () => {
    h.times = Array.from({ length: 30 }, () => ago(5000));
    const r = await applyTurnLimit(withCookie(`${SESSION_COOKIE}=${SID}`), NOW, { DEMO_MODE: "true" });
    expect(r.allowed).toBe(false);
    expect(h.recorded).toEqual([]);
  });
  it("replaces a malformed session cookie instead of trusting it", async () => {
    const r = await applyTurnLimit(withCookie(`${SESSION_COOKIE}=not-a-uuid`), NOW, { DEMO_MODE: "true" });
    expect(r.setCookie).not.toBeNull();
    expect(h.queried).toEqual([]);
  });
  it("fails closed when the database is down", async () => {
    h.fail = true;
    await expect(applyTurnLimit(withCookie(`${SESSION_COOKIE}=${SID}`), NOW, { DEMO_MODE: "true" })).rejects.toThrow("db down");
  });
});

describe("POST /api/dev/phone/turn in demo mode", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("DEMO_MODE", "true");
    stubDevPasscode();
  });
  const turn = (cookie = "") =>
    POST(
      new Request("http://localhost/api/dev/phone/turn", {
        method: "POST",
        headers: authHeaders(cookie ? { cookie: authHeaders().cookie + "; " + cookie } : {}),
        body: JSON.stringify({ callSid: "DEV_1", speechResult: "hi" }),
      }),
    );
  it("answers and sets the session cookie on a first turn", async () => {
    const res = await turn();
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain(SESSION_COOKIE);
    expect(h.processTurn).toHaveBeenCalledTimes(1);
  });
  it("returns 429 with Retry-After at the limit, without calling the engine (Gemini)", async () => {
    h.times = Array.from({ length: 30 }, () => new Date(Date.now() - 1000).toISOString());
    const res = await turn(`${SESSION_COOKIE}=${SID}`);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await res.json()).error).toMatch(/demo turns/);
    expect(h.processTurn).not.toHaveBeenCalled();
  });
  it("is not limited outside demo mode", async () => {
    vi.stubEnv("DEMO_MODE", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("ENABLE_DEV_TOOLS", "true");
    h.times = Array.from({ length: 99 }, () => new Date().toISOString());
    expect((await turn(`${SESSION_COOKIE}=${SID}`)).status).toBe(200);
    expect(h.recorded).toEqual([]);
  });
  it("answers 500 rather than skipping the limit when the database fails", async () => {
    h.fail = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await turn(`${SESSION_COOKIE}=${SID}`)).status).toBe(500);
    expect(h.processTurn).not.toHaveBeenCalled();
  });
});