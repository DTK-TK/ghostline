/**
 * /dev/phone voice and typed input:
 *  - typed text goes through the same /api/dev/phone/turn flow as speech
 *  - unsupported browsers get the "type instead" message and no Talk button
 *  - recognition errors, empty ends and the 8 second timeout reset listening
 *  - interim transcript is surfaced live
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { InputBar, type InputBarProps } from "@/app/dev/phone/input-bar";
import { TURN_ENDPOINT, postTurn } from "@/lib/dev-phone/post-turn";
import {
  MSG_DIDNT_CATCH,
  MSG_MIC_BLOCKED,
  MSG_UNSUPPORTED,
  NO_RESULT_TIMEOUT_MS,
  getRecognitionCtor,
  startVoiceInput,
  type SpeechRecognitionConstructor,
  type SpeechRecognitionErrorEvent,
  type SpeechRecognitionEvent,
  type SpeechRecognitionInstance,
} from "@/lib/dev-phone/voice-input";

// ---------------------------------------------------------------------------
// A fake recognition class the tests drive by hand.
// ---------------------------------------------------------------------------
class FakeRecognition extends EventTarget implements SpeechRecognitionInstance {
  static last: FakeRecognition;
  static startThrows = false;
  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  started = false;
  aborted = false;
  stopped = false;
  onresult: SpeechRecognitionInstance["onresult"] = null;
  onerror: SpeechRecognitionInstance["onerror"] = null;
  onend: SpeechRecognitionInstance["onend"] = null;
  constructor() {
    super();
    FakeRecognition.last = this;
  }
  start() {
    if (FakeRecognition.startThrows) throw new Error("InvalidStateError");
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
  abort() {
    this.aborted = true;
  }
  // test drivers
  say(transcript: string, isFinal: boolean) {
    const result = Object.assign([{ transcript, confidence: 1 }], { isFinal });
    this.onresult?.({ results: [result], resultIndex: 0 } as unknown as SpeechRecognitionEvent);
  }
  fail(error: string) {
    this.onerror?.({ error } as SpeechRecognitionErrorEvent);
  }
  end() {
    this.onend?.(new Event("end"));
  }
}
const Ctor = FakeRecognition as unknown as SpeechRecognitionConstructor;

function harness() {
  const log: string[] = [];
  const state = { listening: false, interim: "", messages: [] as string[], finals: [] as string[] };
  const events = {
    onListening: (b: boolean) => {
      state.listening = b;
      log.push(`listening:${b}`);
    },
    onInterim: (t: string) => {
      state.interim = t;
    },
    onFinal: (t: string) => {
      state.finals.push(t);
    },
    onMessage: (t: string) => {
      state.messages.push(t);
    },
  };
  return { state, events, log };
}

beforeEach(() => {
  vi.useFakeTimers();
  FakeRecognition.startThrows = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
describe("typed send uses the same turn endpoint as speech", () => {
  it("postTurn posts { callSid, speechResult } to /api/dev/phone/turn", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ reply: "Hello." }), { status: 200 }));
    const res = await postTurn<{ reply: string }>("DEV_1", "hi there", fetchFn as unknown as typeof fetch);
    expect(TURN_ENDPOINT).toBe("/api/dev/phone/turn");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/dev/phone/turn");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ callSid: "DEV_1", speechResult: "hi there" });
    expect(res.ok).toBe(true);
    expect(res.json.reply).toBe("Hello.");
  });

  it("a typed turn and a spoken final transcript produce identical requests", async () => {
    const fetchFn = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    // The component sends both through postTurn: typed text via Send/Enter,
    // speech via onFinal -> handleSend -> postTurn.
    const h = harness();
    startVoiceInput(Ctor, h.events);
    FakeRecognition.last.say("my name is sam", true);
    await postTurn("DEV_1", h.state.finals[0]!, fetchFn);
    await postTurn("DEV_1", "my name is sam", fetchFn);
    const calls = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls as [string, RequestInit][];
    expect(calls[0]).toEqual(calls[1]);
  });

  it("returns the error body on a non-OK answer (429 from the demo turn limit)", async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ error: "slow down" }), { status: 429 }));
    const res = await postTurn<{ error?: string }>("DEV_1", "hi", fetchFn as unknown as typeof fetch);
    expect(res.ok).toBe(false);
    expect(res.status).toBe(429);
    expect(res.json.error).toBe("slow down");
  });
});

// ---------------------------------------------------------------------------
describe("input bar rendering", () => {
  const props = (over: Partial<InputBarProps> = {}): InputBarProps => ({
    text: "",
    onTextChange: () => {},
    onSend: () => {},
    sending: false,
    voiceSupported: true,
    listening: false,
    onToggleTalk: () => {},
    interim: "",
    note: "",
    ...over,
  });
  const html = (over?: Partial<InputBarProps>) => renderToStaticMarkup(createElement(InputBar, props(over)));
  /** True when the Send button has a real disabled attribute (not just a disabled: class). */
  const sendDisabled = (out: string) => {
    const tag = [...out.matchAll(/<button[^>]*>/g)].at(-1)?.[0] ?? ""; // Send is the last button
    return /\sdisabled(=""|\s|>)/.test(tag);
  };

  it("always shows the text box and Send, with Talk when voice is supported", () => {
    const out = html();
    expect(out).toMatch(/<label for="say"[^>]*>What the caller says<\/label>/);
    expect(out).toContain('id="say"');
    expect(out).toContain(">Send<");
    expect(out).toContain('aria-label="Talk"');
  });

  it("unsupported browser: shows the type-instead message, hides Talk, keeps text box and Send", () => {
    const out = html({ voiceSupported: false });
    expect(out).toContain(
      "Voice input isn&#x27;t supported in this browser - type instead (Chrome or Edge support voice).",
    );
    expect(MSG_UNSUPPORTED).toBe(
      "Voice input isn't supported in this browser - type instead (Chrome or Edge support voice).",
    );
    expect(out).not.toContain('aria-label="Talk"');
    expect(out).toMatch(/<label for="say"[^>]*>What the caller says<\/label>/);
    expect(out).toContain('id="say"');
    expect(out).toContain(">Send<");
  });

  it("before detection finishes (null) it shows neither the message nor Talk", () => {
    const out = html({ voiceSupported: null });
    expect(out).not.toContain("Voice input");
    expect(out).not.toContain('aria-label="Talk"');
  });

  it("shows the live interim transcript while listening", () => {
    expect(html({ listening: true, interim: "my name is" })).toContain("Hearing: my name is");
    expect(html({ listening: true, interim: "" })).toContain("Listening... speak now.");
  });

  it("shows the note after a failed attempt, and Send is disabled for empty text", () => {
    const out = html({ note: MSG_DIDNT_CATCH });
    expect(out).toContain("Didn&#x27;t catch that - try again or type it.");
    expect(sendDisabled(out)).toBe(true);
  });

  it("Send is enabled when there is text", () => {
    expect(sendDisabled(html({ text: "hello" }))).toBe(false);
    expect(sendDisabled(html({ text: "hello", sending: true }))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe("feature detection", () => {
  it("finds SpeechRecognition or the webkit prefix, else null", () => {
    expect(getRecognitionCtor({ SpeechRecognition: Ctor })).toBe(Ctor);
    expect(getRecognitionCtor({ webkitSpeechRecognition: Ctor })).toBe(Ctor);
    expect(getRecognitionCtor({})).toBeNull();
    expect(getRecognitionCtor(undefined)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe("voice session", () => {
  it("starts listening, configures interim results, and shows interim text live", () => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    const r = FakeRecognition.last;
    expect(r.started).toBe(true);
    expect(r.interimResults).toBe(true);
    expect(r.continuous).toBe(false);
    expect(h.state.listening).toBe(true);
    r.say("my name is", false);
    expect(h.state.interim).toBe("my name is");
    r.say("my name is sam", false);
    expect(h.state.interim).toBe("my name is sam");
    expect(h.state.finals).toEqual([]);
  });

  it("a final result ends listening, clears interim and delivers the text once", () => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    const r = FakeRecognition.last;
    r.say("my name is", false);
    r.say("my name is sam", true);
    r.end(); // browsers fire onend after the result: must not add a message or a second send
    expect(h.state.listening).toBe(false);
    expect(h.state.interim).toBe("");
    expect(h.state.finals).toEqual(["my name is sam"]);
    expect(h.state.messages).toEqual([]);
  });

  it.each([
    ["no-speech", MSG_DIDNT_CATCH],
    ["network", MSG_DIDNT_CATCH],
    ["aborted", MSG_DIDNT_CATCH],
    ["audio-capture", MSG_DIDNT_CATCH],
    ["not-allowed", MSG_MIC_BLOCKED],
    ["service-not-allowed", MSG_MIC_BLOCKED],
  ])("error %s resets listening and shows a message", (code, message) => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    expect(h.state.listening).toBe(true);
    FakeRecognition.last.fail(code);
    FakeRecognition.last.end(); // the browser also fires onend after an error
    expect(h.state.listening).toBe(false);
    expect(h.state.interim).toBe("");
    expect(h.state.messages).toEqual([message]);
    expect(h.state.finals).toEqual([]);
    expect(h.log.at(-1)).toBe("listening:false");
  });

  it("onend with no result resets listening and shows the message", () => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    FakeRecognition.last.end();
    expect(h.state.listening).toBe(false);
    expect(h.state.messages).toEqual([MSG_DIDNT_CATCH]);
  });

  it("onend after only interim text uses that text instead of failing", () => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    FakeRecognition.last.say("hello grandma", false);
    FakeRecognition.last.end();
    expect(h.state.finals).toEqual(["hello grandma"]);
    expect(h.state.messages).toEqual([]);
    expect(h.state.listening).toBe(false);
  });

  it("no result within 8 seconds stops listening and shows the message", () => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    expect(NO_RESULT_TIMEOUT_MS).toBe(8000);
    vi.advanceTimersByTime(7999);
    expect(h.state.listening).toBe(true);
    vi.advanceTimersByTime(1);
    expect(h.state.listening).toBe(false);
    expect(h.state.messages).toEqual([MSG_DIDNT_CATCH]);
    expect(FakeRecognition.last.aborted).toBe(true);
    // the browser's late aborted/onend events add nothing
    FakeRecognition.last.fail("aborted");
    FakeRecognition.last.end();
    expect(h.state.messages).toEqual([MSG_DIDNT_CATCH]);
  });

  it("hearing something cancels the 8 second timeout", () => {
    const h = harness();
    startVoiceInput(Ctor, h.events);
    vi.advanceTimersByTime(3000);
    FakeRecognition.last.say("hel", false);
    vi.advanceTimersByTime(20000);
    expect(h.state.listening).toBe(true);
    expect(h.state.messages).toEqual([]);
  });

  it("a start() that throws resets listening and shows the message", () => {
    FakeRecognition.startThrows = true;
    const h = harness();
    startVoiceInput(Ctor, h.events);
    expect(h.state.listening).toBe(false);
    expect(h.state.messages).toEqual([MSG_DIDNT_CATCH]);
  });

  it("stop() asks the browser to stop and the result still arrives", () => {
    const h = harness();
    const handle = startVoiceInput(Ctor, h.events);
    handle.stop();
    expect(FakeRecognition.last.stopped).toBe(true);
    FakeRecognition.last.say("done", true);
    expect(h.state.finals).toEqual(["done"]);
  });

  it("cancel() ends listening quietly: no message, no result, no timer left", () => {
    const h = harness();
    const handle = startVoiceInput(Ctor, h.events);
    handle.cancel();
    FakeRecognition.last.end();
    vi.advanceTimersByTime(20000);
    expect(h.state.listening).toBe(false);
    expect(h.state.messages).toEqual([]);
    expect(h.state.finals).toEqual([]);
    expect(FakeRecognition.last.aborted).toBe(true);
  });

  it("a mic error after interim text keeps the text; a blocked mic does not", () => {
    const a = harness();
    startVoiceInput(Ctor, a.events);
    FakeRecognition.last.say("my name", false);
    FakeRecognition.last.fail("no-speech");
    expect(a.state.finals).toEqual(["my name"]);
    const b = harness();
    startVoiceInput(Ctor, b.events);
    FakeRecognition.last.say("my name", false);
    FakeRecognition.last.fail("not-allowed");
    expect(b.state.finals).toEqual([]);
    expect(b.state.messages).toEqual([MSG_MIC_BLOCKED]);
  });
});
