/**
 * The public landing page. No passcode: it holds no data, only the pitch, a
 * picture of what a screened call looks like, and a button to /unlock.
 * /live, /calls, /reports and /dev stay behind the passcode (proxy.ts).
 *
 * Built to match docs/design/redesign/Landing.dc.html value for value:
 * components/landing/landing.module.css has the mockup's numbers, and
 * globals.css has its keyframes.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { GhostMark } from "@/components/site/ghost-mark";
import styles from "@/components/landing/landing.module.css";
import { JUDGE_PASSCODE, showJudgePasscode } from "@/lib/demo-mode";
import { GITHUB_URL } from "@/lib/links";

export const metadata: Metadata = {
  title: "Ghostline: the answering machine, resurrected",
  description:
    "Ghostline screens every unknown call before Grandma picks up, and keeps scammers busy so they never get to her. She installs nothing.",
};

// Reads the environment (demo mode, passcode) on each request, not at build time.
export const dynamic = "force-dynamic";

/** The sample call in the preview card. It is a picture, not live data. */
const PREVIEW_LOG: ReadonlyArray<{ time: string; label: string; value: string; risk?: boolean; caret?: boolean }> = [
  { time: "21:04:02", label: "screen", value: "caller claims to be her grandson" },
  { time: "21:04:05", label: "safe word", value: "asked · no answer" },
  { time: "21:04:09", label: "callback", value: "real grandchild pressed 1 · \u201Cnot me\u201D" },
  { time: "21:04:10", label: "risk", value: "100 · high", risk: true },
  { time: "21:04:10", label: "grandma", value: "\u201Chold on dear, I can't find my glasses\u2026\u201D" },
  { time: "21:06:57", label: "done", value: "2:47 wasted · family texted · report filed", caret: true },
];

const STEPS: ReadonlyArray<{ n: string; title: string; text: string }> = [
  { n: "01", title: "Screen", text: "Family rings through. Strangers meet Ghostline first." },
  { n: "02", title: "Safe word", text: "Claim to be family? Say the family's secret word." },
  { n: "03", title: "Callback", text: "It phones the real grandchild. \u201CNot me\u201D is final." },
  { n: "04", title: "Stall", text: "Scammers get a rambling grandma for up to 3 minutes." },
  { n: "05", title: "Alert", text: "Family gets a text and a fraud report to file." },
];

export default function Home() {
  const judges = showJudgePasscode();
  return (
    <div className="gl gl-exact">
      <header className={styles.header}>
        <Link href="/" className={styles.logo}>
          <GhostMark size={28} />
          <span className={styles.logoText}>GHOSTLINE</span>
        </Link>
        <nav aria-label="Main" className={styles.nav}>
          <a href="#how" className={styles.navLink}>
            How it works
          </a>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={styles.navLink}>
            GitHub
          </a>
          <Link href="/unlock" className={styles.navCta}>
            Try the demo
          </Link>
        </nav>
      </header>

      <section className={styles.hero}>
        <span className={`up-landing ${styles.eyebrow}`}>KIROWEEN 2026 / RESURRECTION</span>
        <h1 className={`up-landing ${styles.title}`} style={{ animationDelay: ".08s" }}>
          The answering machine,
          <br />
          <span className={styles.titleDim}>resurrected.</span>
        </h1>
        <p className={`up-landing ${styles.lead}`} style={{ animationDelay: ".16s" }}>
          Ghostline screens every unknown call before Grandma picks up, and keeps scammers busy so they never get to
          her. She installs nothing.
        </p>
        <div className={`up-landing ${styles.ctaRow}`} style={{ animationDelay: ".24s" }}>
          <Link href="/unlock" className={styles.cta}>
            Try the live demo
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
          {judges ? (
            <span data-testid="judge-passcode" className={styles.passcode}>
              Passcode <span className={styles.passcodeValue}>{JUDGE_PASSCODE}</span>
            </span>
          ) : null}
        </div>
      </section>

      <section className={`up-landing ${styles.previewSection}`} style={{ animationDelay: ".35s" }} aria-label="A screened call">
        <div className={styles.previewCard}>
          <div className={styles.previewBar}>
            <span className={styles.previewBarLeft}>
              <span className={`live ${styles.dot7}`} />
              incoming · ···· 0000
            </span>
            <span className={styles.previewBarRight}>sun residence</span>
          </div>
          <svg viewBox="0 0 800 70" width="100%" height="70" aria-hidden="true" className={styles.waveSvg}>
            <path
              className="wave"
              d="M0 35 H120 L135 20 L150 50 L165 12 L180 58 L195 28 L210 42 L225 35 H330 L345 24 L360 46 L375 16 L390 54 L405 30 L420 40 L435 35 H560 L575 22 L590 48 L605 18 L620 52 L635 35 H800"
              fill="none"
              stroke="#525252"
              strokeWidth="1.5"
            />
          </svg>
          <div className={styles.log}>
            {PREVIEW_LOG.map((row, i) => (
              <div key={i} className={`up-landing ${styles.logRow}`} style={{ animationDelay: `${0.8 + i * 0.5}s` }}>
                <span className={styles.logTime}>{row.time}</span>
                <span>{row.label}</span>
                <span className={row.risk ? styles.logRisk : styles.logValue}>
                  {row.value}
                  {row.caret ? (
                    <span className={`caret ${styles.caretMark}`}> ▍</span>
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="how" className={styles.how}>
        <h2 className={styles.h2}>Every unknown call, five checks.</h2>
        <div className={styles.steps}>
          {STEPS.map((s) => (
            <div key={s.n} className={styles.step}>
              <span className={styles.stepNum}>{s.n}</span>
              <span className={styles.stepTitle}>{s.title}</span>
              <span className={styles.stepText}>{s.text}</span>
            </div>
          ))}
        </div>
        <p className={styles.stat}>
          Canadians have lost over $23M to emergency scams since 2021, per the Canadian Anti-Fraud Centre.
        </p>
      </section>

      <footer className={styles.footer}>
        <span>Built with Kiro for Kiroween 2026</span>
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer" className={styles.footerLink}>
          github.com/DTK-TK/ghostline
        </a>
      </footer>
    </div>
  );
}
