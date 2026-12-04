/**
 * GET /api/health: the keep-alive endpoint. One cheap Supabase read, public,
 * returns only {"ok":true} or 503 {"ok":false}. Plus the daily workflow that
 * calls it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const dbState = vi.hoisted(() => ({
  calls: [] as string[],
  result: { error: null } as { error: unknown },
  throws: null as Error | null,
  hang: false,
}));
vi.mock("@/lib/db", () => ({
  adminDb: () => ({
    from: (table: string) => {
      dbState.calls.push(`from:${table}`);
      return {
        select: (cols: string, opts?: Record<string, unknown>) => {
          dbState.calls.push(`select:${cols}:${JSON.stringify(opts ?? {})}`);
          return {
            limit: (n: number) => {
              dbState.calls.push(`limit:${n}`);
              if (dbState.hang) return new Promise(() => {});
              if (dbState.throws) return Promise.reject(dbState.throws);
              return Promise.resolve(dbState.result);
            },
          };
        },
      };
    },
  }),
}));

import { GET } from "@/app/api/health/route";
import { HEALTH_CACHE_MS, HEALTH_TIMEOUT_MS, checkHealth, resetHealthCache } from "@/lib/health";
import { config, proxy } from "@/proxy";
import { NextRequest } from "next/server";

const root = join(__dirname, "..");

beforeEach(() => {
  dbState.calls = [];
  dbState.result = { error: null };
  dbState.throws = null;
  dbState.hang = false;
  resetHealthCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("GET /api/health", () => {
  it('answers 200 with exactly {"ok":true}', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('{"ok":true}');
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("does one cheap read: a HEAD select of one row from households, nothing else", async () => {
    await GET();
    expect(dbState.calls).toEqual(["from:households", 'select:id:{"head":true}', "limit:1"]);
  });

  it("answers 503 {ok:false} when the database returns an error", async () => {
    dbState.result = { error: { message: "connection refused to https://abc.supabase.co with key sb_secret_FAKE" } };
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"ok":false}');
  });

  it("answers 503 when the read throws, and never leaks the error text, in the body or the log", async () => {
    dbState.throws = new Error("password authentication failed for user postgres at db.secret-host.test");
    const res = await GET();
    const text = await res.text();
    expect(res.status).toBe(503);
    expect(text).toBe('{"ok":false}');
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain("secret-host");
    expect(logged).not.toContain("password");
  });

  it("answers 503 if the database does not answer in time", async () => {
    vi.useFakeTimers();
    dbState.hang = true;
    const pending = checkHealth();
    await vi.advanceTimersByTimeAsync(HEALTH_TIMEOUT_MS);
    await expect(pending).resolves.toEqual({ status: 503, body: { ok: false } });
  });

  it("returns no data: only the ok flag, whatever the database sends back", async () => {
    dbState.result = { error: null, data: [{ id: "1", family_name: "Sun", senior_phone: "+15550100000" }], count: 1 } as never;
    const res = await GET();
    expect(Object.keys(await res.json())).toEqual(["ok"]);
  });

  it("needs no configuration of its own: no env var is read by the route", async () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "");
    const source = readFileSync(join(root, "app/api/health/route.ts"), "utf8") + readFileSync(join(root, "lib/health.ts"), "utf8");
    expect(source).not.toMatch(/process\.env/);
  });

  it("is never prerendered at build time", () => {
    expect(readFileSync(join(root, "app/api/health/route.ts"), "utf8")).toMatch(/export const dynamic = "force-dynamic"/);
  });
});

describe("the 10 second memory", () => {
  it("a burst of requests makes one database read", async () => {
    const ping = vi.fn(async () => ({ error: null }));
    let now = 1_000_000;
    const deps = { ping, now: () => now };
    await checkHealth(deps);
    now += HEALTH_CACHE_MS - 1;
    await checkHealth(deps);
    expect(ping).toHaveBeenCalledTimes(1);
    now += 1;
    await checkHealth(deps);
    expect(ping).toHaveBeenCalledTimes(2);
  });

  it("a failure is never remembered", async () => {
    const ping = vi.fn().mockResolvedValueOnce({ error: new Error("x") }).mockResolvedValueOnce({ error: null });
    const deps = { ping, now: () => 5_000_000 };
    expect((await checkHealth(deps)).status).toBe(503);
    expect((await checkHealth(deps)).status).toBe(200);
    expect(ping).toHaveBeenCalledTimes(2);
  });
});

describe("public: outside the passcode gate", () => {
  const re = () => new RegExp(`^${config.matcher[0]}$`);

  it("/api/health is excluded by the proxy matcher, so it needs no cookie", () => {
    expect(re().test("/api/health")).toBe(false);
  });

  it("only that exact path is public: look-alikes and the other API routes still need the passcode", () => {
    for (const p of ["/api/healthz", "/api/health/x", "/api/live", "/api/calls", "/api/simulate", "/api/dev/phone/turn", "/live", "/calls"]) {
      expect(re().test(p), p).toBe(true);
    }
  });

  it("the proxy itself would block /api/health without the cookie, so the matcher is what keeps it open", () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "some-passcode");
    const res = proxy(new NextRequest("http://localhost:3000/api/health"));
    expect(res.status).toBe(401);
  });
});

describe(".github/workflows/keepalive.yml", () => {
  const yml = readFileSync(join(root, ".github/workflows/keepalive.yml"), "utf8");
  const code = yml.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

  it("runs daily on a cron and by hand", () => {
    expect(code).toMatch(/schedule:\s*\n\s*-\s*cron:\s*"[^"]+"/);
    const cron = /cron:\s*"([^"]+)"/.exec(code)![1]!;
    const fields = cron.split(/\s+/);
    expect(fields).toHaveLength(5);
    expect(fields.slice(2)).toEqual(["*", "*", "*"]); // every day
    expect(Number(fields[0])).toBeGreaterThanOrEqual(0);
    expect(Number(fields[1])).toBeGreaterThanOrEqual(0);
    expect(code).toMatch(/workflow_dispatch:/);
  });

  it("GETs /api/health on the live site, failing the run on a bad answer, with retries", () => {
    expect(code).toContain("https://ghostline-fmcr.vercel.app/api/health");
    expect(code).toMatch(/curl[\s\S]*--fail/);
    expect(code).toMatch(/--retry\s+\d+/);
    expect(code).toContain(`test "$body" = '{"ok":true}'`);
  });

  it("uses no secrets and asks for no token permissions", () => {
    expect(code).not.toMatch(/secrets\./);
    expect(code).toMatch(/permissions:\s*\{\}/);
    expect(yml).not.toMatch(/sb_secret_|eyJ[A-Za-z0-9_-]{20,}|AIza/);
  });
});
