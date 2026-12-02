/**
 * Judge bug 1, the "empty Screening the caller, LOW 0" view: when a simulation
 * ended, /live went back to asking for the "active call" and was handed an
 * older call that was never closed (an abandoned dev phone session). That call
 * has no transcript and no score, so the page looked empty and unscored.
 *
 * An older call must not replace the call the viewer just watched; a newer
 * call always does.
 */
import { describe, it, expect } from "vitest";
import { initialFollow, isOlderThanShown, stepFollow } from "@/lib/live-follow";

const shown = { id: "sim", startedAt: "2026-03-01T12:00:00.000Z" };

describe("isOlderThanShown", () => {
  it("is true for a different call that started earlier", () => {
    expect(isOlderThanShown(shown, { id: "dev-old", started_at: "2026-03-01T11:55:00.000Z" })).toBe(true);
  });
  it("is false for a newer call, the same call, or when nothing is shown yet", () => {
    expect(isOlderThanShown(shown, { id: "next", started_at: "2026-03-01T12:00:01.000Z" })).toBe(false);
    expect(isOlderThanShown(shown, { id: "sim", started_at: "2026-03-01T11:00:00.000Z" })).toBe(false);
    expect(isOlderThanShown(null, { id: "dev-old", started_at: "2026-03-01T11:55:00.000Z" })).toBe(false);
  });
  it("is false when a time cannot be read (show it rather than hide a call)", () => {
    expect(isOlderThanShown(shown, { id: "x", started_at: "garbage" })).toBe(false);
    expect(isOlderThanShown({ id: "sim", startedAt: "garbage" }, { id: "x", started_at: "2026-03-01T11:00:00.000Z" })).toBe(false);
  });
});

describe("the follow loop after a simulation ends", () => {
  /** What usePolledCall does with one /api/live answer when following the active call. */
  function poll(
    track: ReturnType<typeof initialFollow>,
    view: { id: string; startedAt: string } | null,
    answer: { id: string; started_at: string; ended_at: string | null } | null,
  ) {
    const stale = answer !== null && isOlderThanShown(view, answer);
    const call = stale ? null : answer;
    const step = stepFollow(track, call, true, 2000);
    return { track: step.next, view: call ? { id: call.id, startedAt: call.started_at } : view, shownCall: call?.id ?? view?.id ?? null };
  }

  it("keeps showing the finished simulation instead of an older unclosed call", () => {
    let track = initialFollow("sim");
    let view: { id: string; startedAt: string } | null = null;
    const sim = (ended: boolean) => ({ id: "sim", started_at: shown.startedAt, ended_at: ended ? "2026-03-01T12:00:09.000Z" : null });
    const oldDev = { id: "dev-old", started_at: "2026-03-01T11:55:00.000Z", ended_at: null };

    ({ track, view } = poll(track, view, sim(false)));
    ({ track, view } = poll(track, view, sim(true)));
    ({ track, view } = poll(track, view, sim(true)));
    expect(track.lockedId).toBeNull(); // settled: now asking for the active call

    // The server hands back the stale dev call. It must be ignored, again and again.
    for (let i = 0; i < 5; i++) {
      const r = poll(track, view, oldDev);
      track = r.track;
      view = r.view;
      expect(r.shownCall).toBe("sim");
    }
  });

  it("a genuinely newer call still takes over", () => {
    let track = initialFollow("sim");
    let view: { id: string; startedAt: string } | null = null;
    const done = { id: "sim", started_at: shown.startedAt, ended_at: "2026-03-01T12:00:09.000Z" };
    for (let i = 0; i < 3; i++) ({ track, view } = poll(track, view, done));
    const next = { id: "next", started_at: "2026-03-01T12:05:00.000Z", ended_at: null };
    const r = poll(track, view, next);
    expect(r.shownCall).toBe("next");
    expect(r.track.shownId).toBe("next");
  });
});
