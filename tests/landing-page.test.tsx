/**
 * The public landing page at "/", the clearer /unlock page, and the rule that
 * only "/" opened up: /live, /calls, /reports and /dev still need the passcode.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";

import Home from "@/app/page";
import UnlockPage from "@/app/unlock/page";
import { CALL_FLOW } from "@/components/landing/call-flow";
import { JUDGE_PASSCODE, showJudgePasscode } from "@/lib/demo-mode";
import { GITHUB_URL } from "@/lib/links";
import { DASHBOARD_COOKIE, deriveToken } from "@/lib/dashboard-auth";
import { config, proxy } from "@/proxy";

const root = join(__dirname, "..");

/** Visible text of some markup: tags and React's comment markers removed, spaces collapsed. */
const text = (html: string) =>
  html.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

afterEach(() => vi.unstubAllEnvs());

describe("landing page", () => {
  const html = () => renderToStaticMarkup(createElement(Home));

  it('has the hero "GHOSTLINE - the answering machine that haunts scammers"', () => {
    const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html())![1]!;
    expect(text(h1)).toBe("GHOSTLINE - the answering machine that haunts scammers");
  });

  it("has the one-line pitch", () => {
    expect(text(html())).toContain("Grandma installs nothing. Ghostline screens every unknown call before she picks up.");
  });

  it("shows the five steps in order, with an icon each", () => {
    const out = html();
    const titles = [...out.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/g)].map((m) => text(m[1]!));
    expect(titles).toEqual([
      "Screen",
      "Safe word",
      "Callback to the real grandchild",
      "Time-waster grandma",
      "Family alert + fraud report",
    ]);
    expect(CALL_FLOW.map((s) => s.title)).toEqual(titles);
    const list = /<ol[\s\S]*?<\/ol>/.exec(out)![0];
    const items = list.split(/<li[\s>]/).slice(1); // not "<li": that also matches the SVG <line> element
    expect(items).toHaveLength(5);
    for (const item of items) expect(item).toMatch(/<svg[^>]*aria-hidden="true"/); // icon, hidden from screen readers
  });

  it("the steps say Press 1 and Press 2 the way the real prompt does", () => {
    expect(CALL_FLOW[2]!.text).toContain("Press 1 means it is not them. Press 2 means it is.");
  });

  it('has a "Try the live demo" button that goes to /unlock', () => {
    expect(html()).toMatch(/<a[^>]*href="\/unlock"[^>]*>Try the live demo<\/a>/);
  });

  it("the footer links to the GitHub repository", () => {
    expect(GITHUB_URL).toBe("https://github.com/DTK-TK/ghostline");
    const out = html();
    expect(out).toMatch(/<footer[\s\S]*<a[^>]*href="https:\/\/github\.com\/DTK-TK\/ghostline"[^>]*>[^<]*GitHub<\/a>/);
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it("is a page, not a redirect: it renders and never calls redirect()", () => {
    expect(() => html()).not.toThrow();
    expect(readFileSync(join(root, "app/page.tsx"), "utf8")).not.toMatch(/redirect\(/);
  });

  it("holds no data: no phone numbers and no secrets", () => {
    const out = html();
    expect(out).not.toMatch(/\+\d{10,}/);
    expect(out).not.toMatch(/sb_secret_|eyJ[A-Za-z0-9_-]{20,}/);
  });
});

describe('the "Judges: passcode" line', () => {
  const html = () => renderToStaticMarkup(createElement(Home));

  it("shows on the judging site (demo mode with the demo passcode)", () => {
    vi.stubEnv("DEMO_MODE", "true");
    vi.stubEnv("DASHBOARD_PASSCODE", JUDGE_PASSCODE);
    expect(JUDGE_PASSCODE).toBe("ghost-demo-2026");
    expect(text(html())).toContain("Judges: passcode ghost-demo-2026");
  });

  it("never shows when demo mode is off, even with the same passcode", () => {
    vi.stubEnv("DEMO_MODE", "");
    vi.stubEnv("DASHBOARD_PASSCODE", JUDGE_PASSCODE);
    expect(text(html())).not.toContain("Judges");
    expect(text(html())).not.toContain(JUDGE_PASSCODE);
  });

  it("never prints a different, real passcode: it only appears if the passcode IS the demo one", () => {
    vi.stubEnv("DEMO_MODE", "true");
    vi.stubEnv("DASHBOARD_PASSCODE", "my-family-secret-9");
    const out = html();
    expect(out).not.toContain("Judges");
    expect(out).not.toContain("my-family-secret-9");
    expect(showJudgePasscode({ DEMO_MODE: "true", DASHBOARD_PASSCODE: "" })).toBe(false);
    expect(showJudgePasscode({ DEMO_MODE: "true" })).toBe(false);
  });
});

describe("/unlock", () => {
  async function render(searchParams: { next?: string; error?: string } = {}) {
    const el = await UnlockPage({ searchParams: Promise.resolve(searchParams) });
    return renderToStaticMarkup(el);
  }

  it("explains what Ghostline is", async () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "some-passcode");
    const out = await render();
    expect(text(out)).toContain("Ghostline is an answering machine for seniors.");
    expect(text(out)).toContain("screens unknown phone calls");
    expect(text(out)).toContain("Enter the family passcode");
  });

  it('has a "Back to home" link to /', async () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "some-passcode");
    expect(await render()).toMatch(/<a[^>]*href="\/"[^>]*>Back to home<\/a>/);
  });

  it("still has both when the passcode is not configured", async () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "");
    const out = await render();
    expect(out).toContain("Back to home");
    expect(text(out)).toContain("Ghostline is an answering machine for seniors.");
    expect(out).toContain("access is closed");
  });

  it("the form is unchanged: posts the passcode and the safe next path to /api/unlock", async () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "some-passcode");
    const out = await render({ next: "/calls", error: "wrong" });
    expect(out).toContain('action="/api/unlock"');
    expect(out).toContain('name="passcode"');
    expect(out).toMatch(/name="next"[^>]*value="\/calls"|value="\/calls"[^>]*name="next"/);
    expect(out).toContain("That passcode is not right");
  });
});

