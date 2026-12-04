/**
 * DEMO_MODE UI after the redesign: no banner on any page (redesign rule 5);
 * the header shows the DEMO tag and the "Try a call" link only in demo mode.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/live" }));
vi.mock("next/font/google", () => ({
  Inter: () => ({ variable: "inter" }),
  JetBrains_Mono: () => ({ variable: "jetbrains" }),
}));
vi.mock("@/components/ui/toast", () => ({
  Toaster: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/app/globals.css", () => ({}));

import { SiteHeader } from "@/components/site/site-header";
import DashboardLayout from "@/app/(dashboard)/layout";
import RootLayout from "@/app/layout";

afterEach(() => vi.unstubAllEnvs());

const renderRoot = () =>
  renderToStaticMarkup(
    (RootLayout as (p: { children: unknown }) => React.ReactElement)({ children: createElement("p", null, "PAGE") }),
  );

describe("no demo banner", () => {
  it.each(["true", ""])("the root layout has no banner (DEMO_MODE=%j)", (v) => {
    vi.stubEnv("DEMO_MODE", v);
    const html = renderRoot();
    expect(html).not.toContain("Demo mode");
    expect(html).not.toContain('role="note"');
    expect(html).toContain("PAGE");
  });
});

describe("header", () => {
  it("has no Try a call link or DEMO tag by default", () => {
    const html = renderToStaticMarkup(createElement(SiteHeader));
    expect(html).not.toContain("Try a call");
    expect(html).not.toContain("/dev/phone");
    expect(html).not.toContain(">DEMO<");
  });
  it("links to /dev/phone and shows DEMO when asked to", () => {
    const html = renderToStaticMarkup(createElement(SiteHeader, { showTryCall: true, showDemo: true }));
    expect(html).toMatch(/<a[^>]*href="\/dev\/phone"[^>]*>Try a call<\/a>/);
    expect(html).toContain(">DEMO<");
  });
  it("has the ghost logo linking home and the Live and Calls links", () => {
    const html = renderToStaticMarkup(createElement(SiteHeader));
    expect(html).toMatch(/<a[^>]*href="\/"[^>]*>[\s\S]*GHOSTLINE/);
    expect(html).toContain('href="/live"');
    expect(html).toContain('href="/calls"');
  });
  it("the dashboard layout shows Try a call and DEMO only when DEMO_MODE=true", () => {
    const render = () =>
      renderToStaticMarkup(DashboardLayout({ children: createElement("p", null, "x") }) as React.ReactElement);
    vi.stubEnv("DEMO_MODE", "true");
    expect(render()).toContain("Try a call");
    expect(render()).toContain(">DEMO<");
    vi.stubEnv("DEMO_MODE", "false");
    expect(render()).not.toContain("Try a call");
    expect(render()).not.toContain(">DEMO<");
  });
});
