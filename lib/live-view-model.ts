/**
 * lib/live-view-model.ts
 *
 * Pure builder: call + events + clock -> everything the redesigned Live page
 * shows. No I/O. Safe word attempt text is never read (deriveLiveStatus only
 * reads the matched flag).
 */
import type { CallEventRow, CallRow } from "@/lib/db";
import { deriveLiveStatus, type LiveLevel, type LiveStatus } from "@/lib/live-status";
import { displaySeconds, formatMmSs, MAX_SECONDS } from "@/lib/time-waster";
import { maskNumber } from "@/lib/live-public";
import { safeClaimedIdentity } from "@/lib/claimed-identity";

export type StepState = "done" | "failed" | "current" | "pending";

export interface LiveStep {
  id: string;
  title: string;
  detail: string;
  state: StepState;
}

export interface LiveReason {
  id: string;
  label: string;
  detail: string;
}

export interface LiveViewModel {
  /** Who the caller says they are, or null when they have not said. */
  claim: string | null;
  level: LiveLevel;
  levelLabel: string;
  /** Text colour for the level word. */
  levelColor: string;
  /** Bar fill colour. */
  barColor: string;
  score: number;
  timeWasted: string;
  steps: LiveStep[];
  lines: { id: string; speaker: "caller" | "ghostline"; text: string }[];
  reasons: LiveReason[];
  reasonsTitle: string;
  statusLine: string;
  /** True while the call is not over: the red dot pulses. */
  live: boolean;
  simulated: boolean;
}

export const LEVEL_STYLE: Record<LiveLevel, { label: string; text: string; bar: string }> = {
  low: { label: "Low risk", text: "#22c55e", bar: "#22c55e" },
  medium: { label: "Medium risk", text: "#f59e0b", bar: "#f59e0b" },
  high: { label: "High risk", text: "#f87171", bar: "#ef4444" },
};

/** Short labels in the mockup's wording. */
const SHORT_LABELS: Record<string, string> = {
  emergency_story: "Emergency story",
  callback_denied: "Family says no",
  secrecy: "Secrecy",
  urgency: "Pressure to act now",
  safe_word_fail: "Safe word",
};

function reasonFor(flag: LiveStatus["flags"][number], who: string): LiveReason {
  let label = SHORT_LABELS[flag.id] ?? flag.label;
  if (flag.id === "payment_method" && /gift/i.test(flag.quote)) label = "Gift cards";
  let detail = flag.quote ? `\u201C${flag.quote}\u201D` : "";
  if (flag.id === "callback_denied") detail = `Callback: the real ${who} pressed 1`;
  if (flag.id === "safe_word_fail") detail = "Wrong or refused";
  return { id: flag.id, label, detail };
}

