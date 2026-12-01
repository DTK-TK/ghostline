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

/** Gemini request limit (audit fix #5, #39). */
export const GEMINI_TIMEOUT_MS = 4000;
/** Hard stop around the whole AI call, in case the SDK ignores the abort signal. */
export const AI_HARD_LIMIT_MS = GEMINI_TIMEOUT_MS + 300;
/** Outbound callback REST call (Twilio calls.create). */
export const CALLBACK_START_TIMEOUT_MS = 2500;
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