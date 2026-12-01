/**
 * lib/deadline.ts
 *
 * Time limits for work that must not hold a Twilio webhook open (audit fix #5).
 * Twilio drops a webhook that takes more than 10 seconds, and the caller hears
 * an error. Everything on the voice path races one of these.
 *
 *   withTimeout()   rejects with TimeoutError when `work` is too slow
 *   withDeadline()  resolves with a fallback when `work` is too slow
 *
 * Neither cancels `work` (a promise cannot be cancelled). The late result is
 * ignored and a late failure is swallowed, so nothing becomes an unhandled
 * rejection. Messages carry a label only, never data from the call.
 */

/**
 * Gemini request limit (audit fix #5, #39). 5 s: gemini-3.5-flash usually
 * answers in about 0.6 s, but a measured cold or busy call took 4.8 s.
 */
export const GEMINI_TIMEOUT_MS = 5000;
/** Hard stop around the whole AI call, in case the SDK ignores the abort signal. */
export const AI_HARD_LIMIT_MS = GEMINI_TIMEOUT_MS + 300;
/**
 * Outbound callback REST call (Twilio calls.create). It runs after the AI in the
 * same turn, so AI hard stop + this must leave room under VOICE_DEADLINE_MS for
 * the database and the safe word check: 5.3 s + 1.5 s = 6.8 s of 8 s.
 */
export const CALLBACK_START_TIMEOUT_MS = 1500;
/**
 * One AI call may make two Gemini requests (primary, then one retry on the
 * fallback model). Both fit inside this budget, which ends just before the
 * AI_HARD_LIMIT_MS hard stop so the provider aborts its own request first.
 */
export const AI_BUDGET_MS = AI_HARD_LIMIT_MS - 200;
/** A failure faster than this (503, 429, 400, ...) is worth one retry. */
export const AI_FAST_FAILURE_MS = 1500;
/** Retry only if at least this much of the AI budget is left. */
export const AI_RETRY_MIN_REMAINING_MS = 2500;

/** The whole voice webhook, so the reply always beats Twilio's 10 s. */
export const VOICE_DEADLINE_MS = 8000;

export class TimeoutError extends Error {
  constructor(label: string) {
    super(`${label} timed out`);
    this.name = "TimeoutError";
  }
}

export function withTimeout<T>(work: Promise<T> | T, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(label)), ms);
    Promise.resolve(work).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export async function withDeadline<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => T | Promise<T>,
  label = "webhook",
): Promise<T> {
  // A late failure after the deadline must not surface as an unhandled rejection.
  work.catch(() => undefined);
  try {
    return await withTimeout(work, ms, label);
  } catch (err) {
    if (err instanceof TimeoutError) {
      console.error(`[deadline] ${label} exceeded ${ms} ms, answering with the fallback`);
      return onTimeout();
    }
    throw err;
  }
}
/**
 * Runs a webhook handler against the voice deadline. If it is not done in time,
 * the fallback response goes out instead (a safe reply, never silence).
 */
export function answerWithin(
  handler: () => Promise<Response>,
  fallback: () => Response,
  label: string,
  ms: number = VOICE_DEADLINE_MS,
): Promise<Response> {
  return withDeadline(handler(), ms, fallback, label);
}