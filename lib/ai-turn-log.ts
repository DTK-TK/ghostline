/**
 * lib/ai-turn-log.ts
 *
 * Dev-only log lines that show which AI path a turn took:
 *
 *   ai provider: gemini                                  once, at server start
 *   ai: gemini-3.5-flash-lite ok (736 ms)                the AI answered
 *   ai: retry gemini-3.5-flash after ApiError HTTP 429   the primary failed fast
 *   ai: rules-fallback (timeout)                         no AI answer; rules-only reply
 *
 * A retry line is followed by the ok or rules-fallback line of the same turn.
 * The lines carry the provider or model name, a duration and the safe failure
 * reason from AIUnavailableError (lib/providers/ai.ts), never caller text or
 * a key. Outside NODE_ENV=development nothing is printed.
 */
import { selectedAIProviderName } from "@/lib/providers/select";

type Env = Record<string, string | undefined>;

export function startupProviderLine(env: Env = process.env): string {
  return `ai provider: ${selectedAIProviderName(env)}`;
}

/** Model names are config, not data, but keep them to a safe shape anyway. */
function name(model: string | undefined, env: Env): string {
  const m = (model ?? "").trim();
  return /^[a-z0-9][a-z0-9.-]{0,60}$/i.test(m) ? m : selectedAIProviderName(env);
}

function short(reason: string): string {
  return reason.replace(/\s+/g, " ").trim().slice(0, 80) || "unknown";
}

export type AITurnOutcome =
  | { ok: true; ms: number; model?: string; retry?: { to: string; reason: string } }
  | { ok: false; reason: string; retry?: { to: string; reason: string } };

/** One or two lines: the retry (if any), then how the turn ended. */
export function aiTurnLines(outcome: AITurnOutcome, env: Env = process.env): string[] {
  const lines: string[] = [];
  if (outcome.retry) lines.push(`ai: retry ${name(outcome.retry.to, env)} after ${short(outcome.retry.reason)}`);
  lines.push(
    outcome.ok
      ? `ai: ${name(outcome.model, env)} ok (${Math.max(0, Math.round(outcome.ms))} ms)`
      : `ai: rules-fallback (${short(outcome.reason)})`,
  );
  return lines;
}

/** The last line only (kept for callers that want a single summary line). */
export function aiTurnLine(outcome: AITurnOutcome, env: Env = process.env): string {
  return aiTurnLines(outcome, env).at(-1)!;
}

/** Prints aiTurnLines() in development only. */
export function logAITurn(outcome: AITurnOutcome, env: Env = process.env): void {
  if (env.NODE_ENV !== "development") return;
  for (const line of aiTurnLines(outcome, env)) console.log(line);
}

/**
 * Dev only: the reply guard replaced the AI's reply. `what` is the category
 * the guard matched ("leave it", "whether anyone is home", ...), never the
 * reply text.
 */
export function logReplyReplaced(what: string, env: Env = process.env): void {
  if (env.NODE_ENV !== "development") return;
  console.log(`ai: reply replaced (${short(what)})`);
}