describe('only "/" is public: the dashboard stays behind the passcode', () => {
  const gated = (p: string) => new RegExp(`^${config.matcher[0]}$`).test(p);

  it('"/" is outside the gate', () => {
    expect(gated("/")).toBe(false);
  });

  it("the dashboard, reports, history and dev pages are all still gated", () => {
    for (const p of ["/live", "/calls", "/calls/abc", "/reports/abc", "/dev/phone", "/api/live", "/api/calls", "/api/simulate", "/api/dev/phone/turn"]) {
      expect(gated(p), p).toBe(true);
    }
  });

  it("only the exact root is open: other paths that merely start with / are gated", () => {
    for (const p of ["/x", "/home", "/settings"]) expect(gated(p), p).toBe(true);
  });

  it("the other public paths are unchanged", () => {
    for (const p of ["/unlock", "/api/unlock", "/api/health", "/api/voice/incoming"]) expect(gated(p), p).toBe(false);
  });

  it("without the cookie, the proxy sends the dashboard pages to /unlock", () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "some-passcode");
    for (const p of ["/live", "/calls", "/reports/abc", "/dev/phone"]) {
      const res = proxy(new NextRequest(`http://localhost:3000${p}`));
      expect(res.status, p).toBe(307);
      const loc = new URL(res.headers.get("location")!);
      expect(loc.pathname).toBe("/unlock");
      expect(loc.searchParams.get("next")).toBe(p);
    }
  });

  it("with the cookie, the proxy lets them through", () => {
    vi.stubEnv("DASHBOARD_PASSCODE", "some-passcode");
    const cookie = `${DASHBOARD_COOKIE}=${deriveToken("some-passcode")}`;
    for (const p of ["/live", "/calls", "/reports/abc", "/dev/phone"]) {
      const res = proxy(new NextRequest(`http://localhost:3000${p}`, { headers: { cookie } }));
      expect(res.headers.get("x-middleware-next"), p).toBe("1");
    }
  });
});
