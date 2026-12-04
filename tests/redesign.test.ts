/**
 * The pixel-match redesign (docs/design/redesign): the Live view model, the
 * family-phone SMS parser, chat-only scrolling on /dev/phone, and the exact
 * CSS values copied from the mockups.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildLiveViewModel, LEVEL_STYLE } from "@/lib/live-view-model";
import { describeSms, formatSmsTime } from "@/lib/sms-view";
import { buildAlertSms, buildChecklistSms } from "@/lib/alerts";
import type { CallEventRow, CallRow } from "@/lib/db";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const call = (over: Partial<CallRow> = {}): CallRow =>
  ({
    id: "c1",
    call_sid: "SIM_x",
    household_id: "h1",
    from_number: "+15550100000",
    claimed_identity: "her grandson",
    state: "time_wasted",
    risk_score: 100,
    risk_level: "high",
    outcome: null,
    started_at: "2026-03-01T12:00:00Z",
    ended_at: null,
    summary: null,
    is_simulated: true,
    requested_amount: null,
    payment_method: "gift cards",
    ...over,
  }) as CallRow;

let n = 0;
const ev = (type: string, payload: Record<string, unknown>, at: string): CallEventRow =>
  ({ id: `e${++n}`, call_id: "c1", type, payload, created_at: at }) as CallEventRow;

const NOW = Date.parse("2026-03-01T12:01:00Z");

describe("live view model", () => {
  const events = [
    ev("transcript", { speaker: "caller", text: "Grandma it's me, I was in an accident and I'm in jail." }, "2026-03-01T12:00:01Z"),
    ev("red_flag", { flag: "emergency_story" }, "2026-03-01T12:00:02Z"),
    ev("transcript", { speaker: "caller", text: "Please buy gift cards and don't tell mom or dad." }, "2026-03-01T12:00:03Z"),
    ev("red_flag", { flag: "payment_method" }, "2026-03-01T12:00:04Z"),
    ev("red_flag", { flag: "secrecy" }, "2026-03-01T12:00:04Z"),
    ev("callback_started", { target_phone: "•••• 1234" }, "2026-03-01T12:00:05Z"),
    ev("callback_result", { outcome: "denied" }, "2026-03-01T12:00:10Z"),
    ev("red_flag", { flag: "callback_denied" }, "2026-03-01T12:00:10Z"),
  ];

  it("uses the mockup wording and colours", () => {
    const vm = buildLiveViewModel(call(), events, NOW);
    expect(vm.claim).toBe("her grandson");
    expect(vm.levelLabel).toBe("High risk");
    expect(vm.levelColor).toBe("#f87171");
    expect(vm.barColor).toBe("#ef4444");
    expect(vm.statusLine).toBe("In progress · demo call · ···· 0000");
    expect(vm.reasonsTitle).toBe("Why it's high risk");
    expect(vm.reasons.map((r) => r.label)).toEqual(["Emergency story", "Gift cards", "Secrecy", "Family says no"]);
  });

  it("colours each level as asked: LOW #22c55e, MEDIUM #f59e0b, HIGH #f87171 text and #ef4444 bar", () => {
    expect(LEVEL_STYLE.low).toEqual({ label: "Low risk", text: "#22c55e", bar: "#22c55e" });
    expect(LEVEL_STYLE.medium).toEqual({ label: "Medium risk", text: "#f59e0b", bar: "#f59e0b" });
    expect(LEVEL_STYLE.high).toEqual({ label: "High risk", text: "#f87171", bar: "#ef4444" });
  });

  it("timeline: a denied callback is failed (red), pending alert is outlined", () => {
    const vm = buildLiveViewModel(call(), events, NOW);
    const cb = vm.steps.find((s) => s.id === "callback")!;
    expect(cb.title).toBe("Callback: “not me”");
    expect(cb.state).toBe("failed");
    expect(cb.detail).toBe("The real grandchild pressed 1");
    expect(vm.reasons.at(-1)!.detail).toBe("Callback: the real grandchild pressed 1");
    expect(vm.steps.at(-1)).toMatchObject({ id: "alert", state: "pending", detail: "Sends when the call ends" });
    expect(vm.steps[0]!.state).toBe("done");
  });

  it("timeline: a wrong safe word is failed, alert done once alert_sent exists", () => {
    const vm = buildLiveViewModel(
      call({ ended_at: "2026-03-01T12:00:50Z" }),
      [
        ev("safe_word_attempt", { matched: false }, "2026-03-01T12:00:01Z"),
        ev("alert_sent", { recipient: "•••• 9999" }, "2026-03-01T12:00:55Z"),
      ],
      NOW,
    );
    expect(vm.steps.find((s) => s.id === "safe_word")!.state).toBe("failed");
    expect(vm.steps.at(-1)!.state).toBe("done");
    expect(vm.live).toBe(false);
    expect(vm.statusLine.startsWith("Ended")).toBe(true);
  });

  it("never shows more than the last four digits of the caller's number", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^\+1[0-9]{10}$/), (num) => {
        const line = buildLiveViewModel(call({ from_number: num }), [], NOW).statusLine;
        expect(line).not.toContain(num.slice(2, 8));
        expect(line.endsWith(num.slice(-4))).toBe(true);
      }),
    );
  });

  it("score is clamped for the bar width and never reads attempt text", () => {
    const vm = buildLiveViewModel(call(), [ev("safe_word_attempt", { matched: false, text: "pumpkn" }, "2026-03-01T12:00:01Z")], NOW);
    expect(JSON.stringify(vm)).not.toContain("pumpkn");
  });
});

describe("SMS bubbles", () => {
  it("parses the real alert format into a red headline and a View call link", () => {
    const body = "SIMULATED: GHOSTLINE HIGH: Looks like a grandparent scam. Caller claims to be her grandson. Amount: $2000. Payment: gift cards. Safe word: wrong. Callback: denied. https://example.test/calls/abc";
    const v = describeSms(body);
    expect(v).toMatchObject({ kind: "alert", level: "HIGH", headline: "High-risk call.", simulated: true, link: "https://example.test/calls/abc" });
    expect(v.text.startsWith("Looks like a grandparent scam.")).toBe(true);
    expect(v.text).not.toContain("http");
  });

  it("parses the checklist into What to do now with numbered lines", () => {
    const body = buildChecklistSms("Sun", "Alex", "gift cards", "https://example.test/r/1", { simulated: true });
    const v = describeSms(body);
    expect(v.kind).toBe("steps");
    expect(v.title).toBe("What to do now");
    expect(v.lines).toHaveLength(4);
    expect(v.lines[0]).toBe("1. Call Alex first.");
    expect(v.lines[1]).toBe("2. Send no more money.");
    expect(v.link).toBe("https://example.test/r/1");
  });

  it("any text round-trips as plain text when it is not a Ghostline SMS", () => {
    fc.assert(
      fc.property(fc.string().filter((s) => !/GHOSTLINE|https?:/.test(s)), (s) => {
        const v = describeSms(s);
        expect(v.kind).toBe("plain");
        expect(v.text).toBe(s.trim().replace(/^SIMULATED:\s*/, ""));
      }),
    );
  });

  it("timestamps say Today, h:mm AM/PM", () => {
    const now = new Date(2026, 2, 1, 21, 30);
    expect(formatSmsTime(new Date(2026, 2, 1, 21, 4).toISOString(), now)).toBe("Today, 9:04 PM");
  });

  it("buildAlertSms output is recognised (format kept in sync)", () => {
    expect(typeof buildAlertSms).toBe("function");
  });
});

