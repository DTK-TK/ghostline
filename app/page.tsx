/**
 * The public landing page. No passcode: it is what a judge or a family member
 * sees first. It holds no data, only a description and a button to /unlock.
 * /live, /calls, /reports and /dev stay behind the passcode (proxy.ts).
 */
import type { Metadata } from "next";
import Link from "next/link";
import { CassetteTape } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { CallFlow } from "@/components/landing/call-flow";
import { JUDGE_PASSCODE, showJudgePasscode } from "@/lib/demo-mode";
import { GITHUB_URL } from "@/lib/links";

export const metadata: Metadata = {
  title: "Ghostline: the answering machine that haunts scammers",
  description:
    "Ghostline screens every unknown call before a senior picks up: safe word, callback to the real family member, a time-wasting grandma, and an alert with a fraud report.",
};

// Reads the environment (demo mode, passcode) on each request, not at build time.
export const dynamic = "force-dynamic";



export default function Home() {
  const judges = showJudgePasscode();
  return (
    <div className="flex min-h-screen flex-col">
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-16 px-6 py-14 sm:py-20">
        <section aria-labelledby="hero-title" className="space-y-7 text-center">
          <CassetteTape aria-hidden="true" className="mx-auto size-16" />
          <h1 id="hero-title" className="space-y-3">
            <span className="block font-mono text-5xl font-bold tracking-widest sm:text-7xl">GHOSTLINE</span>
            <span className="sr-only"> - </span>
            <span className="block text-2xl font-medium text-muted-foreground sm:text-3xl">
              the answering machine that haunts scammers
            </span>
          </h1>
          <p className="mx-auto max-w-2xl text-xl">
            Grandma installs nothing. Ghostline screens every unknown call before she picks up.
          </p>
          <div className="flex flex-col items-center gap-3">
            <Link href="/unlock" className={`${buttonVariants({ size: "lg" })} h-12 px-8 text-lg`}>
              Try the live demo
            </Link>
            {judges ? (
              <p data-testid="judge-passcode" className="text-base text-muted-foreground">
                Judges: passcode <code className="rounded bg-muted px-2 py-0.5 font-mono text-foreground">{JUDGE_PASSCODE}</code>
              </p>
            ) : null}
          </div>
        </section>

        <section aria-labelledby="flow-title" className="space-y-6">
          <h2 id="flow-title" className="text-center text-2xl font-semibold">
            What happens to an unknown call
          </h2>
          <CallFlow />
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-6 text-base text-muted-foreground">
          <span>Kiroween 2026, Resurrection category</span>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Ghostline on GitHub
          </a>
        </div>
      </footer>
    </div>
  );
}
