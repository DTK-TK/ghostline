/**
 * lib/calls-summary.ts
 *
 * Pure and client-safe: the "Grandma's calls this week" summary on /calls,
 * computed from the rows the Calls page already loads. No I/O, no clock:
 * `now` is passed in. Display only: nothing here changes stored data.
 */
import type { CallListRow } from "@/lib/calls-list";
import type { CallEventRow } from "@/lib/db";
import { displaySeconds } from "@/lib/time-waster";
import { claimPhrase } from "@/lib/live-view-model";
import { formatStart } from "@/lib/format-start";

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface WeekSummary {
  /** Calls screened in the last 7 days. */
  total: number;
  /** HIGH calls. */
  scams: number;
  /** Scammer time wasted, all calls, in seconds. */
  wastedSeconds: number;
  /** LOW or MEDIUM calls that ended with a message taken. */
  messages: number;
  /** Calls put through: by the safe word (transferred) or a confirmed callback (connected). */
  putThrough: number;
  /** The newest HIGH call, or null. */
  latestScam: CallListRow | null;
}

/** Rows that started in the 7 days before `now` (rows arrive newest first). */
export function weekRows(rows: readonly CallListRow[], now: number): CallListRow[] {
  return rows.filter((r) => {
    const t = Date.parse(r.startedAt);
    return !Number.isNaN(t) && t > now - WEEK_MS && t <= now + 60_000;
  });
}

/** True when an older page could still hold calls from this week. */
export function needsOlderPage(rows: readonly CallListRow[], nextCursor: string | null, now: number): boolean {
  if (!nextCursor) return false;
  const oldest = rows[rows.length - 1];
  return Boolean(oldest) && Date.parse(oldest!.startedAt) > now - WEEK_MS;
}

export function summarize(rows: readonly CallListRow[], now: number): WeekSummary {
  const week = weekRows(rows, now);
  const scams = week.filter((r) => r.level === "high");
  return {
    total: week.length,
    scams: scams.length,
    wastedSeconds: week.reduce((sum, r) => sum + (r.timeWasted ? displaySeconds(r.timeWasted, now) : 0), 0),
    messages: week.filter(
      (r) => (r.level === "low" || r.level === "medium") && (r.outcome === "ended" || r.outcome === "message_taken"),
    ).length,
    putThrough: week.filter((r) => r.outcome === "transferred" || r.outcome === "connected").length,
    latestScam: scams.reduce<CallListRow | null>(
      (best, r) => (!best || Date.parse(r.startedAt) > Date.parse(best.startedAt) ? r : best),
      null,
    ),
  };
}

/** "45 sec" under a minute, else whole minutes: { value: 12, unit: "min" }. */
export function wastedParts(seconds: number): { value: number; unit: "sec" | "min" } {
  const s = Math.max(0, Math.round(seconds));
  return s > 0 && s < 60 ? { value: s, unit: "sec" } : { value: Math.round(s / 60), unit: "min" };
}

/** A family member for naming who answered the callback (last 4 digits only, never a full number). */
export interface MemberHint {
  first: string;
  last4: string;
}

const HIM = new Set(["grandson", "son"]);
const HER = new Set(["granddaughter", "daughter"]);

/** Caller-derived text kept short and plain for the sentence. */
function plain(text: string | null | undefined, max = 40): string | null {
  const t = (text ?? "").replace(/[^\p{L}\p{N}$.,' -]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

const digits = (v: unknown): string => (typeof v === "string" ? v.replace(/\D/g, "") : "");

/**
 * One plain-English sentence about a scam call, for example:
 * "Today, 4:42 PM: someone pretending to be her grandson asked for gift cards.
 * Alex confirmed it wasn't him."
 * `detail` is the call and its public events from the existing /api/live
 * response; without it the sentence uses the list row alone.
 */
export function scamSentence(args: {
  row: CallListRow;
  detail?: { paymentMethod: string | null; amount: string | null; events: readonly Pick<CallEventRow, "type" | "payload">[] } | null;
  members?: readonly MemberHint[];
  now: Date;
}): string {
  const { row, detail, members = [], now } = args;
  const when = formatStart(row.startedAt, "en-US", now);
  const who = claimPhrase(row.claimedIdentity, row.claimedIdentity ?? "Unknown caller");
  const opener = who && who !== "family" ? `someone pretending to be ${who}` : who === "family" ? "someone pretending to be family" : "a caller";

  const payment = plain(detail?.paymentMethod);
  const amount = plain(detail?.amount, 20);
  const ask = payment
    ? `asked for ${payment}`
    : amount
      ? `asked for ${amount}`
      : row.scamType && row.scamType !== "suspicious call"
        ? `tried a ${row.scamType}`
        : "was flagged as a scam";

  const events = detail?.events ?? [];
  const denied = events.some((e) => e.type === "callback_result" && e.payload["outcome"] === "denied");
  let second = "";
  if (denied) {
    const started = [...events].reverse().find((e) => e.type === "callback_started");
    const last4 = digits(started?.payload["target_phone"]).slice(-4);
    const name = (last4 && members.find((m) => m.last4 === last4)?.first) || "The family";
    const id = (row.claimedIdentity ?? "").toLowerCase();
    const pronoun = HIM.has(id) ? "him" : HER.has(id) ? "her" : "them";
    second = ` ${name} confirmed it wasn't ${pronoun}.`;
  } else if (row.timeWasted && displaySeconds(row.timeWasted, now.getTime()) >= 30) {
    const w = wastedParts(displaySeconds(row.timeWasted, now.getTime()));
    second = row.timeWasted.running
      ? ` Grandma is keeping them on the line: ${w.value} ${w.unit} so far.`
      : ` Grandma kept them on the line for ${w.value} ${w.unit}.`;
  } else {
    second = " Ghostline did not put the call through.";
  }
  return `${when}: ${opener} ${ask}.${second}`;
}
