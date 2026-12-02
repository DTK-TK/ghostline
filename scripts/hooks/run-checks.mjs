#!/usr/bin/env node
/**
 * scripts/hooks/run-checks.mjs <detection|persona|sms>
 *
 * The checks the Kiro agent hooks run on save (see .kiro/hooks and the README).
 * Each one is a focused vitest run, so it works offline and takes a few
 * seconds. On failure it prints a loud banner naming what broke, then exits 1.
 *
 *   detection  replays all 70 eval fixtures through the real engine with the AI
 *              unavailable (rules only). Every scam must reach HIGH; the two
 *              known rules-only gaps (scam-tech-3, eval-scam-romance-1) must
 *              stay at least MEDIUM; legitimate calls must stay LOW.
 *              (tests/detection-eval-fixtures.test.ts, same data as
 *              scripts/eval-detection.ts --mode=rules)
 *   persona    the time-waster persona: scripted lines, stalling-tactic
 *              variety, the AI prompt, the reply guard and the household guard.
 *   sms        the family alert SMS: ASCII only, at most 320 characters, the
 *              dashboard link last and never cut, caller text cleaned.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const CHECKS = {
  detection: {
    title: "DETECTION: scams must stay HIGH (rules only)",
    files: [
      "tests/detection-eval-fixtures.test.ts",
      "tests/fixtures-engine.test.ts",
      "tests/fixtures.test.ts",
      "tests/scoring-rules.test.ts",
      "tests/scoring-combine.test.ts",
      "tests/scoring-properties.test.ts",
    ],
  },
  persona: {
    title: "PERSONA: time-waster and reply-guard tests",
    files: [
      "tests/persona-tactics.test.ts",
      "tests/time-waster.test.ts",
      "tests/time-waster-lib.test.ts",
      "tests/time-waster-engine.test.ts",
      "tests/time-waster-properties.test.ts",
      "tests/reply-guard.test.ts",
      "tests/reply-guard-household.test.ts",
    ],
  },
  sms: {
    title: "SMS SAFETY: ASCII, <= 320 characters, link never cut",
    files: [
      "tests/alerts.test.ts",
      "tests/alerts-once.test.ts",
      "tests/alert-call.test.ts",
      "tests/alert-event-schema.test.ts",
      "tests/scam-type.test.ts",
    ],
  },
};

/** Names of failed tests in vitest's text output. */
export function failedTests(output) {
  return [...new Set((output.match(/^\s*FAIL\s+.+$/gm) ?? []).map((l) => l.trim()))];
}

export function runCheck(name) {
  const check = CHECKS[name];
  if (!check) {
    console.error(`unknown check "${name}". Use: ${Object.keys(CHECKS).join(", ")}`);
    return 1;
  }
  // Run vitest through node directly: no shell, so no quoting problems and no Windows warning.
  const vitest = join(process.cwd(), "node_modules", "vitest", "vitest.mjs");
  if (!existsSync(vitest)) {
    console.error("vitest is not installed here. Run npm install first.");
    return 1;
  }
  const res = spawnSync(process.execPath, [vitest, "run", "--maxWorkers=2", ...check.files], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${res.stdout ?? ""}\n${res.stderr ?? ""}`;
  if (res.status === 0) {
    const summary = /Tests\s+.*$/m.exec(output)?.[0]?.trim() ?? "passed";
    console.log(`OK  ${check.title}: ${summary}`);
    return 0;
  }
  const bar = "!".repeat(72);
  console.error(`\n${bar}\n  CHECK FAILED  ${check.title}\n${bar}`);
  for (const line of failedTests(output).slice(0, 25)) console.error(`  ${line}`);
  if (name === "detection") {
    console.error("\n  A scam that used to reach HIGH no longer does. Fix the rule or the weight before you commit.");
    console.error("  Full eval: npx tsx scripts/eval-detection.ts --mode=rules");
  }
  console.error(`${bar}\n`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCheck(process.argv[2] ?? "");
}
