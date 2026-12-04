/**
 * lib/sms-view.ts
 *
 * Pure parser: an alert or checklist SMS body (built in lib/alerts.ts) ->
 * pieces the family-phone bubble can style. Unknown bodies stay plain text.
 */

export type SmsLevel = "HIGH" | "MEDIUM" | "LOW";

export interface SmsView {
  kind: "alert" | "steps" | "message" | "plain";
  simulated: boolean;
  /** Bold lead-in: "High-risk call." for alerts, "Message for Grandma." for a relayed message. */
  headline: string | null;
  level: SmsLevel | null;
  /** Alert: the sentence text. Plain: the whole body. */
  text: string;
  /** Checklist title ("What to do now") and numbered lines. */
  title: string | null;
  lines: string[];
  link: string | null;
}

const LEVELS: Record<SmsLevel, string> = {
  HIGH: "High-risk call.",
  MEDIUM: "Medium-risk call.",
  LOW: "Low-risk call.",
};

export function describeSms(body: string): SmsView {
  let rest = body.trim();
  const simulated = /^SIMULATED:\s*/.test(rest);
  rest = rest.replace(/^SIMULATED:\s*/, "");

  let link: string | null = null;
  const m = rest.match(/\s+(https?:\/\/\S+)$/);
  if (m) {
    link = m[1]!;
    rest = rest.slice(0, m.index).trim();
  }

  const base = { simulated, headline: null, level: null, title: null, lines: [] as string[], link };

  const alert = rest.match(/^GHOSTLINE (HIGH|MEDIUM|LOW):\s*([\s\S]*)$/);
  if (alert) {
    const level = alert[1] as SmsLevel;
    return { ...base, kind: "alert", level, headline: LEVELS[level], text: alert[2]!.trim() };
  }

  // A relayed message (lib/alerts.ts buildMessageSms): a normal text, not an alert.
  const msg = rest.match(/^GHOSTLINE MESSAGE for Grandma from ([\s\S]*)$/);
  if (msg) {
    const level = /Risk: MEDIUM\.?$/.test(msg[1]!) ? "MEDIUM" : "LOW";
    return { ...base, kind: "message", level, headline: "Message for Grandma.", text: `From ${msg[1]!.trim()}` };
  }

  const steps = rest.match(/^GHOSTLINE STEPS(?:\s*\(.*?\))?:\s*([\s\S]*)$/);
  if (steps) {
    const lines = steps[1]!
      .split(/\s+(?=\d\)\s)/)
      .map((l) => l.replace(/^(\d)\)\s*/, "$1. ").trim())
      .filter(Boolean);
    return { ...base, kind: "steps", title: "What to do now", lines, text: "" };
  }

  return { ...base, kind: "plain", text: rest };
}

/** "Today 9:04 PM" for today, else the short date and time. */
export function formatSmsTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? `Today ${time}` : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} ${time}`;
}
