/**
 * lib/dev-phone/voice-output.ts
 *
 * Grandma's voice on /dev/phone. The OS default speechSynthesis voice is a man
 * on many Windows machines, so Ghostline picks a female English voice itself,
 * speaks slowly (rate 0.9) and a little higher (pitch 1.1), like a gentle
 * older lady.
 *
 * Pure and framework-free: the synth and utterance class are passed in, so the
 * picking, the asynchronous loading and the cache are tested with fakes.
 *
 * Browsers load voices asynchronously: getVoices() is often empty at first and
 * "voiceschanged" fires later (or never). loadVoices() waits for that event,
 * with a 1 second fallback, and the choice is cached once voices were seen.
 */

/** Female voices in order of preference. A voice matches when its name contains the entry. */
export const PREFERRED_VOICES: readonly string[] = [
  "Microsoft Aria Online (Natural)",
  "Microsoft Jenny Online (Natural)",
  "Microsoft Zira",
  "Google UK English Female",
  "Google US English",
  "Samantha",
  "Karen",
  "Moira",
  "Tessa",
  "Victoria",
];

/** Second choice: any English voice whose name contains one of these. */
export const FALLBACK_NAME_WORDS: readonly string[] = ["Female", "Zira", "Aria", "Jenny", "Samantha"];

export const SPEECH_RATE = 0.9;
export const SPEECH_PITCH = 1.1;
/** How long to wait for "voiceschanged" before using whatever is there. */
export const VOICES_TIMEOUT_MS = 1000;

export interface VoiceLike {
  readonly name: string;
  readonly lang: string;
  readonly default?: boolean;
}

export type VoicePick<V extends VoiceLike> =
  | { voice: V; reason: "preferred" | "fallback-name" }
  /** No female voice found: leave the voice unset, so the browser default is used. */
  | { voice: null; reason: "default" };

function isEnglish(voice: VoiceLike): boolean {
  return voice.lang.toLowerCase().replace(/_/g, "-").startsWith("en");
}

function nameHas(voice: VoiceLike, part: string): boolean {
  return voice.name.toLowerCase().includes(part.toLowerCase());
}

/** The voice Ghostline speaks with. Pure. */
export function pickVoice<V extends VoiceLike>(voices: readonly V[]): VoicePick<V> {
  const english = voices.filter(isEnglish);
  for (const wanted of PREFERRED_VOICES) {
    const hit = english.find((v) => nameHas(v, wanted));
    if (hit) return { voice: hit, reason: "preferred" };
  }
  const fallback = english.find((v) => FALLBACK_NAME_WORDS.some((w) => nameHas(v, w)));
  if (fallback) return { voice: fallback, reason: "fallback-name" };
  return { voice: null, reason: "default" };
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export interface SynthLike<V extends VoiceLike, U> {
  getVoices(): V[];
  speak(utterance: U): void;
  cancel(): void;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

export interface Timers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}
const realTimers: Timers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * The voices, once they are available: at once when getVoices() already has
 * some, else after "voiceschanged", else after 1 second with whatever exists
 * (possibly none). Never rejects.
 */
export function loadVoices<V extends VoiceLike>(
  synth: Pick<SynthLike<V, unknown>, "getVoices" | "addEventListener" | "removeEventListener">,
  options: { timeoutMs?: number; timers?: Timers } = {},
): Promise<V[]> {
  const now = synth.getVoices();
  if (now.length > 0) return Promise.resolve(now);
  const timers = options.timers ?? realTimers;
  return new Promise<V[]>((resolve) => {
    let finished = false;
    let timer: unknown = null;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (timer !== null) timers.clearTimeout(timer);
      synth.removeEventListener?.("voiceschanged", finish);
      resolve(synth.getVoices());
    };
    synth.addEventListener?.("voiceschanged", finish);
    timer = timers.setTimeout(finish, options.timeoutMs ?? VOICES_TIMEOUT_MS);
  });
}

// ---------------------------------------------------------------------------
// Speaking
// ---------------------------------------------------------------------------

export interface UtteranceLike<V extends VoiceLike> {
  voice: V | null;
  lang: string;
  rate: number;
  pitch: number;
}

export interface VoiceOutput {
  /** Speak one line in Grandma's voice, replacing anything still being said. */
  speak(text: string): Promise<void>;
  /** Stop speaking now. */
  cancel(): void;
}

/**
 * A speaker that picks the voice once voices have loaded and caches the
 * choice. If no voices were ever seen (a browser without any), it speaks with
 * the default voice and looks again on the next line, so a late arrival is used.
 */
export function createVoiceOutput<V extends VoiceLike, U extends UtteranceLike<V>>(
  synth: SynthLike<V, U>,
  Utterance: new (text: string) => U,
  options: { timeoutMs?: number; timers?: Timers } = {},
): VoiceOutput {
  let cached: VoicePick<V> | null = null;
  let loading: Promise<V[]> | null = null;
  let waitedOnce = false;
  /** Bumped by cancel(): a line that was still waiting for voices when the call ended is not spoken. */
  let epoch = 0;

  async function choose(): Promise<VoicePick<V>> {
    if (cached) return cached;
    // After one full wait found nothing, do not make every line wait again: look right now.
    const voices = waitedOnce ? synth.getVoices() : await (loading ??= loadVoices(synth, options));
    waitedOnce = true;
    loading = null;
    const pick = pickVoice(voices);
    if (voices.length > 0) cached = pick; // cache only a choice made from real voices
    return pick;
  }

  return {
    async speak(text: string): Promise<void> {
      if (!text.trim()) return;
      const startedAt = epoch;
      const pick = await choose();
      if (epoch !== startedAt) return;
      synth.cancel();
      const utterance = new Utterance(text);
      if (pick.voice) {
        utterance.voice = pick.voice;
        utterance.lang = pick.voice.lang;
      } else {
        utterance.lang = "en-US";
      }
      utterance.rate = SPEECH_RATE;
      utterance.pitch = SPEECH_PITCH;
      synth.speak(utterance);
    },
    cancel(): void {
      epoch += 1;
      synth.cancel();
    },
  };
}
