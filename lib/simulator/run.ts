/**
 * lib/simulator/run.ts
 *
 * startSimulation() creates a simulated call. nextStep() plays one scripted
 * caller line through processTurn(), the same path as real calls.
 *
 * - The server owns the text: nextStep takes only { callSid, index }.
 * - State lives in the database. The scenario comes from the call sid
 *   (SIM_<scenarioId>_<uuid>); the expected index is the number of caller
 *   transcript events already stored.
 * - No outbound calls. A scripted callback answer is written as an event.
 * - Gates (ENABLE_SIMULATOR, is_demo, rate limits) belong to the routes.
 */

import { randomUUID } from "node:crypto";
import { appendEvent, createCall, getCallBySid, getCallEvents } from "@/lib/db";
import type { CallOutcome, CallState } from "@/lib/db";
import { processTurn } from "@/lib/turn";
import { finalizeCall } from "@/lib/finalize-call";
import { recordCallbackResult } from "@/lib/callback";
import { recordTimeWastedExit } from "@/lib/time-waster-exit";
import { BLOCKED_REPLY, TIME_WASTER_REPLY } from "@/lib/safe-word-phase";
import { getScenario } from "@/lib/simulator/scenarios";
import type { CallbackAnswer, Scenario, ScenarioLine } from "@/lib/simulator/scenarios";

export const SIMULATED_FROM_NUMBER = "+15550100000";
const WRONG_SAFE_WORD = "pineapple";
const SID_RE = /^SIM_([a-z]+)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type SimulatorErrorCode = "not_found" | "conflict" | "ended" | "config";

export class SimulatorError extends Error {
  constructor(
    public readonly code: SimulatorErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SimulatorError";
  }
  /** HTTP status the route should return. */
  get status(): number {
    return this.code === "not_found" ? 404 : this.code === "config" ? 500 : 409;
  }
}

export interface StartResult {
  callSid: string;
  callId: string;
  scenarioId: string;
  total: number;
}

export interface StepResult {
  /** Text shown for the caller line. A safe word line is redacted. */
  line: string;
  reply: string;
  level: string;
  score: number;
  state: CallState;
  done: boolean;
}

export function scenarioIdFromSid(callSid: string): string | null {
  const m = SID_RE.exec(callSid);
  return m ? m[1]! : null;
}

export async function startSimulation(input: {
  householdId: string;
  scenarioId: string;
}): Promise<StartResult> {
  const scenario = getScenario(input.scenarioId);
  if (!scenario) throw new SimulatorError("not_found", "Unknown scenario");

  const callSid = `SIM_${scenario.id}_${randomUUID()}`;
  const call = await createCall({
    household_id: input.householdId,
    call_sid: callSid,
    from_number: SIMULATED_FROM_NUMBER,
    state: "screening",
    is_simulated: true,
  });
  return { callSid, callId: call.id, scenarioId: scenario.id, total: scenario.lines.length };
}

/**
 * The text to speak for a line. The safe word is read from the environment
 * only when the scenario says "correct"; it is never taken from a request.
 */
export function resolveLineText(line: ScenarioLine): string {
  if (line.kind === "speech") return line.text;
  if (line.safeWord === "wrong") return WRONG_SAFE_WORD;
  const word = process.env.SIMULATOR_SAFE_WORD;
  if (!word) throw new SimulatorError("config", "SIMULATOR_SAFE_WORD is not set");
  return word;
}

function outcomeFor(state: CallState): CallOutcome {
  if (state === "scam_blocked") return "blocked";
  if (state === "time_wasted") return "time_wasted";
  if (state === "verified" || state === "transferring") return "transferred";
  if (state === "connected") return "connected";
  // A legitimate call that finished normally (a message was taken): not "unknown".
  if (state === "completed") return "ended";
  return "unknown";
}

const ENDED: CallState[] = ["scam_blocked", "completed", "verified", "transferring", "connected", "failed"];

