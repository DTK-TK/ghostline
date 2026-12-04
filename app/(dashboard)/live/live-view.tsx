"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import type { LiveStep, LiveViewModel } from "@/lib/live-view-model";
import s from "./live.module.css";

const DOT_COLOR: Record<LiveStep["state"], string> = {
  done: "#525252",
  failed: "#ef4444",
  current: "#fafafa",
  pending: "transparent",
};

/** Initial lines stagger like the mockup (.2s + .3s each); later lines arrive at once. */
function lineDelay(index: number, staggerCount: number): string {
  return index < staggerCount ? `${(0.2 + index * 0.3).toFixed(1)}s` : "0s";
}

function Transcript({ lines, staggerCount }: { lines: LiveViewModel["lines"]; staggerCount: number }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    // Only this box scrolls. The page never does.
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <div className={s.scroll} ref={box} data-testid="transcript">
      {lines.length === 0 ? <span className={s.empty}>Nothing said yet.</span> : null}
      {lines.map((l, i) => (
        <div
          key={l.id}
          className={`up ${s.bubble} ${l.speaker === "caller" ? s.caller : s.ghost}`}
          style={{ animationDelay: lineDelay(i, staggerCount) }}
        >
          {l.text}
        </div>
      ))}
    </div>
  );
}

export function LiveView({
  vm,
  controls,
  reportHref,
  staggerCount = 0,
  notice,
}: {
  vm: LiveViewModel | null;
  controls?: ReactNode;
  reportHref?: string | null;
  staggerCount?: number;
  notice?: string | null;
}) {
  return (
    <div className={`gl-exact ${s.root}`}>
      <div className={s.top}>
        <div className={s.titleCol}>
          <h1 className={s.h1}>Live call</h1>
          <span className={s.status} aria-live="polite">
            <span className={`${vm?.live ? "live " : ""}${s.dot} ${vm && !vm.live ? s.dotEnded : ""}`} aria-hidden="true" />
            {vm ? vm.statusLine : "Waiting for the next call"}
          </span>
          {notice ? <span className={s.notice}>{notice}</span> : null}
        </div>
        {controls}
      </div>

      {vm ? (
        <div className={s.cols}>
          <aside className={s.aside}>
            <section className={`up ${s.riskCard}`}>
              <span className={s.claim}>
                {vm.claim ? (<>Caller claims to be <span className={s.claimWho}>{vm.claim}</span></>) : "The caller has not said who they are"}
              </span>
              <span className={s.riskTitle} style={{ color: vm.levelColor }} data-testid="risk-label">
                {vm.levelLabel}
              </span>
              <div className={s.meter}>
                <div
                  className={s.track}
                  role="meter"
                  aria-label="Risk score"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.min(100, Math.max(0, vm.score))}
                  aria-valuetext={`${vm.levelLabel}, score ${vm.score} of 100`}
                >
                  <div
                    className={`bar ${s.fill}`}
                    style={{ background: vm.barColor, ["--w" as string]: `${Math.min(100, Math.max(0, vm.score))}%` } as CSSProperties}
                  />
                </div>
                <div className={s.scoreRow}>
                  <span>score</span>
                  <span className={s.scoreVal} data-testid="risk-score">{Math.min(100, Math.max(0, vm.score))} / 100</span>
                </div>
              </div>
              <div className={s.wasted}>
                <span className={s.wastedLabel}>Scammer time wasted</span>
                <span className={s.wastedVal}>{vm.timeWasted}</span>
              </div>
            </section>

            <section className={s.timeline}>
              {vm.steps.map((st, i) => (
                <div
                  key={st.id}
                  className={`up ${s.step} ${i === vm.steps.length - 1 ? s.stepLast : ""}`}
                  style={{ animationDelay: `${(0.1 + i * 0.1).toFixed(1)}s` }}
                >
                  <span
                    className={`${st.state === "current" ? "live " : ""}${s.stepDot} ${st.state === "pending" ? s.stepDotPending : ""}`}
                    style={{ background: DOT_COLOR[st.state] }}
                    aria-hidden="true"
                  />
                  <div className={s.stepText}>
                    <span className={st.state === "pending" ? s.stepTitlePending : s.stepTitle}>{st.title}</span>
                    <span className={s.stepDetail}>{st.detail}</span>
                  </div>
                </div>
              ))}
            </section>
          </aside>

          <section className={s.main}>
            <div className={s.transcript}>
              <span className={s.transcriptTitle}>Transcript</span>
              <Transcript lines={vm.lines} staggerCount={staggerCount} />
            </div>

            <div className={s.why}>
              <span className={s.whyTitle}>{vm.reasonsTitle}</span>
              {vm.reasons.length === 0 ? (
                <div className={`${s.reason} ${s.reasonLast}`}>
                  <span>No warning signs</span>
                  <span className={s.reasonDetail}>Nothing suspicious so far.</span>
                </div>
              ) : (
                vm.reasons.map((r, i) => (
                  <div key={r.id} className={`${s.reason} ${i === vm.reasons.length - 1 ? s.reasonLast : ""}`}>
                    <span>{r.label}</span>
                    <span className={s.reasonDetail}>{r.detail}</span>
                  </div>
                ))
              )}
              {reportHref ? (
                <Link className={s.report} href={reportHref}>
                  Open fraud report →
                </Link>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
