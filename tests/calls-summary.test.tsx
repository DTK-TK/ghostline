/**
 * "Grandma's calls this week" on /calls: the numbers, the latest-scam sentence,
 * the empty and loading states, and the styling rules from the brief.
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { needsOlderPage, scamSentence, summarize, wastedParts, weekRows, WEEK_MS } from "@/lib/calls-summary";
import type { CallListRow } from "@/lib/calls-list";
import { CallsSummary } from "@/app/(dashboard)/calls/calls-summary";

const NOW = new Date(2026, 11, 4, 17, 0).getTime(); // Fri Dec 4, 5:00 PM local
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();
let n = 0;
const row = (over: Partial<CallListRow>): CallListRow => ({
  id: `c${++n}`,
  startedAt: hoursAgo(1),
  from: "•••• 9999",
  claimedIdentity: null,
  level: "low",
  score: 0,
  outcome: "ended",
  simulated: true,
  reportId: null,
  timeWasted: null,
  scamType: null,
  ...over,
});
const wasted = (seconds: number) => ({ startedAt: hoursAgo(2), endedAt: hoursAgo(1), seconds, running: false });

describe("the week's numbers", () => {
  const rows = [
    row({ level: "high", outcome: "time_wasted", timeWasted: wasted(300), startedAt: hoursAgo(1), reportId: "r1", claimedIdentity: "grandson" }),
    row({ level: "high", outcome: "blocked", timeWasted: wasted(420), startedAt: hoursAgo(30) }),
    row({ level: "low", outcome: "ended" }),
    row({ level: "medium", outcome: "ended" }),
    row({ level: "medium", outcome: "dropped" }), // hung up, no message
    row({ level: "low", outcome: "transferred" }), // safe word
    row({ level: "low", outcome: "connected" }), // confirmed callback
    row({ level: "high", outcome: "time_wasted", startedAt: new Date(NOW - WEEK_MS - 1000).toISOString() }), // 8 days ago
  ];
  const s = summarize(rows, NOW);
  it("counts only the last 7 days", () => {
    expect(s.total).toBe(7);
    expect(weekRows(rows, NOW)).toHaveLength(7);
  });
  it("Scams blocked = HIGH calls; Messages taken = LOW/MEDIUM ending with a message; Family put through = transferred or connected", () => {
    expect(s.scams).toBe(2);
    expect(s.messages).toBe(2);
    expect(s.putThrough).toBe(2);
  });
  it("adds up the time wasted and reads it like '12 min'", () => {
    expect(s.wastedSeconds).toBe(720);
    expect(wastedParts(s.wastedSeconds)).toEqual({ value: 12, unit: "min" });
    expect(wastedParts(45)).toEqual({ value: 45, unit: "sec" });
    expect(wastedParts(0)).toEqual({ value: 0, unit: "min" });
  });
  it("the latest scam is the newest HIGH call", () => {
    expect(s.latestScam?.reportId).toBe("r1");
  });
  it("reads an older page only while the oldest row is still inside the week", () => {
    expect(needsOlderPage([row({ startedAt: hoursAgo(100) })], "cursor", NOW)).toBe(true);
    expect(needsOlderPage([row({ startedAt: hoursAgo(200) })], "cursor", NOW)).toBe(false);
    expect(needsOlderPage([row({})], null, NOW)).toBe(false);
  });
});

describe("the latest-scam sentence", () => {
  const scam = row({ level: "high", claimedIdentity: "grandson", startedAt: new Date(2026, 11, 4, 16, 42).toISOString() });
  it("names the disguise, the ask and who answered the callback", () => {
    const text = scamSentence({
      row: scam,
      detail: {
        paymentMethod: "gift cards",
        amount: null,
        events: [
          { type: "callback_started", payload: { target_phone: "•••• 0101" } },
          { type: "callback_result", payload: { outcome: "denied" } },
        ],
      },
      members: [{ first: "Jordan", last4: "0102" }, { first: "Alex", last4: "0101" }],
      now: new Date(NOW),
    });
    expect(text).toBe("Today, 4:42 PM: someone pretending to be her grandson asked for gift cards. Alex confirmed it wasn't him.");
  });
  it("without a callback, says how long Grandma kept them busy; never UTC", () => {
    const text = scamSentence({ row: { ...scam, claimedIdentity: "CRA agent", timeWasted: wasted(180) }, detail: { paymentMethod: null, amount: "$2000", events: [] }, now: new Date(NOW) });
    expect(text).toBe("Today, 4:42 PM: someone pretending to be a CRA agent asked for $2000. Grandma kept them on the line for 3 min.");
    expect(text).not.toMatch(/UTC|GMT|Z\b/);
  });
  it("a call still going says so, and the catch-all scam type is not quoted", () => {
    const text = scamSentence({
      row: { ...scam, claimedIdentity: "RBC", scamType: "suspicious call", outcome: null, timeWasted: { startedAt: hoursAgo(1), endedAt: null, seconds: 0, running: true } },
      detail: { paymentMethod: null, amount: null, events: [] },
      now: new Date(NOW),
    });
    expect(text).toContain("someone pretending to be RBC was flagged as a scam.");
    // The running clock is capped at the time-waster limit plus grace (210 s), like /live.
    expect(text).toContain("Grandma is keeping them on the line: 4 min so far.");
    expect(text).not.toContain("suspicious call");
  });
  it("keeps caller-derived text plain and short", () => {
    const text = scamSentence({ row: scam, detail: { paymentMethod: "<b>gift cards</b> right now please or else something bad happens", amount: null, events: [] }, now: new Date(NOW) });
    expect(text).not.toContain("<");
    expect(text).toMatch(/asked for b gift cards b right now[^.]*….\s/);
    expect(text.split("asked for ")[1]!.split(".")[0]!.length).toBeLessThanOrEqual(40);
  });
});

describe("states", () => {
  const render = (props: Partial<Parameters<typeof CallsSummary>[0]>) =>
    renderToStaticMarkup(
      createElement(CallsSummary, {
        initial: { rows: [], nextCursor: null },
        household: "Sun",
        members: [],
        hint: { anyThisWeek: true, scamThisWeek: true },
        ...props,
      }),
    );
  it("has the title and subtitle", () => {
    const html = render({});
    expect(html).toContain("Grandma&#x27;s calls this week");
    expect(html).toContain("Last 7 days · Sun residence");
  });
  it("no calls this week: one quiet card, no zeros", () => {
    const html = render({ hint: { anyThisWeek: false, scamThisWeek: false } });
    expect(html).toContain("No calls screened this week. Ghostline is listening.");
    expect(html).not.toContain("Scams blocked");
  });
  it("while loading (the server render): grey placeholders the size of the cards, plus the latest-scam one when a scam is expected", () => {
    const html = render({});
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/skeleton/g)?.length).toBe(5);
    const noScam = render({ hint: { anyThisWeek: true, scamThisWeek: false } });
    expect(noScam.match(/skeleton/g)?.length).toBe(4);
  });
});

describe("styling matches the brief", () => {
  const css = readFileSync(join(__dirname, "..", "app/(dashboard)/calls/summary.module.css"), "utf8");
  it("cards: #111, 1px #262626, 12px radius, 20px padding, no shadow or gradient", () => {
    expect(css).toMatch(/\.card \{[^}]*padding: 20px;[^}]*border-radius: 12px;[^}]*border: 1px solid #262626;[^}]*background: #111;/);
    expect(css).not.toMatch(/box-shadow|gradient/);
  });
  it("grid 4 columns, 2x2 under 768px, 12px gap; 32px to the table", () => {
    expect(css).toMatch(/\.stats \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\); gap: 12px; \}/);
    expect(css).toMatch(/@media \(max-width: 767px\) \{\s*\.stats \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
    expect(css).toMatch(/padding-bottom: 16px;/);
  });
  it("type, colours, red left border, motion off when reduced", () => {
    expect(css).toMatch(/\.num \{[^}]*font-size: 32px;/);
    expect(css).toMatch(/\.label \{ font-size: 13px; color: #a3a3a3;/);
    expect(css).toMatch(/\.title \{[^}]*font-size: 20px; font-weight: 600; color: #fafafa;/);
    expect(css).toMatch(/\.latest \{ border-left: 3px solid #f87171;/);
    expect(css).toMatch(/animation-delay: calc\(var\(--i, 0\) \* 60ms\)/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.fade \{ animation: none; opacity: 1; \}/);
  });
});
