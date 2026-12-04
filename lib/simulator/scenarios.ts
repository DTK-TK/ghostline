/**
 * lib/simulator/scenarios.ts
 *
 * Simulator scenarios. Each scenario points at one of the 30 fixtures in
 * tests/fixtures/*.json (imported, never copied), so the demo and the test
 * suite share one source of caller lines.
 *
 * The server owns every line. The client sends only a scenario id and a step
 * index. The safe word is never stored here: a "correct" safe word step is
 * resolved from SIMULATOR_SAFE_WORD at run time (see run.ts).
 */

import scams from "@/tests/fixtures/scams.json";
import legitimate from "@/tests/fixtures/legitimate.json";

export type ExpectedLevel = "low" | "medium" | "high";
export type CallbackAnswer = "denied" | "confirmed" | "no_answer";

interface Fixture {
  id: string;
  category: string;
  caller: string[];
  expectedLevel: ExpectedLevel;
  safeWordCorrect?: boolean;
}

export type ScenarioLine =
  | { kind: "speech"; text: string; callbackAnswer?: CallbackAnswer }
  | { kind: "safe_word"; safeWord: "correct" | "wrong"; callbackAnswer?: CallbackAnswer };

export interface Scenario {
  id: string;
  label: string;
  fixtureId: string;
  expectedLevel: ExpectedLevel;
  lines: ScenarioLine[];
}

const FIXTURES: Fixture[] = [...(scams as Fixture[]), ...(legitimate as Fixture[])];

function fixture(id: string): Fixture {
  const f = FIXTURES.find((x) => x.id === id);
  if (!f) throw new Error(`Simulator fixture not found: ${id}`);
  return f;
}

function fromFixture(
  id: string,
  label: string,
  fixtureId: string,
  extra: ScenarioLine[] = [],
): Scenario {
  const f = fixture(fixtureId);
  return {
    id,
    label,
    fixtureId,
    expectedLevel: f.expectedLevel,
    lines: [...f.caller.map((text): ScenarioLine => ({ kind: "speech", text })), ...extra],
  };
}

/**
 * The real grandchild's opening line in both real-grandchild scenarios. It names a
 * seeded family member (Alex Sun), so the callback phones Alex and "Alex confirmed"
 * matches what the caller said. Only the scenarios use it: the fixture keeps its
 * own line for the detection evaluation.
 */
export const GRANDCHILD_OPENING_LINE = "Hi Grandma, it's Alex. I'm coming to visit on Saturday.";

function withOpeningLine(s: Scenario, text: string): Scenario {
  const [, ...rest] = s.lines;
  return { ...s, lines: [{ kind: "speech", text }, ...rest] };
}

function withSafeWordAfterFirstLine(s: Scenario): Scenario {
  const [first, ...rest] = s.lines;
  return { ...s, lines: [first!, { kind: "safe_word", safeWord: "correct" }, ...rest] };
}

/**
 * The family member's scripted answer, recorded after the first caller line
 * (where a real call would start the callback check). Press 1 = denied,
 * press 2 = confirmed. No call is placed.
 */
function withCallbackAnswer(s: Scenario, answer: CallbackAnswer): Scenario {
  const [first, ...rest] = s.lines;
  return { ...s, lines: [{ ...first!, callbackAnswer: answer }, ...rest] };
}

/**
 * Lines a scammer keeps saying once the persona has the call. They give the
 * time-waster at least three persona turns after the scripted pitch. When the
 * household has the persona off, the call is blocked before they are used.
 */
export const PERSONA_FILLER_LINES: readonly string[] = [
  "Hello? Are you still there? I need your help right now.",
  "Please, ma'am, just listen to me. This is very important.",
  "I am still waiting for you to do what I asked.",
];

function withPersonaLines(s: Scenario): Scenario {
  return {
    ...s,
    lines: [...s.lines, ...PERSONA_FILLER_LINES.map((text): ScenarioLine => ({ kind: "speech", text }))],
  };
}

/** The doctor's office's last line: it asks for nothing and ends the call politely. */
export const DOCTOR_CLOSING_LINE = "That is all from us. Thank you, and have a good day.";
/** Scenario ids are lowercase letters only, so they survive inside a call sid. */
export const SCENARIOS: Record<string, Scenario> = {
  // The grandparent scammer claims to be family: the family member says it is not them.
  grandparent: withPersonaLines(
    withCallbackAnswer(fromFixture("grandparent", "Grandparent scam", "scam-grandparent-1"), "denied"),
  ),
  cra: withPersonaLines(fromFixture("cra", "CRA tax scam", "scam-cra-1")),
  bank: withPersonaLines(fromFixture("bank", "Bank and tech support scam", "scam-bank-1")),
  // A full legitimate call: the fixture's two lines plus a closing one. An unknown caller
  // is screened for three caller turns and then a message is taken, so three lines are what
  // let this call finish on its own (LOW, ended) instead of being cut off after two.
  doctor: fromFixture("doctor", "Legitimate doctor's office", "legit-doctor-1", [
    { kind: "speech", text: DOCTOR_CLOSING_LINE },
  ]),
  // The safe word follows the family claim, as a real grandchild would answer
  // the challenge. Appending it after the fixture lines would make the second
  // fixture line the (wrong) first attempt.
  // The real grandchild, put through by the safe word: the family member does
  // not answer the callback, so the grandchild answers the challenge.
  grandchild: withCallbackAnswer(
    withSafeWordAfterFirstLine(
      withOpeningLine(fromFixture("grandchild", "Real grandchild with the safe word", "legit-grandchild-1"), GRANDCHILD_OPENING_LINE),
    ),
    "no_answer",
  ),
  // The same opening line, but the family member presses 2 (it is them): the
  // confirmed callback puts the call through before the safe word is needed.
  familyconfirms: withCallbackAnswer(
    withSafeWordAfterFirstLine(
      withOpeningLine(fromFixture("familyconfirms", "Real grandchild (family confirms)", "legit-grandchild-1"), GRANDCHILD_OPENING_LINE),
    ),
    "confirmed",
  ),
};

export function getScenario(id: string): Scenario | null {
  return Object.prototype.hasOwnProperty.call(SCENARIOS, id) ? SCENARIOS[id]! : null;
}

export function listScenarios(): Array<Pick<Scenario, "id" | "label">> {
  return Object.values(SCENARIOS).map(({ id, label }) => ({ id, label }));
}
