/**
 * DEMO_MODE and audit fix #22: /dev and /api/dev need the dashboard passcode
 * cookie in every mode; DEMO_MODE=true opens the gate in production.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  cookieValue: undefined as string | undefined,
  rows: [] as unknown[],
  clientProps: undefined as unknown,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (h.cookieValue ? { name: n, value: h.cookieValue } : undefined) }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("@/app/dev/phone/phone-client", () => ({
  default: (props: unknown) => {
    h.clientProps = props;
    return null;
  },
}));
vi.mock("@/lib/db", async (orig) => {
  const actual = await orig<typeof import("@/lib/db")>();
  return {
    ...actual,
    adminDb: () => ({
      from: (table: string) =>
        table === "family_members"
          ? { select: () => ({ eq: () => ({ order: async () => ({ data: [], error: null }) }) }) }
          : { select: () => ({ order: () => ({ limit: async () => ({ data: h.rows, error: null }) }) }) },
    }),
    getCallEvents: vi.fn(),
    getCallBySid: vi.fn(),
    getHousehold: vi.fn(),
    isTrustedContact: vi.fn(),
    createCall: vi.fn(),
  };
});
vi.mock("@/lib/turn", () => ({ processTurn: vi.fn() }));
// The per-session turn limit has its own tests (demo-mode-turn-limit.test.ts).
vi.mock("@/lib/dev-phone/session-limit", () => ({
  applyTurnLimit: async () => ({ allowed: true, setCookie: null }),
}));
vi.mock("@/lib/callback", () => ({ recordCallbackResult: vi.fn() }));

import { DASHBOARD_COOKIE } from "@/lib/dashboard-auth";
import { devAccessDenied, devPageAccess, devToolsEnabled, readCookie } from "@/lib/dev-gate";
import { proxy } from "@/proxy";
import { POST as startPOST } from "@/app/api/dev/phone/start/route";
import { POST as turnPOST } from "@/app/api/dev/phone/turn/route";
import { POST as answerPOST } from "@/app/api/dev/phone/callback-answer/route";
import { GET as inboxGET } from "@/app/api/dev/phone/inbox/route";
import DevPhonePage from "@/app/dev/phone/page";
import { TEST_PASSCODE, authCookie, authHeaders, stubDevPasscode } from "./helpers/dev-auth";
import { processTurn } from "@/lib/turn";

const PROD_DEMO = { VERCEL_ENV: "production", DEMO_MODE: "true", NODE_ENV: "production" };
const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/dev/phone/x", { headers });

beforeEach(() => {
  h.cookieValue = undefined;
  h.rows = [];
  h.clientProps = undefined;
  vi.mocked(processTurn).mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("devToolsEnabled with DEMO_MODE", () => {
  it("is true in production when DEMO_MODE=true, false when not", () => {
    expect(devToolsEnabled(PROD_DEMO)).toBe(true);
    expect(devToolsEnabled({ ...PROD_DEMO, DEMO_MODE: "false" })).toBe(false);
    expect(devToolsEnabled({ ...PROD_DEMO, DEMO_MODE: undefined, ENABLE_DEV_TOOLS: "true" })).toBe(false);
  });
});

describe("devAccessDenied", () => {
  const env = { ...PROD_DEMO, DASHBOARD_PASSCODE: TEST_PASSCODE };
  it("lets a request with the valid cookie through", () => {
    expect(devAccessDenied(req({ cookie: authCookie() }), env)).toBeNull();
    expect(devAccessDenied(req({ cookie: `a=b; ${authCookie()}; c=d` }), env)).toBeNull();
  });
  it("is 401 without a cookie, with a wrong cookie, or with a cookie for another passcode", async () => {
    const bad: Record<string, string>[] = [{}, { cookie: `${DASHBOARD_COOKIE}=nope` }, { cookie: authCookie("other-passcode") }];
    for (const headers of bad) {
      const res = devAccessDenied(req(headers), env);
      expect(res?.status).toBe(401);
    }
  });
  it("is 503 when no passcode is configured (fails closed)", () => {
    expect(devAccessDenied(req({ cookie: authCookie() }), { ...PROD_DEMO })?.status).toBe(503);
    expect(devAccessDenied(req({ cookie: authCookie() }), { ...PROD_DEMO, DASHBOARD_PASSCODE: "  " })?.status).toBe(503);
  });
  it("is 404 when the gate is closed, even with a valid cookie", () => {
    expect(devAccessDenied(req({ cookie: authCookie() }), { ...env, DEMO_MODE: undefined })?.status).toBe(404);
  });
  it("applies outside demo mode too (local development)", () => {
    const dev = { NODE_ENV: "development", DASHBOARD_PASSCODE: TEST_PASSCODE };
    expect(devAccessDenied(req(), dev)?.status).toBe(401);
    expect(devAccessDenied(req({ cookie: authCookie() }), dev)).toBeNull();
  });
});

describe("readCookie", () => {
  it("finds a cookie by exact name", () => {
    expect(readCookie("a=1; ghostline_dash=xyz; b=2", "ghostline_dash")).toBe("xyz");
    expect(readCookie("xghostline_dash=1", "ghostline_dash")).toBeUndefined();
    expect(readCookie(null, "a")).toBeUndefined();
  });
});

describe("devPageAccess", () => {
  const env = { ...PROD_DEMO, DASHBOARD_PASSCODE: TEST_PASSCODE };
  it("ok / unlock / not_found", () => {
    const token = authCookie().split("=")[1];
    expect(devPageAccess(token, env)).toBe("ok");
    expect(devPageAccess(undefined, env)).toBe("unlock");
    expect(devPageAccess("bad", env)).toBe("unlock");
    expect(devPageAccess(token, { ...env, DEMO_MODE: undefined })).toBe("not_found");
    expect(devPageAccess(token, { ...PROD_DEMO })).toBe("unlock");
  });
});

describe("API routes in production demo mode", () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(PROD_DEMO)) vi.stubEnv(k, v);
    stubDevPasscode();
  });
  const call = {
    start: (headers = {}) => startPOST(new Request("http://localhost/api/dev/phone/start", { method: "POST", headers, body: "{}" })),
    turn: (headers = {}) => turnPOST(new Request("http://localhost/api/dev/phone/turn", { method: "POST", headers, body: "{}" })),
    answer: (headers = {}) => answerPOST(new Request("http://localhost/api/dev/phone/callback-answer", { method: "POST", headers, body: "{}" })),
    inbox: (headers = {}) => inboxGET(new Request("http://localhost/api/dev/phone/inbox", { headers })),
  };
  for (const name of Object.keys(call) as (keyof typeof call)[]) {
    it(`${name}: 401 without the cookie`, async () => {
      expect((await call[name]()).status).toBe(401);
      expect((await call[name]({ cookie: `${DASHBOARD_COOKIE}=wrong` })).status).toBe(401);
    });
    it(`${name}: passes the gate with the cookie (400 or 200 from its own validation, not 401/404)`, async () => {
      const res = await call[name](authHeaders());
      expect([200, 400]).toContain(res.status);
    });
  }
  it("never runs the conversation engine without the cookie", async () => {
    await call.turn();
    expect(processTurn).not.toHaveBeenCalled();
  });
});

describe("proxy covers the dev routes", () => {
  const nreq = (path: string, cookie?: string) =>
    new NextRequest(`http://localhost:3000${path}`, { headers: cookie ? { cookie } : {} });
  beforeEach(() => stubDevPasscode());
  it("redirects /dev/phone to /unlock without the cookie, with next=", () => {
    const res = proxy(nreq("/dev/phone"));
    expect(res.status).toBe(307);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/unlock");
    expect(loc.searchParams.get("next")).toBe("/dev/phone");
  });
  it("answers /api/dev/* with 401 JSON without the cookie", () => {
    expect(proxy(nreq("/api/dev/phone/turn")).status).toBe(401);
  });
  it("lets both through with the cookie", () => {
    for (const p of ["/dev/phone", "/api/dev/phone/turn"]) {
      expect(proxy(nreq(p, authCookie())).headers.get("x-middleware-next")).toBe("1");
    }
  });
});

describe("/dev/phone page", () => {
  beforeEach(() => {
    for (const [k, v] of Object.entries(PROD_DEMO)) vi.stubEnv(k, v);
    stubDevPasscode();
    h.rows = [{ id: "11111111-1111-4111-8111-111111111111", family_name: "Sun", senior_phone: "+14165550123", created_at: "x" }];
  });
  const rows = () => (h.clientProps as { households: { senior_phone: string }[] }).households;
  it("redirects to /unlock without the cookie", async () => {
    await expect(DevPhonePage()).rejects.toThrow("NEXT_REDIRECT:/unlock?next=%2Fdev%2Fphone");
  });
  it("is a 404 when neither demo mode nor dev tools are on", async () => {
    vi.stubEnv("DEMO_MODE", "");
    h.cookieValue = authCookie().split("=")[1];
    await expect(DevPhonePage()).rejects.toThrow("NEXT_NOT_FOUND");
  });
  it("renders with the cookie and passes only the masked senior number to the browser", async () => {
    h.cookieValue = authCookie().split("=")[1];
    // The page wraps the client in <AppShell>: run the mocked client child to capture its props.
    const shell = (await DevPhonePage()) as { props: { children: { props: unknown; type: (p: unknown) => unknown } } };
    const element = shell.props.children;
    element.type(element.props);
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.senior_phone).toBe("***0123");
    expect(JSON.stringify(h.clientProps)).not.toContain("4165550123");
  });
});