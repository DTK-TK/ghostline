/**
 * Client-safe (no server imports). A call time in the viewer's own time zone,
 * the way a phone shows it:
 *   today            "Today, 4:42 PM"
 *   yesterday        "Yesterday, 9:15 AM"
 *   this past week   "Tue, 9:15 AM"
 *   older            "Nov 28, 9:15 AM" (with the year if it is not this year)
 * Never a time zone name and never UTC: it is called in the browser (see
 * components/site/local-time.tsx), so the zone is the viewer's.
 */
const DAY_MS = 86_400_000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function formatStart(iso: string, locale = "en-US", now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(d);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / DAY_MS);
  let day: string;
  if (days === 0) day = "Today";
  else if (days === 1) day = "Yesterday";
  else if (days > 1 && days < 7) day = new Intl.DateTimeFormat(locale, { weekday: "short" }).format(d);
  else
    day = new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
      ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
    }).format(d);
  return `${day}, ${time}`;
}

/** Time of day only, for rows inside one call: "4:42:10 PM". */
export function formatClock(iso: string, locale = "en-US"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(d);
}