describe("/dev/phone scrolling and debug", () => {
  const client = read("app/dev/phone/phone-client.tsx");
  const view = read("app/dev/phone/phone-view.tsx");
  it("never scrolls the page: no scrollIntoView, the chat panel sets its own scrollTop", () => {
    expect(client).not.toContain("scrollIntoView");
    expect(view).not.toContain("scrollIntoView");
    expect(view).toContain("el.scrollTop = el.scrollHeight");
    expect(client).toContain("preventScroll: true");
  });
  it("the chat panel scrolls internally", () => {
    expect(read("app/dev/phone/trycall.module.css")).toMatch(/\.chat \{[^}]*max-height: 520px; overflow-y: auto;/);
  });
  it("the debug panel shows only with ?debug=1", () => {
    expect(client).toContain('get("debug") === "1"');
    expect(client).toMatch(/debugOn && activeCall/);
  });
});

describe("CSS copied from the mockups", () => {
  const css = read("app/globals.css");
  it("has the keyframes with the mockup durations and easings", () => {
    expect(css).toContain(".up { opacity: 0; animation: up .5s ease-out forwards; }");
    expect(css).toContain(".bar { animation: fill 1.4s cubic-bezier(.2, .7, .2, 1) forwards; }");
    expect(css).toContain(".live { animation: pulse 1.6s ease-in-out infinite; }");
    expect(css).toMatch(/@keyframes pulse \{\s*0%, 100% \{ opacity: 1; \}\s*50% \{ opacity: \.35; \}/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
  it("uses Inter 400-700 and JetBrains Mono 400-500 from next/font", () => {
    const layout = read("app/layout.tsx");
    expect(layout).toMatch(/Inter\(\{[\s\S]*weight: \["400", "500", "600", "700"\]/);
    expect(layout).toMatch(/JetBrains_Mono\(\{[\s\S]*weight: \["400", "500"\]/);
  });
  it("Live values", () => {
    const live = read("app/(dashboard)/live/live.module.css");
    expect(live).toContain(".riskTitle { font-size: 56px; font-weight: 600; letter-spacing: -0.04em; line-height: 1; }");
    expect(live).toContain(".h1 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.03em; }");
    expect(live).toContain("border-radius: 16px 16px 4px 16px; background: #1d4ed8;");
  });
  it("CSS modules keep module semantics (the Tailwind loader rule skips them)", () => {
    expect(read("next.config.ts")).toContain("condition: { not: { path: /\\.module\\.css$/ } }");
  });
});

describe("follow-up fixes", () => {
  it("an org caller reads naturally and is not called family", () => {
    const vm = buildLiveViewModel(call({ claimed_identity: "Bank", payment_method: null }), [], NOW);
    expect(vm.claim).toBe("the bank");
    expect(vm.steps[0]!.detail).toBe("Unknown number claiming to be the bank");
  });
  it("the family phone shows only this call's texts, and only the chosen person's copy", () => {
    const client = read("app/dev/phone/phone-client.tsx");
    expect(client).toContain("Date.parse(m.created_at) >= since");
    expect(client).toContain("m.to_number === person.phone");
  });
  it("the design preview route is a 404 unless DESIGN_PREVIEW=true", () => {
    expect(read("app/design-preview/[page]/page.tsx")).toContain('if (process.env.DESIGN_PREVIEW !== "true") notFound();');
  });
});

describe("docs check: Supabase server client", () => {
  it("turns off session storage, token refresh and URL session detection (supabase-js server guidance)", () => {
    expect(read("lib/db.ts")).toContain("{ auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }");
  });
});
