"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GhostMark } from "./ghost-mark";
import styles from "./site-header.module.css";

export type NavKey = "live" | "calls" | "try";

function fromPath(pathname: string): NavKey | null {
  if (pathname === "/live" || pathname.startsWith("/live/")) return "live";
  if (pathname === "/calls" || pathname.startsWith("/calls/") || pathname.startsWith("/reports/")) return "calls";
  if (pathname.startsWith("/dev/phone")) return "try";
  return null;
}

/**
 * The header on every app page (Live, Calls, reports, Try a call, unlock).
 * `showTryCall` and `showDemo` are true on the judging deployment only (DEMO_MODE),
 * decided by the server. `active` overrides the page detected from the URL, so a
 * preview at another URL can still show a given page as current.
 */
export function SiteHeader({
  active,
  showTryCall = false,
  showDemo = false,
}: {
  active?: NavKey | null;
  showTryCall?: boolean;
  showDemo?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const current = active !== undefined ? active : fromPath(pathname);
  const item = (key: NavKey, href: string, label: string) => (
    <Link
      href={href}
      className={current === key ? styles.current : styles.link}
      aria-current={current === key ? "page" : undefined}
    >
      {label}
    </Link>
  );
  return (
    <header className={`gl-exact ${styles.header}`}>
      <div className={styles.inner}>
        <Link href="/" className={styles.logo}>
          <GhostMark size={26} />
          <span className={styles.logoText}>GHOSTLINE</span>
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          {item("live", "/live", "Live")}
          {item("calls", "/calls", "Calls")}
          {showTryCall ? item("try", "/dev/phone", "Try a call") : null}
          {showDemo ? <span className={styles.demo}>DEMO</span> : null}
        </nav>
      </div>
    </header>
  );
}
