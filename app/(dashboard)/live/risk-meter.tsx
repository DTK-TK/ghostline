import { clampScore, riskDisplay, RISK_MARKS } from "@/lib/risk-display";
import type { LiveLevel } from "@/lib/live-status";

export function RiskMeter({ level, score }: { level: LiveLevel; score: number }) {
  const d = riskDisplay(level);
  const value = clampScore(score);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <span data-testid="risk-label" className={`text-5xl font-bold tracking-tight ${d.text}`}>
          {d.label}
        </span>
        <span data-testid="risk-score" className="text-3xl font-semibold tabular-nums">
          Score {value}
          <span className="text-xl font-normal text-muted-foreground"> / 100</span>
        </span>
      </div>
      <div
        role="meter"
        aria-label="Scam risk"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${d.label} risk, score ${value} of 100`}
        className="relative h-5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className={`h-full transition-all ${d.bar}`} style={{ width: `${value}%` }} />
        {RISK_MARKS.map((m) => (
          <div
            key={m}
            aria-hidden="true"
            className="absolute top-0 h-full w-0.5 bg-foreground/70"
            style={{ left: `${m}%` }}
          />
        ))}
      </div>
      <div className="relative h-5 text-base text-muted-foreground" aria-hidden="true">
        {RISK_MARKS.map((m) => (
          <span key={m} className="absolute -translate-x-1/2" style={{ left: `${m}%` }}>
            {m}
          </span>
        ))}
      </div>
    </div>
  );
}
