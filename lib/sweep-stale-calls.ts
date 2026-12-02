/**
 * lib/sweep-stale-calls.ts
 *
 * Closes calls that were left open. A dev-phone or simulator session that was
 * abandoned (tab closed, hang up never sent) has no ended_at, so it stayed
 * "In progress" for ever and its time-waster clock kept counting.
 *
 * sweepStaleCalls() finalizes every call with no activity for 10 minutes:
 *   state completed, outcome "abandoned", ended_at = the time of its last
 *   activity (not now), and, for a call in the persona, an exit event at that
 *   same time so the time wasted stops where the call stopped.
 *
 * There is no cron. It runs when someone looks: /api/calls, the Calls page,
 * /api/live and the finalizeCall path. It is throttled per server instance,
 * limited to one batch, and never throws.
 */
import { getLastEventAt, getOpenCallsStartedBefore } from "@/lib/db";
import type { CallRow } from "@/lib/db";
import { finalizeCall } from "@/lib/finalize-call";
import { recordTimeWastedExit } from "@/lib/time-waster-exit";

/** A call with no activity for this long is abandoned. */
export const STALE_AFTER_MS = 10 * 60 * 1000;
/** Calls closed per sweep. */
export const SWEEP_BATCH = 25;
/** Minimum time between sweeps in one server instance. */
export const SWEEP_THROTTLE_MS = 30_000;

let lastSweepAt = 0;

/** Test helper: forget the throttle. */
export function resetSweepThrottle(): void {
  lastSweepAt = 0;
}

/** The later of the call's start and its newest event. */
export function lastActivityMs(call: Pick<CallRow, "started_at">, lastEventAt: string | null): number {
  const started = Date.parse(call.started_at);
  const event = lastEventAt ? Date.parse(lastEventAt) : NaN;
  return Math.max(Number.isNaN(started) ? 0 : started, Number.isNaN(event) ? 0 : event);
}

/** True when the call has been quiet for STALE_AFTER_MS or more. */
export function isStale(activityMs: number, now: Date): boolean {
  return now.getTime() - activityMs >= STALE_AFTER_MS;
}

async function abandon(call: CallRow, activityMs: number): Promise<void> {
  const endedAt = new Date(activityMs).toISOString();
  if (call.state === "time_wasted") {
    // Closes the persona clock at the last activity, not at the sweep time.
    await recordTimeWastedExit({ callId: call.id, reason: "abandoned", now: new Date(activityMs) });
  }
  await finalizeCall(
    { ...call, ended_at: null, outcome: null },
    { state: "completed", outcome: "abandoned", endedAt },
    { skipSweep: true },
  );
}

/**
 * Finalizes stale calls. Returns how many were closed. `force` skips the
 * throttle (tests, scripts).
 */
export async function sweepStaleCalls(
  now: Date = new Date(),
  opts: { force?: boolean } = {},
): Promise<number> {
  if (!opts.force && now.getTime() - lastSweepAt < SWEEP_THROTTLE_MS) return 0;
  lastSweepAt = now.getTime();
  const cutoff = new Date(now.getTime() - STALE_AFTER_MS).toISOString();
  const open = await getOpenCallsStartedBefore(cutoff, SWEEP_BATCH);
  let closed = 0;
  for (const call of open) {
    const activity = lastActivityMs(call, await getLastEventAt(call.id));
    if (!isStale(activity, now)) continue;
    try {
      await abandon(call, activity);
      closed += 1;
    } catch (err) {
      console.error("[sweep] could not close a call:", err instanceof Error ? err.name : "error");
    }
  }
  return closed;
}

/** For request paths: never throws, so a failed sweep never breaks the page or the webhook. */
export async function sweepStaleCallsSafe(now: Date = new Date()): Promise<number> {
  try {
    return await sweepStaleCalls(now);
  } catch (err) {
    console.error("[sweep] failed:", err instanceof Error ? err.name : "error");
    return 0;
  }
}
