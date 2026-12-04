/**
 * lib/call-timeline.ts
 *
 * Pure: turns call events into plain-language timeline rows. Transcript lines
 * are left out (they have their own card). Safe word attempt text is never
 * read, only the `matched` flag. Numbers are expected to be masked already.
 */

import type { CallEventRow, CallOutcome } from "@/lib/db";
import { callbackText, stateText } from "@/lib/live-format";
import type { CallbackStatus } from "@/lib/live-status";

function toCallbackStatus(v: unknown): CallbackStatus {
  return v === "denied" || v === "confirmed" || v === "no_answer" ? v : "pending";
}

export interface TimelineRow {
  id: string;
  at: string;
  text: string;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function describe(e: CallEventRow): string | null {
  const p = e.payload;
  switch (e.type) {
    case "red_flag": {
      const flag = str(p["flag"]);
      return flag ? `Warning sign found: ${flag.replace(/_/g, " ")}` : null;
    }
    case "safe_word_attempt":
      return p["matched"] === true ? "Safe word given: correct" : "Safe word given: wrong";
    case "callback_started":
      return callbackText("calling", str(p["target_phone"]));
    case "callback_result":
      return callbackText(toCallbackStatus(p["outcome"]), null);
    case "state_change": {
      const to = str(p["to"]);
      return to ? stateText(to as Parameters<typeof stateText>[0]) : null;
    }
    case "alert_sent": {
      const to = str(p["recipient"]);
      const how = p["channel"] === "call" ? "phone call" : "text message";
      const where = to ? ` to ${to}` : "";
      // Audit fix #14: say what really happened. Rows without a status (older
      // calls) were written only after a send, so they read as sent.
      if (p["status"] === "failed") return `Alert could not be sent by ${how}${where}`;
      if (p["status"] === "sending") return `Sending alert by ${how}${where}`;
      return `Alert sent by ${how}${where}`;
    }
    default:
      return null;
  }
}

export function buildTimeline(events: CallEventRow[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const e of [...events].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    const text = describe(e);
    if (text) rows.push({ id: e.id, at: e.created_at, text });
  }
  return rows;
}

/**
 * Plain labels for call outcomes, shared by the Calls list, the call details
 * and anything else that shows an outcome. A call put through reads the same
 * whether the safe word (transferred) or a confirmed callback (connected) did it.
 * Display only: the stored outcome values do not change.
 */
const OUTCOME_LABEL: Record<CallOutcome | "message_taken", string> = {
  transferred: "Put through to Grandma",
  connected: "Put through to Grandma",
  time_wasted: "Scammer kept busy",
  abandoned: "Caller hung up",
  dropped: "Caller hung up",
  message_taken: "Message taken",
  ended: "Ended",
  blocked: "Call not connected",
  unknown: "Not recorded",
};
export function outcomeText(outcome: CallOutcome | null, ended: boolean): string {
  if (!outcome) return ended ? "Not recorded" : "Call in progress";
  return OUTCOME_LABEL[outcome] ?? "Not recorded";
}
/** Short outcome label for the Calls list. Never shows a raw stored value. */
export function outcomeLabel(outcome: string | null): string {
  if (!outcome) return "In progress";
  return (OUTCOME_LABEL as Record<string, string>)[outcome] ?? "Not recorded";
}
