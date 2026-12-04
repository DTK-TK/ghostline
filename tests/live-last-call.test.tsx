/**
 * /live in the redesign (docs/design/redesign/Live.dc.html): a finished call is
 * shown with "Ended" in the status line, never a "No active call" box. The
 * RiskMeter (still used by /calls/[id]) keeps its big label and score.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const polled = vi.hoisted(() => ({
  state: {
    call: null as Record<string, unknown> | null,
    events: [] as unknown[],
    reportId: null,
    lastUpdated: new Date("2026-03-01T12:00:00Z"),
    reconnecting: false,
    stopped: null,
    follow: () => {},
  },
}));
vi.mock("@/lib/use-polled-call", () => ({ usePolledCall: () => polled.state }));
vi.mock("@/lib/use-now", () => ({ useNow: () => Date.parse("2026-03-01T12:00:05Z") }));

import { LiveCall } from "@/app/(dashboard)/live/live-call";
import { RiskMeter } from "@/app/(dashboard)/live/risk-meter";

const call = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  call_sid: "SIM_x",
  household_id: "h1",
  from_number: "+15550100000",
  claimed_identity: null,
  state: "completed",
  risk_score: 90,
  risk_level: "high",
  outcome: "time_wasted",
  started_at: "2026-03-01T11:58:00Z",
  ended_at: "2026-03-01T11:59:00Z",
  summary: null,
  is_simulated: true,
  requested_amount: null,
  payment_method: null,
  ...over,
});

const text = (html: string) => html.replace(/&#x27;/g, "'").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const render = () => renderToStaticMarkup(createElement(LiveCall));

beforeEach(() => {
  polled.state.call = null;
  polled.state.events = [];
});

describe("/live after a call has ended (redesign: Live.dc.html)", () => {
  beforeEach(() => {
    polled.state.call = call();
  });

  it("says the call ended in the status line, with no extra box", () => {
    const t = text(render());
    expect(t).toContain("Ended · demo call · ···· 0000");
    expect(t).not.toContain("No active call");
    expect(t).not.toContain("Showing the last call below");
    expect(t).not.toContain("DEBUG");
    expect(t).not.toContain("15550100000");
  });

  it("the status dot only pulses while a call is in progress", () => {
    expect(render()).not.toMatch(/class="live /);
    polled.state.call = call({ ended_at: null, state: "screening" });
    expect(render()).toMatch(/class="live /);
  });

  it("shows the result: claim, risk word in its colour, score, transcript and reasons", () => {
    const out = render();
    const t = text(out);
    expect(t).toContain("Live call");
    expect(t).toContain("The caller has not said who they are");
    expect(t).toContain("High risk");
    expect(out).toMatch(/color:#f87171[^>]*data-testid="risk-label"/);
    expect(t).toContain("90 / 100");
    expect(t).toContain("Transcript");
    expect(t).toContain("Why it's high risk");
    expect(t).toContain("Scammer time wasted");
  });

  it("keeps an accessible meter", () => {
    const out = render();
    expect(out).toContain('role="meter"');
    expect(out).toContain('aria-valuenow="90"');
    expect(out).toContain('aria-valuetext="High risk, score 90 of 100"');
  });
});

describe("/live during a call", () => {
  it("says In progress", () => {
    polled.state.call = call({ ended_at: null, state: "screening" });
    const t = text(render());
    expect(t).toContain("In progress · demo call");
    expect(render()).toContain('data-testid="risk-label"');
  });
});

describe("/live before any call", () => {
  it("keeps a plain waiting message", () => {
    const t = text(render());
    expect(t).toContain("Waiting for the next call");
    expect(t).not.toContain("No active call");
  });
});
describe("RiskMeter is big", () => {
  const html = (level: "low" | "medium" | "high", score: number) => renderToStaticMarkup(createElement(RiskMeter, { level, score }));
  const classOf = (out: string, testId: string) => new RegExp(`data-testid="${testId}"[^>]*class="([^"]*)"|class="([^"]*)"[^>]*data-testid="${testId}"`).exec(out)!.slice(1).find(Boolean)!;

  it("the HIGH or LOW label is at least 48px (text-5xl) and bold, in its risk colour", () => {
    const high = classOf(html("high", 90), "risk-label");
    expect(high).toContain("text-5xl");
    expect(high).toContain("font-bold");
    expect(high).toContain("text-red-500");
    const low = classOf(html("low", 5), "risk-label");
    expect(low).toContain("text-5xl");
    expect(low).toContain("text-green-500");
    expect(classOf(html("medium", 50), "risk-label")).toContain("text-amber-500");
  });

  it("the score is at least 30px (text-3xl)", () => {
    const cls = classOf(html("high", 90), "risk-score");
    expect(cls).toContain("text-3xl");
    expect(cls).toContain("font-semibold");
  });

  it("the words are still there, so colour is never the only signal", () => {
    expect(text(html("high", 90))).toContain("HIGH");
    expect(text(html("low", 5))).toContain("LOW");
    expect(text(html("medium", 50))).toContain("MEDIUM");
    expect(text(html("high", 90))).toContain("Score 90 / 100");
  });

  it("keeps the accessible meter", () => {
    const out = html("high", 90);
    expect(out).toContain('role="meter"');
    expect(out).toContain('aria-valuenow="90"');
    expect(out).toContain('aria-valuetext="HIGH risk, score 90 of 100"');
  });

  it("clamps the score it shows", () => {
    expect(text(html("high", 140))).toContain("Score 100 / 100");
    expect(text(html("low", -5))).toContain("Score 0 / 100");
  });
});

describe("source", () => {
  it("live-call.tsx has no No active call box and no debug panel", () => {
    const src = readFileSync(join(__dirname, "..", "app/(dashboard)/live/live-call.tsx"), "utf8");
    expect(src).not.toContain("Showing the last call below");
    expect(src).not.toContain("No active call");
  });
});