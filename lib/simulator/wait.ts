/**
 * lib/simulator/wait.ts
 *
 * Pure helpers for the simulator's cooldown message (audit fix #8b).
 */

/** "Please wait 20 s before the next simulation". */
export function waitMessage(seconds: number): string {
  const s = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  return `Please wait ${s} s before the next simulation`;
}

/** Seconds left until `until` (ms since epoch), rounded up, never below 0. */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

export interface Refusal {
  /** True for the 30-second cooldown, which counts down. */
  cooldown: boolean;
  seconds: number;
  message: string;
}

/**
 * Turns a 429 from POST /api/simulate into what the page shows. The wait comes
 * from the body (`retryAfterSeconds`), else the Retry-After header.
 */
export function describeRefusal(
  body: { reason?: unknown; retryAfterSeconds?: unknown; error?: unknown } | null | undefined,
  retryAfterHeader: string | null | undefined,
): Refusal {
  const fromBody = Number(body?.retryAfterSeconds);
  const fromHeader = Number(retryAfterHeader);
  const seconds = Number.isFinite(fromBody) && fromBody > 0 ? fromBody : Number.isFinite(fromHeader) && fromHeader > 0 ? fromHeader : 30;
  if (body?.reason === "daily_cap") {
    return { cooldown: false, seconds, message: "The daily simulation limit is reached. Try again tomorrow." };
  }
  return { cooldown: true, seconds, message: waitMessage(seconds) };
}