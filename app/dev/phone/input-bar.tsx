/**
 * app/dev/phone/input-bar.tsx
 *
 * The caller's input row on /dev/phone, styled like TryCall.dc.html: a text box
 * and Send button that are always there (Enter sends), plus an icon Talk button
 * only where the browser has speech recognition. Presentational: all state
 * lives in phone-client.tsx.
 */
import { MSG_UNSUPPORTED } from "@/lib/dev-phone/voice-input";
import s from "./trycall.module.css";

export interface InputBarProps {
  text: string;
  onTextChange(text: string): void;
  onSend(): void;
  sending: boolean;
  /** null until the browser has been checked (first client render). */
  voiceSupported: boolean | null;
  listening: boolean;
  onToggleTalk(): void;
  /** Live transcript while listening. */
  interim: string;
  /** Short message after a failed or empty voice attempt. */
  note: string;
}

export function InputBar(p: InputBarProps) {
  return (
    <>
      {/* Always rendered so screen readers announce changes. */}
      <p aria-live="polite" data-testid="voice-status" className={s.voiceNote}>
        {p.listening
          ? p.interim
            ? `Hearing: ${p.interim}`
            : "Listening... speak now."
          : p.voiceSupported === false
            ? MSG_UNSUPPORTED
            : p.note}
      </p>
      <div className={s.inputRow}>
        <label htmlFor="say" className={s.srOnly}>
          What the caller says
        </label>
        <input
          id="say"
          type="text"
          className={s.input}
          value={p.text}
          onChange={(e) => p.onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              p.onSend();
            }
          }}
          disabled={p.sending}
          placeholder="Type what you'd say and press Enter"
        />
        {p.voiceSupported === true && (
          <button
            type="button"
            aria-label="Talk"
            aria-pressed={p.listening}
            className={`${s.talk} ${p.listening ? s.talkOn : ""}`}
            onClick={p.onToggleTalk}
            disabled={p.sending}
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <rect x="9" y="2" width="6" height="12" rx="3" />
              <path d="M5 10a7 7 0 0 0 14 0M12 17v5" />
            </svg>
          </button>
        )}
        <button type="button" className={s.send} onClick={p.onSend} disabled={p.sending || !p.text.trim()}>
          {p.sending ? "..." : "Send"}
        </button>
      </div>
    </>
  );
}
