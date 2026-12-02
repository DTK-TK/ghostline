/**
 * DEMO_MODE UI: the banner on every page (root layout) and the "Try a call" nav link.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/live" }));
vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "geist" }),
  Geist_Mono: () => ({ variable: "geist-mono" }),
}));
vi.mock("@/components/ui/toast", () => ({
  Toaster: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/app/globals.css", () => ({}));

import { DEMO_BANNER_TEXT } from "@/lib/demo-mode";
import { DemoBanner } from "@/components/demo-banner";
import { NavLinks } from "@/app/(dashboard)/nav-links";
import DashboardLayout from "@/app/(dashboard)/layout";
import RootLayout from "@/app/layout";

afterEach(() => vi.unstubAllEnvs());

const BANNER = "Demo mode: calls and texts are simulated in your browser.";

describe("banner", () => {
  it("has the exact text", () => {
    expect(DEMO_BANNER_TEXT).toBe(BANNER);
  });
  it("renders in demo mode", () => {
    vi.stubEnv("DEMO_MODE", "true");
    const html = renderToStaticMarkup(createElement(DemoBanner));
    expect(html).toContain(BANNER);
    expect(html).toContain('role="note"');
  });
  it.each(["", "false", "1"])("renders nothing when DEMO_MODE=%j", (v) => {
    vi.stubEnv("DEMO_MODE", v);
    expect(renderToStaticMarkup(createElement(DemoBanner))).toBe("");
  });
  it("is on every page because the root layout renders it, with the page content after it", () => {
    vi.stubEnv("DEMO_MODE", "true");
    const html = renderToStaticMarkup(
      (RootLayout as (p: { children: unknown }) => React.ReactElement)({ children: createElement("p", null, "PAGE") }),
    );
    expect(html).toContain(BANNER);
    expect(html.indexOf(BANNER)).toBeLessThan(html.indexOf("PAGE"));
  });
  it("is absent from the root layout outside demo mode", () => {
    vi.stubEnv("DEMO_MODE", "");
    const html = renderToStaticMarkup(
      (RootLayout as (p: { children: unknown }) => React.ReactElement)({ children: createElement("p", null, "PAGE") }),
    );
    expect(html).not.toContain("Demo mode");
  });
});

describe("Try a call link", () => {
  it("is not in the nav by default", () => {
    const html = renderToStaticMarkup(createElement(NavLinks));
    expect(html).not.toContain("Try a call");
    expect(html).not.toContain("/dev/phone");
  });
  it("links to /dev/phone when asked to show it", () => {
    const html = renderToStaticMarkup(createElement(NavLinks, { showTryCall: true }));
    expect(html).toMatch(/<a[^>]*href="\/dev\/phone"[^>]*>Try a call<\/a>/);
  });
  it("the dashboard layout shows it only when DEMO_MODE=true", () => {
    const render = () =>
      renderToStaticMarkup(DashboardLayout({ children: createElement("p", null, "x") }) as React.ReactElement);
    vi.stubEnv("DEMO_MODE", "true");
    expect(render()).toContain("Try a call");
    vi.stubEnv("DEMO_MODE", "false");
    expect(render()).not.toContain("Try a call");
  });
});