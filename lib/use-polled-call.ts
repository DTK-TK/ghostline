"use client";
/**
 * usePolledCall(callId, intervalMs)
 *
 * Polls GET /api/live. With callId null it follows the active call, locks onto
 * it, and keeps polling after it ends at a slower interval, so the next call
 * or simulation shows up without a reload (audit fix #8). With a fixed callId
 * it stops after the ended call's final state was fetched, or on 401/404.
 *
 * follow(id) switches to a call at once and clears the previous call's view
 * (audit fix #8b). Events are merged by id (lib/merge-events.ts).
 */
import { useCallback, useEffect, useState } from "react";
import { initialFollow, isOlderThanShown, stepFollow } from "@/lib/live-follow";
import { mergeEvents } from "@/lib/merge-events";
import { isReconnecting } from "@/lib/poll-state";
import type { LivePayload } from "@/lib/live-poll";
import type { PublicCall, PublicEvent } from "@/lib/live-public";

export interface PolledCall {
  call: PublicCall | null;
  events: PublicEvent[];
  reportId: string | null;
  /** Time of the last successful poll, or null before the first. */
  lastUpdated: Date | null;
  reconnecting: boolean;
  /** Set when polling stopped for good: "unauthorized", "not_found" or "ended". */
  stopped: null | "unauthorized" | "not_found" | "ended";
}

const EMPTY: PolledCall = {
  call: null,
  events: [],
  reportId: null,
  lastUpdated: null,
  reconnecting: false,
  stopped: null,
};

export function usePolledCall(
  callId: string | null,
  intervalMs = 2000,
): PolledCall & { follow: (callId: string) => void } {
  const [state, setState] = useState<PolledCall>(EMPTY);
  const [forced, setForced] = useState<string | null>(null);

  /** Show this call now: the old call's transcript, flags, meter and status go. */
  const follow = useCallback((id: string) => {
    setState(EMPTY);
    setForced(id);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const followActive = callId === null;
    let track = initialFollow(forced ?? callId);
    /** The call on screen, to ignore an older unclosed call when asking for the active one. */
    let shown: { id: string; startedAt: string } | null = null;

    const poll = async () => {
      let delay: number | null = intervalMs;
      try {
        const qs = track.lockedId ? `?callId=${encodeURIComponent(track.lockedId)}` : "";
        const res = await fetch(`/api/live${qs}`, { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 401) {
          setState((s) => ({ ...s, stopped: "unauthorized" }));
          return;
        }
        if (res.status === 404 || res.status === 400) {
          // A followed call that vanished: a fixed page stops, the Live page asks for the active call.
          if (followActive) {
            track = { ...track, lockedId: null };
            timer = setTimeout(poll, intervalMs);
          } else {
            setState((s) => ({ ...s, stopped: "not_found" }));
          }
          return;
        }
        if (!res.ok) throw new Error(`status ${res.status}`);
        const payload = (await res.json()) as LivePayload;
        if (cancelled) return;
        failures = 0;
        // Asking for the active call: an older call that was never closed is not news.
        const stale = followActive && payload.call !== null && isOlderThanShown(shown, payload.call);
        const data: LivePayload = stale ? { ...payload, call: null, events: [], reportId: null } : payload;
        if (data.call) shown = { id: data.call.id, startedAt: data.call.started_at };
        const step = stepFollow(track, data.call, followActive, intervalMs);
        track = step.next;
        delay = step.delayMs;
        setState((s) => {
          const base = step.resetView ? EMPTY : s;
          return {
            call: data.call ?? base.call,
            events: data.call
              ? mergeEvents(base.call?.id === data.call.id ? base.events : [], data.events)
              : base.events,
            reportId: data.reportId ?? (data.call && base.call?.id === data.call.id ? base.reportId : null),
            lastUpdated: new Date(),
            reconnecting: false,
            stopped: delay === null ? "ended" : null,
          };
        });
      } catch {
        if (cancelled) return;
        failures += 1;
        if (isReconnecting(failures)) setState((s) => ({ ...s, reconnecting: true }));
      }
      if (delay !== null && !cancelled) timer = setTimeout(poll, delay);
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [callId, forced, intervalMs]);

  return { ...state, follow };
}