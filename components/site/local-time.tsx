"use client";

/**
 * A time shown in the viewer's own time zone.
 *
 * Client components still render on the server first, and the server runs in
 * UTC, so formatting during render showed UTC. This formats after the page
 * has loaded in the browser. Until then it shows nothing, so a UTC time never
 * flashes on screen. The ISO value stays in the <time> element for screen
 * readers and copying.
 *
 * The format is named, not passed as a function, so server components (the
 * fraud report) can use it too.
 *   start  "Today, 4:42 PM", "Tue, 9:15 AM"   (lib/format-start.ts)
 *   clock  "4:42:10 PM", for rows inside one call
 */
import { useEffect, useState } from "react";
import { formatClock, formatStart } from "@/lib/format-start";

const FORMATS = { start: formatStart, clock: formatClock } as const;

export function LocalTime({ iso, format = "start" }: { iso: string; format?: keyof typeof FORMATS }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setText(FORMATS[format](iso));
  }, [iso, format]);
  return <time dateTime={iso}>{text ?? ""}</time>;
}
