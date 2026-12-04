"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { GhostMark } from "@/components/site/ghost-mark";
import type { SmsView } from "@/lib/sms-view";
import s from "./trycall.module.css";

export interface ViewMessage {
  id: string;
  speaker: "caller" | "ghostline" | "system";
  text: string;
}

export interface ViewSms {
  id: string;
  view: SmsView;
  /** "connected": Ghostline put the call through (a mock connected_call row). */
  kind?: "sms" | "connected" | "callback";
  /** Connected card: who was put through, e.g. "from Emma (safe word correct)". */
  detail?: string;
  /** Callback card: the family member's answer, e.g. "Alex pressed 2 · it's me". */
  answer?: string;
  answerTone?: "yes" | "no";
}

export interface PhoneViewProps {
  /** "Sun" in "Calling the Sun residence". Null before a household exists. */
  family: string | null;
  /** Header sub line, e.g. "00:41 · screened by Ghostline". */
  subLine: string;
  inCall: boolean;
  risk: { label: string; color: string } | null;
  onHangUp(): void;
  messages: ViewMessage[];
  /** Lines present at first paint fade in one after another (.1s + .4s each). */
  staggerCount?: number;
  emptyHint: string;
  /** Start form, callback card, voice input and debug slots. */
  startForm?: ReactNode;
  callbackCard?: ReactNode;
  input?: ReactNode;
  debug?: ReactNode;
  /** Family phone: whose phone is shown, and the people to switch between. */
  alertName: string | null;
  people?: string[];
  onPickPerson?(name: string): void;
  sms: ViewSms[];
  smsStamp: string | null;
  smsStagger?: boolean;
  /** Newest alert or callback card of the current call, or null. A new value shows the pill. */
  latestAlertId?: string | null;
}

function ConnectedCard({ sms, delay }: { sms: ViewSms; delay: string }) {
  return (
    <div className={`up ${s.connected}`} style={{ animationDelay: delay }} data-testid="connected-call">
      <span className={s.connectedTitle}>Call put through to Grandma</span>
      {sms.detail ? <span className={s.connectedText}>{sms.detail}</span> : null}
    </div>
  );
}

function CallbackCard({ sms, delay }: { sms: ViewSms; delay: string }) {
  const tone = sms.answerTone === "yes" ? s.answerYes : sms.answerTone === "no" ? s.answerNo : s.answerWait;
  return (
    <div className={`up ${s.callbackCard}`} style={{ animationDelay: delay }} data-testid="callback-call">
      <span className={s.callbackTitle}>Callback call from Ghostline</span>
      {sms.detail ? <span className={s.connectedText}>{sms.detail}</span> : null}
      {sms.answer ? <span className={tone} data-testid="callback-answer">{sms.answer}</span> : null}
    </div>
  );
}

function SmsBubble({ sms, delay }: { sms: ViewSms; delay: string }) {
  if (sms.kind === "connected") return <ConnectedCard sms={sms} delay={delay} />;
  if (sms.kind === "callback") return <CallbackCard sms={sms} delay={delay} />;
  const v = sms.view;
  const cls = v.level === "HIGH" ? s.smsHigh : v.level === "MEDIUM" ? s.smsMedium : s.smsLow;
  return (
    <div className={`up ${s.sms}`} style={{ animationDelay: delay }}>
      {v.kind === "alert" ? (
        <>
          <span className={cls}>{v.headline}</span> {v.text}
        </>
      ) : v.kind === "message" ? (
        <>
          <span className={s.smsTitle}>{v.headline}</span> {v.text}
        </>
      ) : v.kind === "steps" ? (
        <>
          <span className={s.smsTitle}>{v.title}</span>
          {v.lines.map((l, i) => (<Fragment key={i}><br />{l}</Fragment>))}
        </>
      ) : (
        v.text
      )}
      {v.link ? (
        <a className={s.smsLink} href={v.link} style={{ color: "#6ee7b7" }}>
          View call →
        </a>
      ) : null}
    </div>
  );
}

