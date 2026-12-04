import type { ReactNode } from "react";
import { isDemoMode } from "@/lib/demo-mode";
import { SiteHeader, type NavKey } from "./site-header";
import styles from "./app-shell.module.css";

/**
 * Page frame shared by Live, Calls, reports, Try a call and unlock: the redesign
 * header, then <main> (1200px, 36px 32px 64px, 28px gap). The "Try a call" link
 * and the DEMO tag appear on the judging deployment only.
 */
export function AppShell({ children, active }: { children: ReactNode; active?: NavKey | null }) {
  const demo = isDemoMode();
  return (
    <div className="gl">
      <SiteHeader active={active} showTryCall={demo} showDemo={demo} />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
