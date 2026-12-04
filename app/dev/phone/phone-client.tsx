"use client";

/**
 * app/dev/phone/phone-client.tsx
 *
 * Browser phone simulator (container). All call logic lives here; the markup is in
 * phone-view.tsx and input-bar.tsx. Only the conversation panel scrolls: the page
 * never does when a message is sent.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import type { MockMessageRow } from "@/app/api/dev/phone/inbox/route";
import { CALLBACK_BUTTONS } from "@/lib/dev-phone-buttons";
import type { CallbackButton } from "@/lib/dev-phone-buttons";
import { displaySeconds, formatMmSs } from "@/lib/time-waster";
import type { TimeWastedView } from "@/lib/time-waster";
import { InputBar } from "./input-bar";
import { PhoneView, type ViewMessage, type ViewSms } from "./phone-view";
import { describeSms, formatSmsTime } from "@/lib/sms-view";
import s from "./trycall.module.css";
import { postTurn } from "@/lib/dev-phone/post-turn";
import { getRecognitionCtor, startVoiceInput } from "@/lib/dev-phone/voice-input";
import { createVoiceOutput } from "@/lib/dev-phone/voice-output";
import type { VoiceOutput } from "@/lib/dev-phone/voice-output";
import type { VoiceHandle } from "@/lib/dev-phone/voice-input";

// ---------------------------------------------------------------------------
// Local types
// ---------------------------------------------------------------------------

type CallPhase = "idle" | "active" | "ended";

interface ChatMessage {
  speaker: "caller" | "ghostline" | "system";
  text: string;
}

interface ActiveCall {
  callSid: string;
  state: string;
  riskScore: number;
  riskLevel: string;
  flags: string[];
  timeWasted: TimeWastedView | null;
}

interface HouseholdOption {
  id: string;
  family_name: string;
  senior_phone: string;
  /** Family members who get alerts, numbers masked by the server (***1234). */
  alert_members?: { name: string; phone: string }[];
}

// API response shapes
interface StartResponse {
  callSid?: string;
  reply?: string;
  state?: string;
  trusted?: boolean;
  error?: string;
}

interface TurnResponse {
  reply?: string;
  state?: string;
  riskScore?: number;
  riskLevel?: string;
  flags?: string[];
  hangup?: boolean;
  timeWasted?: TimeWastedView;
  callbackPending?: boolean;
  callbackTarget?: string;
  error?: string;
}

interface CallbackAnswerResponse {
  outcome?: string;
  riskScore?: number;
  riskLevel?: string;
  state?: string;
  /** Set when a confirmed callback put the caller through. */
  reply?: string;
  error?: string;
}

interface InboxResponse {
  messages: MockMessageRow[];
}

// ---------------------------------------------------------------------------
// Risk colour helpers (ui.md: colour + text label for accessibility)
function riskView(level: string, score: number): { label: string; color: string } {
  if (level === "high" || level === "critical") return { label: `High risk \u00B7 ${score}`, color: "#f87171" };
  if (level === "medium") return { label: `Medium risk \u00B7 ${score}`, color: "#f59e0b" };
  return { label: `Low risk \u00B7 ${score}`, color: "#22c55e" };
}

// ---------------------------------------------------------------------------
// Root component
// ---------------------------------------------------------------------------

