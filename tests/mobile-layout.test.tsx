/**
 * Phone layout (375px) and the site-wide time format. Layout is CSS, checked
 * here by its rules; the screenshots at 375, 768 and 1440px are the visual
 * check. Every phone rule sits inside a max-width media query, so the
 * desktop layout (1024px and up) cannot change.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { formatStart, formatClock } from "@/lib/format-start";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("times read like a phone, in the viewer's zone", () => {
  // Local dates, so the test holds in any time zone.
  const now = new Date(2026, 11, 4, 17, 0); // Fri Dec 4 2026, 5:00 PM
  const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString();
  it.each([
    [at(4, 16, 42), "Today, 4:42 PM"],
    [at(3, 9, 15), "Yesterday, 9:15 AM"],
    [at(1, 9, 15), "Tue, 9:15 AM"],
    [at(20, 9, 15).replace("2026-12-20", "2026-11-20"), "Nov 20, 9:15 AM"],
  ])("%s -> %s", (iso, want) => {
    expect(formatStart(iso, "en-US", now)).toBe(want);
  });
  it("adds the year for another year, and never a zone name", () => {
    const s = formatStart(new Date(2025, 5, 1, 8, 5).toISOString(), "en-US", now);
    expect(s).toBe("Jun 1, 2025, 8:05 AM");
    expect(s).not.toMatch(/UTC|GMT/);
  });
  it("timeline rows show the time of day", () => {
    expect(formatClock(new Date(2026, 11, 4, 16, 42, 10).toISOString())).toBe("4:42:10 PM");
  });
});

/** The CSS after the first phone media query: desktop rules come before it. */
function phoneRules(css: string): string {
  const i = css.search(/@media \(max-width: 767px\)/);
  expect(i, "has a phone media query").toBeGreaterThan(0);
  return css.slice(i);
}

describe("phone rules exist and are scoped to phones", () => {
  it("shell and header: 16px padding, links scroll sideways, 44px tap targets, DEMO hidden under 640px", () => {
    expect(phoneRules(read("components/site/app-shell.module.css"))).toContain("padding: 24px 16px 48px");
    const h = read("components/site/site-header.module.css");
    expect(phoneRules(h)).toMatch(/\.nav \{[^}]*overflow-x: auto/);
    expect(phoneRules(h)).toMatch(/min-height: 44px/);
    expect(h).toMatch(/@media \(max-width: 639px\) \{\s*\.demo \{ display: none; \}/);
  });
  it("landing: clamp() headline, full-width CTA, call log without time or label under 640px, one-column checks", () => {
    const css = read("components/landing/landing.module.css");
    expect(css).toContain("font-size: clamp(36px, 11vw, 72px)");
    expect(phoneRules(css)).toMatch(/\.ctaRow \{[^}]*flex-direction: column/);
    const small = css.slice(css.search(/@media \(max-width: 639px\)/));
    expect(small).toMatch(/\.previewBarRight \{ display: none; \}/);
    expect(small).toMatch(/\.logTime \{ display: none; \}/);
    expect(small).toMatch(/\.steps \{ grid-template-columns: 1fr; gap: 16px; \}/);
    // The desktop headline is still the mockup's 72px.
    expect(css).toMatch(/\.title \{[^}]*font-size: 72px/);
  });
  it("live: stacked full-width controls and a 40px risk label", () => {
    const css = phoneRules(read("app/(dashboard)/live/live.module.css"));
    expect(css).toMatch(/\.controls \{ flex-direction: column/);
    expect(css).toMatch(/\.select, \.button \{ width: 100%; \}/);
    expect(css).toMatch(/\.riskTitle \{ font-size: 40px; \}/);
  });
  it("try a call: sticky message box, stacked callback buttons, pill hidden on desktop", () => {
    const css = read("app/dev/phone/trycall.module.css");
    expect(phoneRules(css)).toMatch(/\.inputRow \{[^}]*position: sticky;[^}]*bottom: 0/);
    expect(phoneRules(css)).toMatch(/\.cbRow \{ flex-direction: column; \}/);
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\s*\.newPill \{ display: none; \}/);
  });
  it("calls: cards under 768px only, table from 768px", () => {
    const css = read("app/(dashboard)/calls/calls.module.css");
    expect(css).toMatch(/@media \(min-width: 768px\) \{\s*\.cards \{ display: none; \}/);
    expect(css).toMatch(/\.card \{[^}]*padding: 16px;[^}]*border-radius: 12px;[^}]*border: 1px solid #262626;[^}]*background: #111;/);
    expect(read("app/(dashboard)/calls/calls-table.tsx")).toContain('<div className="hidden md:block">');
  });
});

describe("try a call: the new-alert pill", () => {
  const view = read("app/dev/phone/phone-view.tsx");
  it("says whose phone, and only scrolls when tapped", () => {
    expect(view).toContain("New alert on {p.alertName ? `${p.alertName}'s` : \"the family\"} phone \u2193");
    expect(view).toMatch(/onClick=\{goToAlert\}/);
    expect(view).not.toContain("scrollIntoView");
  });
  it("is driven by this call's newest card", () => {
    expect(read("app/dev/phone/phone-client.tsx")).toContain("latestAlertId={since !== null ? (shown[shown.length - 1]?.id ?? null) : null}");
  });
});

describe("wording", () => {
  it("report: local time, no UTC, Demo call banner", () => {
    const page = read("app/reports/[id]/page.tsx");
    expect(page).not.toMatch(/\(UTC\)|formatReportTime\(/);
    expect(page).toContain("<LocalTime iso={data.date_time} />");
    expect(page).toContain("Demo call: this report comes from a test call.");
  });
});