/** Masked, fake target shown on /live ("•••• 0100"). No call is placed. */
const SIMULATED_CALLBACK_TARGET = "***0100";

/**
 * The callback check of a simulated call (audit fix #25). It writes the same
 * events a real call would (callback_started, then the family member''s
 * answer) and runs the real recordCallbackResult(), so a denial rescores the
 * call, moves it to the persona or a block and alerts the family. Nothing is
 * dialled. Returns the reply the caller hears next and the call''s new state.
 */
async function runCallbackCheck(
  callSid: string,
  callId: string,
  answer: CallbackAnswer,
  fallbackReply: string,
  fallbackState: CallState,
): Promise<{ reply: string; state: CallState }> {
  await appendEvent({
    call_id: callId,
    type: "callback_started",
    payload: { type: "callback_started", target_phone: SIMULATED_CALLBACK_TARGET },
  });
  await recordCallbackResult(callSid, answer);
  const fresh = await getCallBySid(callSid);
  const state = fresh?.state ?? fallbackState;
  if (answer !== "denied") return { reply: fallbackReply, state };

  // The hold loop would now speak the HIGH reply; store it like hold-check does,
  // so the persona (not a safe word attempt) takes the next caller line.
  const reply = state === "time_wasted" ? TIME_WASTER_REPLY : BLOCKED_REPLY;
  await appendEvent({
    call_id: callId,
    type: "transcript",
    payload: { type: "transcript", text: reply, speaker: "system" },
  });
  return { reply, state };
}
export async function nextStep(input: { callSid: string; index: number }): Promise<StepResult> {
  const { callSid, index } = input;

  const scenarioId = scenarioIdFromSid(callSid);
  const scenario: Scenario | null = scenarioId ? getScenario(scenarioId) : null;
  const call = await getCallBySid(callSid);
  if (!scenario || !call || !call.is_simulated) {
    throw new SimulatorError("not_found", "Simulation not found");
  }
  if (call.ended_at) throw new SimulatorError("ended", "Simulation already ended");

  const events = await getCallEvents(call.id);
  const expected = events.filter(
    (e) => e.type === "transcript" && e.payload["speaker"] === "caller",
  ).length;
  if (!Number.isInteger(index) || index !== expected || index >= scenario.lines.length) {
    throw new SimulatorError("conflict", `Expected step ${expected}`);
  }

  const line = scenario.lines[index]!;
  const text = resolveLineText(line);

  const turn = await processTurn({ callSid, speech: text, source: "simulator" });
  if (turn.kind === "not_found") throw new SimulatorError("not_found", "Simulation not found");

  let reply = turn.reply;
  let state: CallState = turn.nextState;
  if (line.callbackAnswer) {
    ({ reply, state } = await runCallbackCheck(callSid, call.id, line.callbackAnswer, reply, state));
  }
  const isLast = index === scenario.lines.length - 1;
  const done = isLast || ENDED.includes(state);
  if (done) {
    // Re-read so finalizeCall sees the risk level these turns just wrote.
    const fresh = (await getCallBySid(callSid)) ?? turn.call;
    let finalState: CallState = ENDED.includes(state) ? state : "completed";
    if (state === "time_wasted") {
      // The scammer gives up: write the exit event, so the dashboard shows the
      // real time wasted (audit fix #25).
      await recordTimeWastedExit({ callId: call.id, reason: "caller_hung_up" });
      finalState = "completed";
    }
    // The script ended while still screening: the call is finalized as completed, so its outcome is "ended".
    await finalizeCall(fresh, {
      state: finalState,
      outcome: outcomeFor(state === "screening" ? "completed" : state),
    });
  }
  const latest = await getCallBySid(callSid);
  return {
    line: line.kind === "safe_word" ? "[safe word]" : text,
    reply,
    level: latest?.risk_level ?? turn.riskLevel,
    score: latest?.risk_score ?? turn.riskScore,
    state,
    done,
  };
}