export default function PhoneClient({ households }: { households: HouseholdOption[] }) {
  // ── Setup ─────────────────────────────────────────────────────────────────
  const [fromNumber, setFromNumber] = useState("+15550009999");
  const [selectedHousehold, setSelectedHousehold] = useState<HouseholdOption | null>(
    households[0] ?? null,
  );

  // ── Call ──────────────────────────────────────────────────────────────────
  const [phase, setPhase] = useState<CallPhase>("idle");
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [callbackPending, setCallbackPending] = useState<string | null>(null);

  // ── Input ─────────────────────────────────────────────────────────────────
  const [inputText, setInputText] = useState("");
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [voiceNote, setVoiceNote] = useState("");
  // null until the browser is checked on the client (avoids a hydration mismatch).
  const [voiceSupported, setVoiceSupported] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);

  // ── Inbox ─────────────────────────────────────────────────────────────────
  const [inbox, setInbox] = useState<MockMessageRow[]>([]);
  const [lastInboxAt, setLastInboxAt] = useState<string | null>(null);

  // ── Refs ──────────────────────────────────────────────────────────────────
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const [debugOn, setDebugOn] = useState(false);
  // Whose phone the family-phone panel shows (full name), null = the first one.
  const [personName, setPersonName] = useState<string | null>(null);
  // The family member's answer per call (digit), for the family phone's callback card.
  const [callbackAnswers, setCallbackAnswers] = useState<Record<string, string>>({});
  const voiceRef = useRef<VoiceHandle | null>(null);
  const voiceOutRef = useRef<VoiceOutput | null>(null);
  // Always the latest handleSend, so a voice result never calls a stale closure.
  const sendRef = useRef<(text?: string) => Promise<void>>(async () => {});

  // Feature-detect speech recognition once, on the client. Stop it on unmount.
  useEffect(() => {
    setVoiceSupported(getRecognitionCtor(window) !== null);
    setDebugOn(new URLSearchParams(window.location.search).get("debug") === "1");
    if (window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function") {
      voiceOutRef.current = createVoiceOutput(window.speechSynthesis, window.SpeechSynthesisUtterance);
    }
    return () => {
      voiceRef.current?.cancel();
      voiceOutRef.current?.cancel();
    };
  }, []);
  // ---------------------------------------------------------------------------
  // Mock inbox poller — every 3 s
  // ---------------------------------------------------------------------------
  useEffect(() => {
    let alive = true;

    const poll = async () => {
      try {
        const qs = lastInboxAt ? `?since=${encodeURIComponent(lastInboxAt)}` : "";
        const res = await fetch(`/api/dev/phone/inbox${qs}`);
        if (!res.ok || !alive) return;
        const json = await res.json() as InboxResponse;
        if (!alive || json.messages.length === 0) return;

        setInbox((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const fresh = json.messages.filter((m) => !seen.has(m.id));
          if (fresh.length === 0) return prev;
          setLastInboxAt(fresh[0]!.created_at);
          return [...fresh, ...prev];
        });
      } catch {
        /* network hiccup — ignore silently */
      }
    };

    void poll();
    const timer = setInterval(() => { void poll(); }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [lastInboxAt]);

  // ---------------------------------------------------------------------------
  // Speech synthesis — speak a reply aloud
  // ---------------------------------------------------------------------------
  // Grandma always speaks as a gentle older woman (lib/dev-phone/voice-output.ts), and her
  // replies are always shown as text too, so a browser without speech still works.
  const speak = useCallback((text: string) => {
    void voiceOutRef.current?.speak(text).catch(() => undefined);
  }, []);

  // ---------------------------------------------------------------------------
  // Chat helpers
  // ---------------------------------------------------------------------------
  const pushSystem = (text: string) =>
    setMessages((prev) => [...prev, { speaker: "system" as const, text }]);

  const pushGhostline = useCallback(
    (text: string) => {
      setMessages((prev) => [...prev, { speaker: "ghostline" as const, text }]);
      speak(text);
    },
    [speak],
  );

  // ---------------------------------------------------------------------------
  // Apply a turn response — shared by handleSend and the listening path
  // ---------------------------------------------------------------------------
  const applyTurnResponse = useCallback(
    (json: TurnResponse, callerText: string) => {
      if (callerText) {
        setMessages((prev) => [...prev, { speaker: "caller" as const, text: callerText }]);
      }

      if (json.reply) pushGhostline(json.reply);

      setActiveCall((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          state:      json.state      ?? prev.state,
          riskScore:  json.riskScore  ?? prev.riskScore,
          riskLevel:  json.riskLevel  ?? prev.riskLevel,
          flags:      json.flags      ?? prev.flags,
          timeWasted: json.timeWasted ?? prev.timeWasted,
        };
      });

      // Masked label only; the server never sends the full number.
      setCallbackPending(json.callbackPending ? (json.callbackTarget ?? "family member") : null);

      // time_wasted is NOT terminal: the persona keeps talking until the
      // engine ends the call (state "completed").
      const terminal = ["scam_blocked", "completed", "verified", "transferring", "connected"];
      if ((json.state && terminal.includes(json.state)) || json.hangup === true) {
        setPhase("ended");
        // Let the goodbye finish; only cancel speech for a user hang-up.
      }
    },
    [pushGhostline],
  );

  // ---------------------------------------------------------------------------
  // Start a call
  // ---------------------------------------------------------------------------
  const handleCall = async () => {
    if (!selectedHousehold) return;
    setMessages([]);
    setActiveCall(null);
    setCallbackPending(null);
    setPhase("active");
    setStartedAt(Date.now());
    setSending(true);

    try {
      const res = await fetch("/api/dev/phone/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fromNumber,
          householdId: selectedHousehold.id,
        }),
      });
      const json = await res.json() as StartResponse;

      if (!res.ok || !json.callSid) {
        pushSystem(`Error: ${json.error ?? res.statusText}`);
        setPhase("idle");
        return;
      }

      setActiveCall({
        callSid:    json.callSid,
        state:      json.state ?? "screening",
        riskScore:  0,
        riskLevel:  "low",
        flags:      [],
        timeWasted: null,
      });

      if (json.reply) pushGhostline(json.reply);
      if (json.trusted) setPhase("ended");
    } catch (err) {
      pushSystem(`Network error: ${err instanceof Error ? err.message : "unknown"}`);
      setPhase("idle");
    } finally {
      setSending(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Send one typed / recognised turn
  // ---------------------------------------------------------------------------
  const handleSend = async (overrideText?: string) => {
    const speech = (overrideText ?? inputText).trim();
    if (!speech || !activeCall) return;
    // A typed send while the mic is open ends the listening session first.
    voiceRef.current?.cancel();
    voiceRef.current = null;
    setVoiceNote("");
    setInputText("");
    setSending(true);
    try {
      const res = await postTurn<TurnResponse>(activeCall.callSid, speech);
      if (!res.ok) {
        pushSystem(`Error: ${res.json.error ?? res.statusText}`);
        return;
      }
      applyTurnResponse(res.json, speech);
    } catch (err) {
      pushSystem(`Network error: ${err instanceof Error ? err.message : "unknown"}`);
    } finally {
      setSending(false);
      setTimeout(() => document.getElementById("say")?.focus({ preventScroll: true }), 0);
    }
  };
  sendRef.current = handleSend;
  // ---------------------------------------------------------------------------
  // Web Speech input
  // ---------------------------------------------------------------------------
  const startListening = () => {
    const Ctor = getRecognitionCtor(window);
    if (!Ctor) {
      setVoiceSupported(false);
      return;
    }
    setVoiceNote("");
    voiceRef.current = startVoiceInput(Ctor, {
      onListening: setListening,
      onInterim: setInterim,
      onMessage: setVoiceNote,
      onFinal: (text) => {
        voiceRef.current = null;
        void sendRef.current(text);
      },
    });
  };
  const toggleTalk = () => {
    if (listening && voiceRef.current) voiceRef.current.stop();
    else startListening();
  };
  // ---------------------------------------------------------------------------
  // Callback card answer
  // ---------------------------------------------------------------------------
  const handleCallbackAnswer = async (button: CallbackButton) => {
    const digit = button.digit;
    if (!activeCall || !callbackPending) return;

    try {
      const res = await fetch("/api/dev/phone/callback-answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ callSid: activeCall.callSid, digit }),
      });
      const json = await res.json() as CallbackAnswerResponse;

      setCallbackPending(null);

      if (!res.ok) {
        pushSystem(`Callback error: ${json.error ?? res.statusText}`);
        return;
      }

      pushSystem(`Callback: ${button.label}`);

      setActiveCall((prev) =>
        prev
          ? {
              ...prev,
              state:     json.state     ?? prev.state,
              riskScore: json.riskScore ?? prev.riskScore,
              riskLevel: json.riskLevel ?? prev.riskLevel,
            }
          : prev,
      );

      // The family phone's callback card shows the answer (matched by call sid).
      setCallbackAnswers((prev) => ({ ...prev, [activeCall.callSid]: button.digit }));
      // Confirmed: Ghostline says the putting-through line now, without the caller
      // speaking again, and the call ends here (the server is told via the hang-up effect).
      if (json.reply) pushGhostline(json.reply);
      if (json.state === "scam_blocked" || json.state === "connected") setPhase("ended");
    } catch (err) {
      pushSystem(`Network error: ${err instanceof Error ? err.message : "unknown"}`);
    }
  };

  // ---------------------------------------------------------------------------
  // Hang up
  // ---------------------------------------------------------------------------
  const handleHangUp = () => {
    voiceOutRef.current?.cancel();
    voiceRef.current?.cancel();
    voiceRef.current = null;
    setPhase("ended");
    pushSystem("Call ended by you.");
  };

  // The call ended (Hang up, or Ghostline ended it): close it on the server
  // at once, through the same finalize path as Twilio's status webhook, so the
  // family's text arrives within seconds. Once per call; the server side is
  // idempotent anyway (each SMS is claimed at most once per recipient).
  const endedOnServer = useRef<string | null>(null);
  useEffect(() => {
    const sid = activeCall?.callSid;
    if (phase !== "ended" || !sid || endedOnServer.current === sid) return;
    endedOnServer.current = sid;
    void fetch("/api/dev/phone/hangup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callSid: sid }),
    }).catch(() => undefined);
  }, [phase, activeCall?.callSid]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------
  useEffect(() => {
    if (phase !== "active") return;
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase]);

  const active = phase === "active";
  const elapsed = startedAt ? Math.max(0, Math.floor((tick - startedAt) / 1000)) : 0;
  const subLine = active
    ? `${formatMmSs(elapsed)} · screened by Ghostline`
    : phase === "ended"
      ? "Call ended"
      : "Not connected";

  const viewMessages: ViewMessage[] = messages.map((m, i) => ({ id: `m${i}`, speaker: m.speaker, text: m.text }));

  // Whose phone is shown. Texts are matched to people by masked number
  // (the server masks both the same way). A text sent to both shows on both.
  const people = selectedHousehold?.alert_members ?? [];
  const person = people.find((m) => m.name === personName) ?? people[0] ?? null;
  const firstName = (name: string) => name.split(/\s+/)[0] ?? name;

  // The callback call on the family member's phone, and what they pressed.
  const callbackSms = (m: MockMessageRow): ViewSms => {
    let body: { originalCallSid?: unknown; claimedName?: unknown } = {};
    try {
      body = JSON.parse(m.body) as typeof body;
    } catch {
      /* malformed row: show the card without details */
    }
    const claimed = typeof body.claimedName === "string" && body.claimedName.trim() ? body.claimedName.trim() : "someone";
    const answerer = people.find((p) => p.phone === m.to_number);
    const digit = typeof body.originalCallSid === "string" ? callbackAnswers[body.originalCallSid] : undefined;
    const pressed =
      digit === "2" ? "pressed 2 · it's me" : digit === "1" ? "pressed 1 · not me" : digit === "0" ? "did not answer" : null;
    return {
      id: m.id,
      kind: "callback",
      view: describeSms(""),
      detail: `Ghostline asked if ${claimed === "someone" ? "the caller" : claimed} is really calling.`,
      answer: pressed ? `${answerer ? firstName(answerer.name) : "They"} ${pressed}` : "Waiting for an answer",
      answerTone: digit === "2" ? "yes" : digit === "1" ? "no" : undefined,
    };
  };

  // Oldest first, newest at the bottom, like a phone. Only this call's texts
  // once a call has started; before that, the last two. A put-through call
  // goes to Grandma's line, so it shows on every family phone.
  const since = startedAt ? startedAt - 2000 : null;
  const shown = [...inbox]
    .reverse()
    .filter((m) => since === null || Date.parse(m.created_at) >= since)
    .filter((m) => m.kind === "connected_call" || person === null || m.to_number === person.phone)
    .slice(since === null ? -2 : -6);
  const sms: ViewSms[] = shown.map((m) =>
    m.kind === "connected_call"
      ? {
          id: m.id,
          kind: "connected" as const,
          view: describeSms(""),
          detail: m.body.replace(/^Ghostline put through a call /, "").replace(/^from /, "From "),
        }
      : m.kind === "callback_call"
        ? callbackSms(m)
        : { id: m.id, view: describeSms(m.body) },
  );
  const latest = shown[shown.length - 1];
  const smsStamp = latest ? `${formatSmsTime(latest.created_at)} · demo call` : null;
  const startForm = !active ? (
    <div className={s.startForm}>
      <div className={s.field}>
        <label htmlFor="from-number">Call from</label>
        <input
          id="from-number"
          type="tel"
          value={fromNumber}
          onChange={(e) => setFromNumber(e.target.value)}
          className={`${s.fieldInput} ${s.fieldMono}`}
          placeholder="+15550009999"
        />
      </div>
      <div className={s.field}>
        <label htmlFor="household-select">Household</label>
        <select
          id="household-select"
          value={selectedHousehold?.id ?? ""}
          onChange={(e) => setSelectedHousehold(households.find((h) => h.id === e.target.value) ?? null)}
          className={s.fieldInput}
        >
          {households.length === 0 && <option value="">No households</option>}
          {households.map((h) => (
            <option key={h.id} value={h.id}>
              {h.family_name} · {h.senior_phone}
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        className={s.primary}
        onClick={() => {
          void handleCall();
        }}
        disabled={!selectedHousehold || sending || households.length === 0}
      >
        Call
      </button>
    </div>
  ) : null;

  const callbackCard = callbackPending ? (
    <div className={s.cb}>
      <span className={s.cbTitle}>Callback to {callbackPending}</span>
      <span className={s.cbText}>The caller claims to be this person. How does the family member respond?</span>
      <div className={s.cbRow}>
        {CALLBACK_BUTTONS.map((b) => (
          <button
            key={b.digit}
            type="button"
            className={s.cbBtn}
            onClick={() => {
              void handleCallbackAnswer(b);
            }}
          >
            {b.label}
          </button>
        ))}
      </div>
    </div>
  ) : null;

  const debug =
    debugOn && activeCall ? (
      <div className={s.debug} data-testid="debug">
        <span>state: {activeCall.state}</span>
        <span>score: {activeCall.riskScore}</span>
        <span>risk: {activeCall.riskLevel.toUpperCase()}</span>
        {activeCall.timeWasted ? (
          <span>
            time wasted: {formatMmSs(displaySeconds(activeCall.timeWasted, tick))} / {formatMmSs(activeCall.timeWasted.limitSeconds)}
          </span>
        ) : null}
        {activeCall.flags.length > 0 ? <span>flags: {activeCall.flags.join(", ")}</span> : null}
      </div>
    ) : null;

  return (
    <PhoneView
      family={selectedHousehold?.family_name ?? null}
      subLine={subLine}
      inCall={active}
      risk={activeCall ? riskView(activeCall.riskLevel, activeCall.riskScore) : null}
      onHangUp={handleHangUp}
      messages={viewMessages}
      staggerCount={1}
      emptyHint="Pick a household and press Call to begin."
      startForm={startForm}
      callbackCard={callbackCard}
      input={
        active ? (
          <InputBar
            text={inputText}
            onTextChange={setInputText}
            onSend={() => {
              void handleSend();
            }}
            sending={sending}
            voiceSupported={voiceSupported}
            listening={listening}
            onToggleTalk={toggleTalk}
            interim={interim}
            note={voiceNote}
          />
        ) : null
      }
      debug={debug}
      alertName={person ? firstName(person.name) : null}
      people={people.map((m) => firstName(m.name))}
      onPickPerson={(name) => setPersonName(people.find((m) => firstName(m.name) === name)?.name ?? null)}
      sms={sms}
      smsStamp={smsStamp}
      latestAlertId={since !== null ? (shown[shown.length - 1]?.id ?? null) : null}
    />
  );
}