/**
 * lib/current-turn.ts
 *
 * processTurn() stores the caller's line BEFORE it calls engine(), so the
 * events engine() loads already end with the line it was handed. Scoring and
 * the AI prompt each add the latest line themselves, so the copy in the events
 * is dropped first. That way the line is sent once to scoring and once to the
 * AI (audit fix #16).
 *
 * When the last transcript is not that caller line (a caller that did not
 * store it first), the events are returned unchanged.
 */
import type { CallEventRow } from "@/lib/db";

export function withoutCurrentCallerTurn(events: CallEventRow[], speech: string): CallEventRow[] {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.type !== "transcript") continue;
    const isCaller = e.payload["speaker"] !== "system";
    const text = typeof e.payload["text"] === "string" ? e.payload["text"].trim() : null;
    if (isCaller && text === speech.trim()) {
      return [...events.slice(0, i), ...events.slice(i + 1)];
    }
    return events;
  }
  return events;
}
