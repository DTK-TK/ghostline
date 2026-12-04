"use client";

/**
 * A time shown in the viewer's own time zone.
 *
 * Client components still render on the server first, and the server runs in
 * UTC, so formatting during render showed UTC. This formats after the page
 * has loaded in the browser. Until then it shows nothing, so a UTC time never
 * flashes on screen. The ISO value stays in the <time> element for screen
 * readers and copying.
 */
import { useEffect, useState } from "react";

export function LocalTime({ iso, format }: { iso: string; format: (iso: string) => string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    setText(format(iso));
  }, [iso, format]);
  return <time dateTime={iso}>{text ?? ""}</time>;
}
