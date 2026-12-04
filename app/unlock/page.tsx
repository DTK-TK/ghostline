import Link from "next/link";
import { CassetteTape } from "lucide-react";
import { safeNextPath, configuredPasscode } from "@/lib/dashboard-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-5 p-6">
      <div className="space-y-2">
        <h1 className="flex items-center gap-2 font-mono text-2xl font-bold tracking-widest">
          <CassetteTape aria-hidden="true" className="size-7" />
          GHOSTLINE
        </h1>
        <p data-testid="unlock-subtitle" className="text-base text-muted-foreground">
          Ghostline is an answering machine for seniors. It screens unknown phone calls, scores them for scams and
          alerts the family. Enter the family passcode to see the dashboard.
        </p>
      </div>
      {!configured ? (
        <p role="alert" className="text-base">
          The dashboard passcode is not set up on this server, so access is closed.
        </p>
      ) : (
        <form method="post" action="/api/unlock" className="flex flex-col gap-3">
          <input type="hidden" name="next" value={nextPath} />
          <label htmlFor="passcode" className="text-base font-medium">
            Family passcode
          </label>
          <Input id="passcode" name="passcode" type="password" autoComplete="current-password" required autoFocus />
          {error === "wrong" && (
            <p role="alert" className="text-base text-destructive">
              That passcode is not right. Please try again.
            </p>
          )}
          <Button type="submit">Open dashboard</Button>
        </form>
      )}
      <Link
        href="/"
        className="w-fit rounded text-base text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Back to home
      </Link>
    </main>
  );
}
