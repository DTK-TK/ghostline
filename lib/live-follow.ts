/**
 * lib/live-follow.ts
 *
 * Pure rules for which call /live follows and how often it polls
 * (audit fix #8). No I/O, no React.
 *
 * With `followActive` (the Live page) polling never stops: after the shown call
 * has ended and the final state was confirmed, the page goes back to asking for
 * the household's active call, at a slower interval, so the next real call or
 * simulation appears without a reload. A call page (fixed id) stops as before.
 */
import { shouldKeepPolling } from "@/lib/poll-state";

/** Poll interval while waiting for the next call. */
export const IDLE_POLL_MS = 6000;

export interface FollowState {
  /** The call id shown now, or null before the first call. */
  shownId: string | null;
  /** The id sent to /api/live, or null to ask for the active call. */
  lockedId: string | null;
  /** Successful fetches that saw the shown call with ended_at set. */
  endedFetches: number;
}

export interface FollowStep {
  next: FollowState;
  /** Delay before the next poll, or null to stop for good. */
  delayMs: number | null;
  /** True when a different call than the one shown arrived: clear the old view. */
  resetView: boolean;
}

export function initialFollow(lockedId: string | null): FollowState {
  return { shownId: null, lockedId, endedFetches: 0 };
}

/**
 * True when the "active call" the server returned is a different call that
 * started BEFORE the one shown. After a simulation ends, /live asks for the
 * active call again; an older call that was never closed (an abandoned dev
 * phone session) must not replace the call the viewer just watched. A newer
 * call always wins.
 */
export function isOlderThanShown(
  shown: { id: string; startedAt: string } | null,
  candidate: { id: string; started_at: string },
): boolean {
  if (!shown || candidate.id === shown.id) return false;
  const a = Date.parse(candidate.started_at);
  const b = Date.parse(shown.startedAt);
  return Number.isFinite(a) && Number.isFinite(b) && a < b;
}
/** What to do after a successful fetch. `call` is null when there is no active call. */
export function stepFollow(
  prev: FollowState,
  call: { id: string; ended_at: string | null } | null,
  followActive: boolean,
  intervalMs: number,
): FollowStep {
  if (!call) {
    const idle = followActive && prev.endedFetches >= 2;
    return { next: prev, delayMs: idle ? IDLE_POLL_MS : intervalMs, resetView: false };
  }

  const isNew = call.id !== prev.shownId;
  const endedFetches = (isNew ? 0 : prev.endedFetches) + (call.ended_at ? 1 : 0);
  const settled = !shouldKeepPolling(endedFetches);

  if (settled && !followActive) {
    return {
      next: { shownId: call.id, lockedId: call.id, endedFetches },
      delayMs: null,
      resetView: isNew && prev.shownId !== null,
    };
  }
  return {
    next: {
      shownId: call.id,
      // Settled and following: ask for the active call again, not this one.
      lockedId: settled ? null : call.id,
      endedFetches,
    },
    delayMs: settled ? IDLE_POLL_MS : intervalMs,
    resetView: isNew && prev.shownId !== null,
  };
}