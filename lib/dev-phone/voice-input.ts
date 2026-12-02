/**
 * lib/dev-phone/voice-input.ts
 *
 * Framework-free wrapper around the browser's Web Speech recognition for
 * /dev/phone, so every failure path is handled in one place and can be tested
 * with a fake recognition class.
 *
 * Browsers differ a lot: Chrome and Edge work; Opera, Brave, Firefox and some
 * Safari versions either lack the API or start it and never return anything.
 * So a session always ends in exactly one of two ways:
 *   - onFinal(text)      a transcript to send as a turn
 *   - onMessage(text)    a short note for the user (never silence)
 * and onListening(false) is always called first, so the UI cannot get stuck.
 */

export const MSG_UNSUPPORTED =
  "Voice input isn't supported in this browser - type instead (Chrome or Edge support voice).";
export const MSG_DIDNT_CATCH = "Didn't catch that - try again or type it.";
export const MSG_MIC_BLOCKED =
  "Microphone access is blocked - allow it in the browser, or type instead.";

/** Stop listening if nothing at all was heard within this many milliseconds. */
export const NO_RESULT_TIMEOUT_MS = 8000;

// Types for what we use. The TS "dom" lib does not declare SpeechRecognition.
export interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}
export interface SpeechRecognitionResult {
  readonly length: number;
  readonly isFinal: boolean;
  readonly [index: number]: SpeechRecognitionAlternative;
}
export interface SpeechRecognitionResultList {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResult;
}
export interface SpeechRecognitionEvent extends Event {
  readonly results: SpeechRecognitionResultList;
  readonly resultIndex: number;
}
export interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
}
export interface SpeechRecognitionInstance extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((ev: SpeechRecognitionEvent) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEvent) => void) | null;
  onend: ((ev: Event) => void) | null;
}
export interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionInstance;
}
declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

type RecognitionHost = {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

/** The recognition class this browser offers, or null (feature detection). */
export function getRecognitionCtor(host: RecognitionHost | undefined): SpeechRecognitionConstructor | null {
  if (!host) return null;
  const ctor = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return typeof ctor === "function" ? ctor : null;
}

export interface VoiceInputEvents {
  /** true when listening starts, false when it ends for any reason. */
  onListening(listening: boolean): void;
  /** Live transcript while the user is speaking; "" when it clears. */
  onInterim(text: string): void;
  /** The final transcript, to be sent as a turn. */
  onFinal(text: string): void;
  /** A short message to show the user when nothing usable was heard. */
  onMessage(text: string): void;
}

export interface VoiceHandle {
  /** User pressed Talk again: stop and use what was heard so far. */
  stop(): void;
  /** Drop the session without a message or a result (hang up, send, unmount). */
  cancel(): void;
}

export interface VoiceTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}
const realTimers: VoiceTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

function errorMessage(code: string): string {
  return code === "not-allowed" || code === "service-not-allowed" ? MSG_MIC_BLOCKED : MSG_DIDNT_CATCH;
}

function attempt(fn: () => void): void {
  try {
    fn();
  } catch {
    /* already stopped, or not started: nothing to do */
  }
}

export function startVoiceInput(
  Ctor: SpeechRecognitionConstructor,
  events: VoiceInputEvents,
  options: { timeoutMs?: number; timers?: VoiceTimers; lang?: string } = {},
): VoiceHandle {
  const timers = options.timers ?? realTimers;
  const timeoutMs = options.timeoutMs ?? NO_RESULT_TIMEOUT_MS;
  let done = false;
  let heardAnything = false;
  let lastInterim = "";
  let timer: unknown = null;

  const recognition = new Ctor();
  recognition.lang = options.lang ?? "en-CA";
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  /** Ends the session once. Everything after the first call is ignored. */
  const finish = (): boolean => {
    if (done) return false;
    done = true;
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    events.onListening(false);
    events.onInterim("");
    return true;
  };
  const giveUp = (message: string) => {
    if (!finish()) return;
    attempt(() => recognition.abort());
    events.onMessage(message);
  };

  recognition.onresult = (ev) => {
    if (done) return;
    heardAnything = true;
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
    let finalText = "";
    let interimText = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const result = ev.results[i];
      const text = result?.[0]?.transcript ?? "";
      if (result?.isFinal) finalText += text;
      else interimText += text;
    }
    finalText = finalText.trim();
    if (finalText) {
      if (!finish()) return;
      attempt(() => recognition.stop());
      events.onFinal(finalText);
      return;
    }
    lastInterim = interimText.trim();
    events.onInterim(lastInterim);
  };

  recognition.onerror = (ev) => {
    // Our own abort() after a timeout already ended the session: ignored by `done`.
    if (done) return;
    // "no-speech" and "aborted" can arrive after an interim transcript; keep it.
    if (lastInterim && ev.error !== "not-allowed" && ev.error !== "service-not-allowed") {
      if (!finish()) return;
      events.onFinal(lastInterim);
      return;
    }
    giveUp(errorMessage(ev.error));
  };

  recognition.onend = () => {
    if (done) return;
    // Some browsers only ever give interim text: use what was heard.
    if (lastInterim) {
      if (!finish()) return;
      events.onFinal(lastInterim);
      return;
    }
    giveUp(MSG_DIDNT_CATCH);
  };

  events.onListening(true);
  events.onInterim("");
  try {
    recognition.start();
  } catch {
    giveUp(MSG_DIDNT_CATCH);
    return { stop() {}, cancel() {} };
  }
  timer = timers.setTimeout(() => {
    if (!heardAnything) giveUp(MSG_DIDNT_CATCH);
  }, timeoutMs);

  return {
    stop() {
      if (done) return;
      attempt(() => recognition.stop()); // onresult/onend/onerror decide the outcome
    },
    cancel() {
      if (!finish()) return;
      attempt(() => recognition.abort());
    },
  };
}
