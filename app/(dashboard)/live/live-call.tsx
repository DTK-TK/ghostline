"use client";

import { useMemo, useRef } from "react";
import Link from "next/link";
import { buildLiveViewModel } from "@/lib/live-view-model";
import { useNow } from "@/lib/use-now";
import { usePolledCall } from "@/lib/use-polled-call";
import { LiveView } from "./live-view";
import { SimulateButton, type ScenarioOption } from "./simulate-button";

export function LiveCall({ simulator = null }: { simulator?: { scenarios: ScenarioOption[] } | null }) {
  const polled = usePolledCall(null, 2000);
  const now = useNow(1000);
  const { call, events } = polled;

  const vm = useMemo(() => (call ? buildLiveViewModel(call, events, now) : null), [call, events, now]);

  // Lines present when a call first appears fade in one after another, like the
  // mockup. Lines that arrive later fade in at once.
  const seen = useRef<{ id: string; count: number } | null>(null);
  if (call && vm && seen.current?.id !== call.id) seen.current = { id: call.id, count: vm.lines.length };
  if (!call) seen.current = null;

  if (polled.stopped === "unauthorized") {
    return (
      <p>
        Your session expired. <Link href="/unlock">Enter the passcode again</Link>.
      </p>
    );
  }

  return (
    <LiveView
      vm={vm}
      staggerCount={seen.current?.count ?? 0}
      reportHref={polled.reportId ? `/reports/${polled.reportId}` : null}
      notice={polled.reconnecting ? "Reconnecting. This page keeps trying." : null}
      controls={simulator ? <SimulateButton scenarios={simulator.scenarios} onStart={polled.follow} /> : null}
    />
  );
}