export function buildSteps(status: LiveStatus, alerts: number, now: number, who = "family member", claim: string | null = null): LiveStep[] {
  const steps: LiveStep[] = [];
  const familyClaim = claim === "family" || (claim !== null && /^her /.test(claim)) || status.callerLabel === "Claims to be family";
  steps.push({
    id: "screened",
    title: "Screened",
    detail: familyClaim ? "Unknown number claiming to be family" : claim ? `Unknown number claiming to be ${claim}` : "Unknown number",
    state: "done",
  });

  const sw = status.safeWord;
  // Put through, by a confirmed callback (connected) or the safe word (verified):
  // both read the same. After a confirmed callback the safe word was not needed.
  const putThrough = status.state === "connected" || status.state === "verified" || status.state === "transferring";
  const byCallback = status.state === "connected";
  const skipSafeWord = byCallback && sw !== "passed" && sw !== "failed";
  steps.push({
    id: "safe_word",
    title: skipSafeWord ? "Safe word" : "Safe word asked",
    detail: skipSafeWord
      ? "Not needed: the family confirmed"
      : sw === "passed" ? "Correct answer" : sw === "failed" ? "Wrong or refused" : sw === "asked" ? "Waiting for an answer" : "Not asked yet",
    state: skipSafeWord ? "done" : sw === "failed" ? "failed" : sw === "passed" ? "done" : sw === "asked" ? "current" : "pending",
  });

  const cb = status.callback;
  if (cb !== "not_initiated") {
    steps.push({
      id: "callback",
      title:
        cb === "denied" ? "Callback: \u201Cnot me\u201D" : cb === "confirmed" ? "Callback: confirmed" : cb === "no_answer" ? "Callback: no answer" : "Calling the family member",
      detail:
        cb === "denied"
          ? `The real ${who} pressed 1`
          : cb === "confirmed"
            ? `The real ${who} pressed 2: it's really them`
            : cb === "no_answer"
              ? "Nobody picked up"
              : "Waiting for a reply",
      state: cb === "denied" ? "failed" : cb === "calling" || cb === "pending" ? "current" : "done",
    });
  }

  if (status.timeWasted) {
    const running = status.timeWasted.running;
    steps.push({
      id: "stall",
      title: running ? "Grandma is stalling" : "Grandma stalled the caller",
      detail: running ? `Ends politely at ${Math.floor(MAX_SECONDS / 60)}:00` : "Ended politely",
      state: running ? "current" : "done",
    });
  }

  if (putThrough) {
    steps.push({ id: "connected", title: "Connected", detail: "Put through to Grandma", state: "done" });
  }
  steps.push({
    id: "alert",
    title: "Family alert",
    detail: putThrough
      ? byCallback
        ? "Not needed: the family confirmed"
        : "Not needed: safe word correct"
      : alerts > 0
        ? "Sent to the family"
        : "Sends when the call ends",
    state: putThrough || alerts > 0 ? "done" : "pending",
  });
  void now;
  return steps;
}

const RELATIONS = new Set(["grandson", "granddaughter", "grandchild", "son", "daughter", "child"]);
const ORGS: Record<string, string> = {
  "CRA agent": "a CRA agent",
  "Police officer": "a police officer",
  "Bank agent": "a bank agent",
  "Service Canada agent": "a Service Canada agent",
};

/** "her grandson", "a CRA agent", "family", a clean name, or null when unknown. */
export function claimPhrase(claimed: string | null, callerLabel: string): string | null {
  const id = safeClaimedIdentity(claimed?.replace(/^(?:her|your|my)\s+/i, "") ?? null);
  if (id && RELATIONS.has(id)) return `her ${id}`;
  if (id && ORGS[id]) return ORGS[id]!;
  if (id === "family member") return "family";
  const org = (claimed ?? callerLabel).trim().toLowerCase().replace(/^the\s+/, "");
  if (org === "bank") return "the bank";
  if (org === "cra") return "the CRA";
  if (org === "police") return "the police";
  if (callerLabel === "Unknown caller") return null;
  if (callerLabel === "Claims to be family") return "family";
  return callerLabel;
}
export function buildLiveViewModel(call: CallRow, events: CallEventRow[], now: number): LiveViewModel {
  const status = deriveLiveStatus(call, events, now);
  const style = LEVEL_STYLE[status.level];
  const alerts = events.filter((e) => e.type === "alert_sent").length;
  const claim = claimPhrase(call.claimed_identity, status.callerLabel);
  const who = claim && /grand/.test(claim) ? "grandchild" : "family member";
  // Masked again here (the route already masks): never more than the last four digits.
  const digits = maskNumber(call.from_number).replace(/\u2022/g, "\u00B7");
  const ended = Boolean(call.ended_at);
  return {
    claim,
    level: status.level,
    levelLabel: style.label,
    levelColor: style.text,
    barColor: style.bar,
    score: status.score,
    timeWasted: formatMmSs(status.timeWasted ? displaySeconds(status.timeWasted, now) : 0),
    steps: buildSteps(status, alerts, now, who, claim),
    lines: status.transcript.map((l) => ({ id: l.id, speaker: l.speaker, text: l.text })),
    reasons: status.flags.map((f) => reasonFor(f, who)),
    reasonsTitle: `Why it's ${status.level} risk`,
    statusLine: `${ended ? "Ended" : "In progress"}${status.simulated ? " \u00B7 demo call" : ""} \u00B7 ${digits}`,
    live: !ended,
    simulated: status.simulated,
  };
}