export function PhoneView(p: PhoneViewProps) {
  const chat = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const prevAlert = useRef<string | null>(null);
  const [pill, setPill] = useState(false);

  // A new alert or callback card while the family phone is off screen (on a
  // phone it sits below the chat): offer a pill that takes the user there.
  useEffect(() => {
    const id = p.latestAlertId ?? null;
    if (id && id !== prevAlert.current) {
      const r = frame.current?.getBoundingClientRect();
      if (r && (r.top >= window.innerHeight || r.bottom <= 0)) setPill(true);
    }
    prevAlert.current = id;
  }, [p.latestAlertId]);
  useEffect(() => {
    const el = frame.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting) setPill(false);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // Only on a tap: bring the bottom of the family phone (the newest card) into view.
  const goToAlert = () => {
    setPill(false);
    const r = frame.current?.getBoundingClientRect();
    if (!r) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: window.scrollY + r.bottom - window.innerHeight + 16, behavior: reduce ? "auto" : "smooth" });
  };
  useEffect(() => {
    const el = chat.current;
    // Only the conversation panel scrolls. The page never does.
    if (el) el.scrollTop = el.scrollHeight;
  }, [p.messages.length]);
  const stagger = p.staggerCount ?? 0;

  return (
    <div className={`gl-exact ${s.root}`}>
      {pill ? (
        <button type="button" className={s.newPill} onClick={goToAlert}>
          New alert on {p.alertName ? `${p.alertName}'s` : "the family"} phone ↓
        </button>
      ) : null}
      <div className={s.intro}>
        <h1 className={s.h1}>Play the scammer</h1>
        <p className={s.lead}>
          Call Grandma&apos;s line and try to get money. Type what you&apos;d say, or press Talk in Chrome or Edge. The
          family&apos;s phone is on the right.
        </p>
      </div>

      <div className={s.cols}>
        <section className={s.call}>
          <div className={s.head}>
            <div className={s.headLeft}>
              <span className={`${p.inCall ? "live " : ""}${s.dot} ${p.inCall ? "" : s.dotIdle}`} aria-hidden="true" />
              <div className={s.headText}>
                <span className={s.headTitle}>
                  {p.family ? `${p.inCall ? "Calling" : "Ready to call"} the ${p.family} residence` : "No household yet"}
                </span>
                <span className={s.headSub}>{p.subLine}</span>
              </div>
            </div>
            {p.inCall || p.risk ? (
              <div className={s.headRight}>
                {p.risk ? (
                  <span className={s.risk} style={{ color: p.risk.color }}>
                    {p.risk.label}
                  </span>
                ) : null}
                {p.inCall ? (<button type="button" className={s.hang} onClick={p.onHangUp}>Hang up</button>) : null}
              </div>
            ) : null}
          </div>

          {p.startForm ? <div className={s.extra} style={{ borderTop: 0, borderBottom: "1px solid #1f1f1f" }}>{p.startForm}</div> : null}

          <div className={s.chat} ref={chat} data-testid="chat">
            {p.messages.length === 0 ? <span className={s.hint}>{p.emptyHint}</span> : null}
            {p.messages.map((m, i) => (
              <div
                key={m.id}
                className={`up ${m.speaker === "system" ? s.system : `${s.bubble} ${m.speaker === "caller" ? s.caller : s.ghost}`}`}
                style={{ animationDelay: i < stagger ? `${(0.1 + i * 0.4).toFixed(1)}s` : "0s" }}
              >
                {m.text}
              </div>
            ))}
          </div>

          {p.callbackCard ? <div className={s.extra}>{p.callbackCard}</div> : null}
          {p.input}
          {p.debug ? <div className={s.extra}>{p.debug}</div> : null}
        </section>

        <aside className={s.side} aria-label="Family phone">
          <div ref={frame} className={`up ${s.frame}`} style={{ animationDelay: ".3s" }}>
            <div className={s.screen}>
              <div className={s.phoneHead}>
                <span className={s.avatar}>
                  <GhostMark size={24} strokeWidth={2.4} glow={false} />
                </span>
                <span className={s.phoneName}>Ghostline</span>
                <span className={s.phoneSub}>{p.alertName ? `${p.alertName}'s phone` : "Family phone"} · family alerts</span>
                {p.people && p.people.length > 1 ? (
                  <div className={s.people} role="group" aria-label="Whose phone">
                    {p.people.map((name) => (
                      <button
                        key={name}
                        type="button"
                        className={`${s.person} ${name === p.alertName ? s.personOn : ""}`}
                        aria-pressed={name === p.alertName}
                        onClick={() => p.onPickPerson?.(name)}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              {p.sms.length === 0 ? <span className={s.smsEmpty}>No alerts yet. They appear here when a call ends.</span> : null}
              {p.sms.map((m, i) => (
                <SmsBubble key={m.id} sms={m} delay={p.smsStagger ? `${(1.9 + i * 0.4).toFixed(1)}s` : "0s"} />
              ))}
              {p.smsStamp ? <span className={s.stamp}>{p.smsStamp}</span> : null}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
