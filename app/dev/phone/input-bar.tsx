/**
 * app/dev/phone/input-bar.tsx
 *
 * The caller's input row on /dev/phone: a text box and Send button that are
 * always there (Enter sends), plus a Talk button only where the browser has
 * speech recognition. Presentational: all state lives in phone-client.tsx.
 * Uses the shadcn Button and Input at 16px text (ui rule).
 */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MSG_UNSUPPORTED } from "@/lib/dev-phone/voice-input";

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
    <div className="px-4 py-3 bg-zinc-900 border-t border-zinc-800 shrink-0 space-y-2">
      {/* Always rendered so screen readers announce changes. */}
      <p aria-live="polite" data-testid="voice-status" className="min-h-6 text-base text-zinc-300">
        {p.listening
          ? p.interim
            ? `Hearing: ${p.interim}`
            : "Listening... speak now."
          : p.voiceSupported === false
            ? MSG_UNSUPPORTED
            : p.note}
      </p>
      <div className="flex items-center gap-2">
        <Input
          type="text"
          value={p.text}
          onChange={(e) => p.onTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              p.onSend();
            }
          }}
          disabled={p.sending}
          className="h-10 flex-1 font-mono text-base md:text-base"
          placeholder="Type what the caller says and press Enter"
          aria-label="Caller speech input"
        />
        {p.voiceSupported === true && (
          <Button
            type="button"
            variant={p.listening ? "destructive" : "secondary"}
            onClick={p.onToggleTalk}
            disabled={p.sending}
            aria-pressed={p.listening}
            className="h-10 px-4 text-base"
          >
            {p.listening ? "Listening... (tap to stop)" : "Talk"}
          </Button>
        )}
        <Button
          type="button"
          onClick={p.onSend}
          disabled={p.sending || !p.text.trim()}
          className="h-10 px-4 text-base"
        >
          {p.sending ? "..." : "Send"}
        </Button>
      </div>
    </div>
  );
}
