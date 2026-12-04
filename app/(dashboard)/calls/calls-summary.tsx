"use client";

/**
 * "Grandma's calls this week" at the top of /calls. Display only: it reads the
 * rows the page already has, older pages through the existing /api/calls, and
 * the latest scam's details through the existing /api/live?callId=.
 *
 * Nothing is computed during the server render (the server clock and time
 * zone are not the viewer's): the server and the first paint show grey
 * placeholders the same size as the cards, so nothing jumps when the numbers
 * arrive.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { CallListRow, CallsPageData } from "@/lib/calls-list";
import type { LivePayload } from "@/lib/live-poll";
import { needsOlderPage, scamSentence, summarize, wastedParts, type MemberHint } from "@/lib/calls-summary";
import s from "./summary.module.css";

/** At most this many extra pages of 25 calls are read for one week. */
const MAX_EXTRA_PAGES = 8;

function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    setReduce(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }, []);
  return reduce;
}

/** Counts up from 0 to `target` over 600ms, once, unless motion is reduced. */
function CountUp({ target, reduce }: { target: number; reduce: boolean }) {
  const [value, setValue] = useState(reduce ? target : 0);
  useEffect(() => {
    if (reduce || target === 0) {
      setValue(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / 600);
      setValue(Math.round(target * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reduce]);
  return <>{value}</>;
}

function Stat({ i, value, unit, label, tone, reduce }: { i: number; value: number; unit?: string; label: string; tone?: "red" | "green"; reduce: boolean }) {
  return (
    <div className={`${s.card} ${s.fade}`} style={{ ["--i" as string]: i }}>
      {/* The final value for screen readers; the animated digits are hidden from them. */}
      <span className={`${s.num} ${tone ? s[tone] : ""}`}>
        <span aria-hidden="true">
          <CountUp target={value} reduce={reduce} />
        </span>
        <span className="sr-only">{value}</span>
        {unit ? <span className={s.unit}>{unit}</span> : null}
      </span>
      <span className={s.label}>{label}</span>
    </div>
  );
}

const LABELS = ["Scams blocked", "Scammer time wasted", "Messages taken", "Family put through"];

function Placeholders({ withLatest }: { withLatest: boolean }) {
  return (
    <div aria-hidden="true" className={s.section} style={{ paddingBottom: 0, gap: 12 }}>
      <div className={s.stats}>
        {LABELS.map((l) => (
          <div key={l} className={`${s.card} ${s.skeleton}`}>
            <span className={s.num}>0</span>
            <span className={s.label}>{l}</span>
          </div>
        ))}
      </div>
      {withLatest ? (
        <div className={`${s.card} ${s.latest} ${s.skeleton}`}>
          <p className={s.sentence}>.</p>
          <span className={s.link}>View fraud report</span>
        </div>
      ) : null}
    </div>
  );
}

export function CallsSummary({
  initial,
  household,
  members,
  hint,
}: {
  initial: CallsPageData;
  /** "Sun", for "Sun residence". */
  household: string | null;
  members: MemberHint[];
  /** Worked out on the server, only to size the placeholders before the browser has the numbers. */
  hint: { anyThisWeek: boolean; scamThisWeek: boolean };
}) {
  const reduce = useReducedMotion();
  const [now, setNow] = useState<number | null>(null);
  const [rows, setRows] = useState<CallListRow[]>(initial.rows);
  const [paging, setPaging] = useState(true);
  const [detail, setDetail] = useState<LivePayload | null | "none">(null);

  // In the browser: the viewer's clock, then any older page still inside the week.
  useEffect(() => {
    const t = Date.now();
    setNow(t);
    let alive = true;
    (async () => {
      let all = initial.rows;
      let cursor = initial.nextCursor;
      for (let i = 0; i < MAX_EXTRA_PAGES && needsOlderPage(all, cursor, t); i++) {
        try {
          const res = await fetch(`/api/calls?before=${encodeURIComponent(cursor!)}`, { cache: "no-store" });
          if (!res.ok) break;
          const page = (await res.json()) as CallsPageData;
          const seen = new Set(all.map((r) => r.id));
          all = [...all, ...page.rows.filter((r) => !seen.has(r.id))];
          cursor = page.nextCursor;
        } catch {
          break;
        }
      }
      if (alive) {
        setRows(all);
        setPaging(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [initial]);

  const summary = useMemo(() => (now === null ? null : summarize(rows, now)), [rows, now]);
  const latestId = paging ? null : (summary?.latestScam?.id ?? null);

  // The latest scam's payment method and callback answer, for its sentence.
  useEffect(() => {
    if (!latestId) return;
    let alive = true;
    fetch(`/api/live?callId=${encodeURIComponent(latestId)}`, { cache: "no-store" })
      .then(async (r): Promise<LivePayload | "none"> => (r.ok ? ((await r.json()) as LivePayload) : "none"))
      .then((d) => alive && setDetail(d))
      .catch(() => alive && setDetail("none"));
    return () => {
      alive = false;
    };
  }, [latestId]);

  const heading = (
    <div>
      <h2 className={s.title}>Grandma&apos;s calls this week</h2>
      <p className={s.subtitle}>Last 7 days{household ? ` · ${household} residence` : ""}</p>
    </div>
  );

  // Nothing at all in the week: one quiet card, no row of zeros.
  if (!hint.anyThisWeek || (summary && !paging && summary.total === 0)) {
    return (
      <section className={s.section} aria-label="This week">
        {heading}
        <div className={`${s.card} ${s.fade}`}>
          <span className={s.empty}>No calls screened this week. Ghostline is listening.</span>
        </div>
      </section>
    );
  }

  const latest = summary?.latestScam ?? null;
  const detailReady = latest ? detail !== null : true;
  if (!summary || paging || !detailReady) {
    return (
      <section className={s.section} aria-label="This week" aria-busy="true">
        {heading}
        <Placeholders withLatest={summary && !paging ? Boolean(latest) : hint.scamThisWeek} />
      </section>
    );
  }

  const wasted = wastedParts(summary.wastedSeconds);
  const d = detail && detail !== "none" ? detail : null;
  const sentence = latest
    ? scamSentence({
        row: latest,
        detail: d ? { paymentMethod: d.call?.payment_method ?? null, amount: d.call?.requested_amount ?? null, events: d.events } : null,
        members,
        now: new Date(now!),
      })
    : null;

  return (
    <section className={s.section} aria-label="This week">
      {heading}
      <div className={s.stats}>
        <Stat i={0} value={summary.scams} label="Scams blocked" tone="red" reduce={reduce} />
        <Stat i={1} value={wasted.value} unit={wasted.unit} label="Scammer time wasted" reduce={reduce} />
        <Stat i={2} value={summary.messages} label="Messages taken" reduce={reduce} />
        <Stat i={3} value={summary.putThrough} label="Family put through" tone="green" reduce={reduce} />
      </div>
      {latest && sentence ? (
        <div className={`${s.card} ${s.latest} ${s.fade}`} style={{ ["--i" as string]: 4 }}>
          <p className={s.sentence}>{sentence}</p>
          {/* Always one row here, so the card keeps the placeholder's height. */}
          {latest.reportId ? (
            <Link href={`/reports/${latest.reportId}`} className={s.link}>
              View fraud report →
            </Link>
          ) : (
            <span className={s.note}>{latest.outcome ? "No fraud report for this call." : "The fraud report is ready when the call ends."}</span>
          )}
        </div>
      ) : null}
    </section>
  );
}
