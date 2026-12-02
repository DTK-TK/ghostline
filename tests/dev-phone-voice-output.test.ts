/**
 * Grandma speaks as an older woman on /dev/phone: a female voice is picked from
 * speechSynthesis.getVoices() (never the OS default man), after the voices have
 * loaded, at rate 0.9 and pitch 1.1.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  FALLBACK_NAME_WORDS,
  PREFERRED_VOICES,
  SPEECH_PITCH,
  SPEECH_RATE,
  VOICES_TIMEOUT_MS,
  createVoiceOutput,
  loadVoices,
  pickVoice,
  type UtteranceLike,
  type VoiceLike,
} from "@/lib/dev-phone/voice-output";

const v = (name: string, lang = "en-US", isDefault = false): VoiceLike => ({ name, lang, default: isDefault });

// Fake voice lists, as the browsers report them.
const WINDOWS_CLASSIC = [
  v("Microsoft David - English (United States)", "en-US", true),
  v("Microsoft Mark - English (United States)"),
  v("Microsoft Zira - English (United States)"),
  v("Microsoft Hortense - French (France)", "fr-FR"),
];
const WINDOWS_EDGE = [
  v("Microsoft David - English (United States)", "en-US", true),
  v("Microsoft Zira - English (United States)"),
  v("Microsoft Jenny Online (Natural) - English (United States)"),
  v("Microsoft Aria Online (Natural) - English (United States)"),
];
const MAC = [
  v("Alex", "en-US", true),
  v("Daniel", "en-GB"),
  v("Fred", "en-US"),
  v("Victoria", "en-US"),
  v("Karen", "en-AU"),
  v("Samantha", "en-US"),
  v("Thomas", "fr-FR"),
];
const CHROME = [
  v("Google US English", "en-US"),
  v("Google UK English Male", "en-GB"),
  v("Google UK English Female", "en-GB"),
  v("Google español", "es-ES"),
];
const NONE_FEMALE = [v("Microsoft David - English (United States)", "en-US", true), v("Microsoft Mark - English (United States)"), v("Daniel", "en-GB")];

describe("pickVoice", () => {
  it("Windows (classic): Zira, not the default David", () => {
    const pick = pickVoice(WINDOWS_CLASSIC);
    expect(pick.voice?.name).toBe("Microsoft Zira - English (United States)");
    expect(pick.reason).toBe("preferred");
  });

  it("Windows (Edge): Aria Online (Natural) wins over Jenny and Zira", () => {
    expect(pickVoice(WINDOWS_EDGE).voice?.name).toBe("Microsoft Aria Online (Natural) - English (United States)");
    expect(pickVoice(WINDOWS_EDGE.filter((x) => !x.name.includes("Aria"))).voice?.name).toContain("Jenny Online (Natural)");
    expect(pickVoice(WINDOWS_EDGE.filter((x) => !/Aria|Jenny/.test(x.name))).voice?.name).toContain("Zira");
  });

  it("Mac: Samantha first, then Karen, Moira, Tessa, Victoria", () => {
    expect(pickVoice(MAC).voice?.name).toBe("Samantha");
    let rest = MAC.filter((x) => x.name !== "Samantha");
    expect(pickVoice(rest).voice?.name).toBe("Karen");
    rest = rest.filter((x) => x.name !== "Karen").concat(v("Tessa", "en-ZA"), v("Moira", "en-IE"));
    expect(pickVoice(rest).voice?.name).toBe("Moira");
    rest = rest.filter((x) => x.name !== "Moira");
    expect(pickVoice(rest).voice?.name).toBe("Tessa");
    rest = rest.filter((x) => x.name !== "Tessa");
    expect(pickVoice(rest).voice?.name).toBe("Victoria");
  });

  it("Chrome: Google UK English Female beats Google US English; never the Male voice", () => {
    expect(pickVoice(CHROME).voice?.name).toBe("Google UK English Female");
    expect(pickVoice(CHROME.filter((x) => !x.name.includes("Female"))).voice?.name).toBe("Google US English");
    expect(pickVoice([v("Google UK English Male", "en-GB")]).voice).toBeNull();
  });

  it("the order is exactly the one asked for", () => {
    expect([...PREFERRED_VOICES]).toEqual([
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
    ]);
    // Walking down the list, each entry wins as soon as everything above it is gone.
    const all = PREFERRED_VOICES.map((name) => v(name));
    for (let i = 0; i < all.length; i++) expect(pickVoice(all.slice(i)).voice?.name).toBe(PREFERRED_VOICES[i]);
  });

  it("no preferred voice: any English voice with Female, Zira, Aria, Jenny or Samantha in its name", () => {
    const pick = pickVoice([v("Microsoft David"), v("Acme English Female (Test)"), v("Other")]);
    expect(pick).toMatchObject({ reason: "fallback-name" });
    expect(pick.voice?.name).toBe("Acme English Female (Test)");
    expect(pickVoice([v("Zira Pro", "en-GB")]).reason).toBe("fallback-name");
    expect([...FALLBACK_NAME_WORDS]).toEqual(["Female", "Zira", "Aria", "Jenny", "Samantha"]);
  });

  it("a non-English voice is never chosen, even with a preferred name", () => {
    expect(pickVoice([v("Samantha", "fr-FR"), v("Acme Female", "de-DE")]).voice).toBeNull();
    expect(pickVoice([v("Karen", "en_AU")]).voice?.name).toBe("Karen"); // Android-style en_AU
  });

  it("no female voice at all: the default (null: leave the voice unset)", () => {
    expect(pickVoice(NONE_FEMALE)).toEqual({ voice: null, reason: "default" });
    expect(pickVoice([])).toEqual({ voice: null, reason: "default" });
  });

  it("property: never returns a voice that is not English or not in the list", () => {
    const voiceArb = fc.record({
      name: fc.constantFrom(...PREFERRED_VOICES, "Microsoft David", "Alex", "Acme Female", "Plain"),
      lang: fc.constantFrom("en-US", "en-GB", "fr-FR", "de-DE", "en_AU"),
    });
    fc.assert(
      fc.property(fc.array(voiceArb, { maxLength: 12 }), (voices) => {
        const pick = pickVoice(voices);
        if (pick.voice) {
          expect(voices).toContain(pick.voice);
          expect(pick.voice.lang.toLowerCase().replace("_", "-").startsWith("en")).toBe(true);
        }
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// A fake speechSynthesis
// ---------------------------------------------------------------------------
class FakeUtterance implements UtteranceLike<VoiceLike> {
  voice: VoiceLike | null = null;
  lang = "";
  rate = 1;
  pitch = 1;
  constructor(public text: string) {}
}

function fakeSynth(initial: VoiceLike[]) {
  let voices = initial;
  const listeners = new Set<() => void>();
  const spoken: FakeUtterance[] = [];
  const events: string[] = [];
  const synth = {
    getVoices: vi.fn(() => voices),
    speak: vi.fn((u: FakeUtterance) => {
      events.push("speak");
      spoken.push(u);
    }),
    cancel: vi.fn(() => {
      events.push("cancel");
    }),
    addEventListener: vi.fn((_type: string, l: () => void) => {
      listeners.add(l);
    }),
    removeEventListener: vi.fn((_type: string, l: () => void) => {
      listeners.delete(l);
    }),
  };
  return {
    synth,
    spoken,
    events,
    listeners,
    /** The browser finishes loading voices and fires "voiceschanged". */
    load(next: VoiceLike[]) {
      voices = next;
      [...listeners].forEach((l) => l());
    },
    /** Voices appear without any event (some browsers never fire it). */
    setVoices(next: VoiceLike[]) {
      voices = next;
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("loadVoices", () => {
  it("returns at once when voices are already there", async () => {
    const f = fakeSynth(WINDOWS_CLASSIC);
    await expect(loadVoices(f.synth)).resolves.toBe(WINDOWS_CLASSIC);
    expect(f.synth.addEventListener).not.toHaveBeenCalled();
  });

  it("waits for voiceschanged, then returns the voices and removes its listener", async () => {
    const f = fakeSynth([]);
    let done = false;
    const p = loadVoices(f.synth).then((x) => ((done = true), x));
    await vi.advanceTimersByTimeAsync(500);
    expect(done).toBe(false);
    f.load(MAC);
    await expect(p).resolves.toBe(MAC);
    expect(f.listeners.size).toBe(0);
  });

  it("falls back after 1 second when voiceschanged never fires", async () => {
    expect(VOICES_TIMEOUT_MS).toBe(1000);
    const f = fakeSynth([]);
    let done = false;
    const p = loadVoices(f.synth).then((x) => ((done = true), x));
    await vi.advanceTimersByTimeAsync(999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toEqual([]);
    expect(f.listeners.size).toBe(0);
  });

  it("the fallback uses voices that arrived without an event", async () => {
    const f = fakeSynth([]);
    const p = loadVoices(f.synth);
    f.setVoices(CHROME);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toBe(CHROME);
  });

  it("works on a synth without addEventListener (timeout only)", async () => {
    const f = fakeSynth([]);
    const bare = { getVoices: f.synth.getVoices };
    const p = loadVoices(bare);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toEqual([]);
  });
});

describe("createVoiceOutput", () => {
  it("speaks with the female voice, rate 0.9 and pitch 1.1", async () => {
    const f = fakeSynth(WINDOWS_CLASSIC);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    await out.speak("Oh my, hold on dear.");
    expect(f.spoken).toHaveLength(1);
    const u = f.spoken[0]!;
    expect(u.text).toBe("Oh my, hold on dear.");
    expect(u.voice?.name).toContain("Zira");
    expect(u.lang).toBe("en-US");
    expect(u.rate).toBe(SPEECH_RATE);
    expect(u.pitch).toBe(SPEECH_PITCH);
    expect([SPEECH_RATE, SPEECH_PITCH]).toEqual([0.9, 1.1]);
  });

  it("waits for voiceschanged before the first line, so the right voice is used", async () => {
    const f = fakeSynth([]);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    const speaking = out.speak("Hello dear.");
    await vi.advanceTimersByTimeAsync(300);
    expect(f.spoken).toHaveLength(0); // still waiting; not spoken with the default voice
    f.load(MAC);
    await speaking;
    expect(f.spoken[0]!.voice?.name).toBe("Samantha");
  });

  it("speaks after the 1 second fallback if the event never comes", async () => {
    const f = fakeSynth([]);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    const speaking = out.speak("Hello dear.");
    await vi.advanceTimersByTimeAsync(1000);
    await speaking;
    expect(f.spoken).toHaveLength(1);
    expect(f.spoken[0]!.voice).toBeNull(); // no voices known: browser default
    expect(f.spoken[0]!.rate).toBe(0.9);
    expect(f.spoken[0]!.pitch).toBe(1.1);
  });

  it("caches the choice: later lines do not look at the voice list again", async () => {
    const f = fakeSynth(CHROME);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    await out.speak("One.");
    const calls = f.synth.getVoices.mock.calls.length;
    f.setVoices(WINDOWS_EDGE); // a later change does not switch the voice mid-call
    await out.speak("Two.");
    await out.speak("Three.");
    expect(f.synth.getVoices.mock.calls.length).toBe(calls);
    expect(f.spoken.map((u) => u.voice?.name)).toEqual(Array(3).fill("Google UK English Female"));
  });

  it("with no voices it does not make every line wait, and uses voices that show up later", async () => {
    const f = fakeSynth([]);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    const first = out.speak("One.");
    await vi.advanceTimersByTimeAsync(1000);
    await first;
    await out.speak("Two."); // immediate: no second 1 s wait
    expect(f.spoken).toHaveLength(2);
    f.setVoices(MAC);
    await out.speak("Three.");
    expect(f.spoken[2]!.voice?.name).toBe("Samantha");
    expect(f.spoken[0]!.voice).toBeNull();
  });

  it("a browser with no female voice speaks with the default voice but still slowly and softly", async () => {
    const f = fakeSynth(NONE_FEMALE);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    await out.speak("Hello dear.");
    expect(f.spoken[0]!.voice).toBeNull();
    expect(f.spoken[0]!.rate).toBe(0.9);
    expect(f.spoken[0]!.pitch).toBe(1.1);
  });

  it("cancels the line being spoken before the next one starts", async () => {
    const f = fakeSynth(MAC);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    await out.speak("One.");
    await out.speak("Two.");
    expect(f.events).toEqual(["cancel", "speak", "cancel", "speak"]);
  });

  it("a line still waiting for voices is dropped when the call is cancelled (hang up)", async () => {
    const f = fakeSynth([]);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    const speaking = out.speak("Hello dear.");
    out.cancel();
    f.load(MAC);
    await speaking;
    expect(f.spoken).toHaveLength(0);
  });

  it("ignores empty text", async () => {
    const f = fakeSynth(MAC);
    const out = createVoiceOutput(f.synth, FakeUtterance);
    await out.speak("   ");
    expect(f.spoken).toHaveLength(0);
    expect(f.synth.cancel).not.toHaveBeenCalled();
  });
});
