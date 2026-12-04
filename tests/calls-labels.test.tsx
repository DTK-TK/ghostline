/**
 * Calls and Live display: plain outcome labels instead of stored values, the
 * "Demo call" badge, and clock times formatted in the browser (the viewer's
 * time zone), never during the server render (which runs in UTC).
 */
import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { outcomeLabel, outcomeText } from "@/lib/call-timeline";
import { stateText } from "@/lib/live-format";
import { LocalTime } from "@/components/site/local-time";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("outcome labels", () => {
  it.each([
    ["time_wasted", "Scammer kept busy"],
    ["abandoned", "Caller hung up"],
    ["connected", "Put through to Grandma"],
    ["transferred", "Put through to Grandma"],
    ["message_taken", "Message taken"],
    ["ended", "Ended"],
  ])("%s reads %s, in the list and the details", (value, label) => {
    expect(outcomeLabel(value)).toBe(label);
    if (value !== "message_taken") expect(outcomeText(value as never, true)).toBe(label);
  });

  it("a verified call (put through by the safe word) reads the same as a connected one", () => {
    expect(stateText("verified")).toBe("Put through to Grandma");
    expect(stateText("connected")).toBe("Put through to Grandma");
  });

  it("never shows a raw stored value, even an unexpected one", () => {
    for (const v of ["blocked", "dropped", "unknown", "something_new"]) {
      expect(outcomeLabel(v)).not.toMatch(/_|^[a-z]+$/);
    }
    expect(outcomeLabel(null)).toBe("In progress");
  });
});

describe("Demo call badge", () => {
  it.each(["app/(dashboard)/calls/calls-table.tsx", "app/(dashboard)/calls/[id]/call-details.tsx"])("%s says Demo call, not SIMULATED", (f) => {
    const src = read(f);
    expect(src).toContain("Demo call");
    expect(src).not.toMatch(/^\s*SIMULATED\s*$/m);
  });
});

describe("times in the viewer's time zone", () => {
  it("LocalTime renders nothing on the server, so a UTC time never shows", () => {
    const html = renderToStaticMarkup(
      createElement(LocalTime, { iso: "2026-12-04T15:30:00.000Z" }),
    );
    expect(html).toBe('<time dateTime="2026-12-04T15:30:00.000Z"></time>');
  });

  it("the Calls pages format clock times only through LocalTime", () => {
    const table = read("app/(dashboard)/calls/calls-table.tsx");
    const details = read("app/(dashboard)/calls/[id]/call-details.tsx");
    expect(table).toContain("<LocalTime iso={r.startedAt} />");
    expect(details).toContain("<LocalTime iso={call.started_at} />");
    expect(details).toContain('<LocalTime iso={t.at} format="clock" />');
    // A server component (the fraud report) cannot pass a function to a client one.
    for (const f of ["app/reports/[id]/page.tsx", "app/(dashboard)/calls/calls-table.tsx", "app/(dashboard)/calls/[id]/call-details.tsx"]) {
      expect(read(f), f).not.toMatch(/<LocalTime[^>]*format=\{/);
    }
    expect(table).not.toMatch(/\{formatStart\(/);
    expect(details).not.toMatch(/\{formatStart\(|\{new Date\([^)]*\)\.toLocale/);
  });
});
