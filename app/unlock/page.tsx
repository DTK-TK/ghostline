import Link from "next/link";
import { safeNextPath, configuredPasscode } from "@/lib/dashboard-auth";
import { Input } from "@/components/ui/input";
import { AppShell } from "@/components/site/app-shell";
import s from "./unlock.module.css";
export const dynamic = "force-dynamic";
export default async function UnlockPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const { next, error } = await searchParams;
  const configured = configuredPasscode() !== null;
  const nextPath = safeNextPath(next);
  return (
    <AppShell active={null}>
      <div className={s.wrap}>
        <h1 className={s.h1}>Family dashboard</h1>
        <p data-testid="unlock-subtitle" className={s.lead}>
          Ghostline is an answering machine for seniors. It screens unknown phone calls, scores them for scams and
          alerts the family. Enter the family passcode to see the dashboard.
        </p>
        {!configured ? (
          <p role="alert">The dashboard passcode is not set up on this server, so access is closed.</p>
        ) : (
          <form method="post" action="/api/unlock" className={s.form}>
            <input type="hidden" name="next" value={nextPath} />
            <label htmlFor="passcode" className={s.label}>
              Family passcode
            </label>
            {/* The shadcn Input keeps its 3:1 border (the mockup's #262626 would be about 1.4:1). */}
            <Input id="passcode" name="passcode" type="password" autoComplete="current-password" required autoFocus className="h-11 text-base" />
            {error === "wrong" && (
              <p role="alert" className={s.error}>
                That passcode is not right. Please try again.
              </p>
            )}
            <button type="submit" className={s.button}>
              Open dashboard
            </button>
          </form>
        )}
        <Link href="/" className={s.back}>
          Back to home
        </Link>
      </div>
    </AppShell>
  );
}