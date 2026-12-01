/**
 * scripts/eval-detection.ts
 *
 * Detection evaluation. Replays every fixture (tests/fixtures/*.json, the 30
 * core ones, and tests/fixtures/eval/*.json, the 40 eval ones) turn by turn
 * through the real engine: processTurn() -> engine() -> rules + AI ->
 * combineScores(). Runs twice: rules-only (the AI made unavailable) and with
 * Gemini. The database is in memory (tsconfig.eval.json maps @/lib/db to
 * scripts/eval/memory-db.ts): nothing reaches Supabase, no SMS, no calls.
 *
 *   npx tsx scripts/eval-detection.ts [--mode=both|rules|gemini] [--gap=5000]
 *       [--hide-holdout] [--label=before] [--report=docs/file.md] [--only=eval|core|all|blind|news]
 *
 *   --only=blind    only tests/fixtures/eval/blind.json: calls written by someone
 *                   who has not seen the rules. "all" means the 70 core and eval
 *                   fixtures and does not include them.
 *   --only=news     only tests/fixtures/eval/news.json: calls modelled on 2026
 *                   police scam warnings, written by an assistant that HAS seen
 *                   the rules (so not blind).
 *
 *   --gap           ms between Gemini turns (free-tier per-minute quota). Default 5000.
 *   --hide-holdout  print holdout totals only, never per-fixture holdout rows
 *                   (use while tuning, so the holdout stays unseen).
 *   --report        also write the markdown report to this file.
 *
 * Quota: three turns in a row that end in "rules-fallback (... 429)" make the
 * Gemini pass wait 60 s once; if it happens again the pass stops and the rest
 * of the fixtures are marked "not run".
 *
 * Prints levels and counts only: no caller text beyond the fixture ids, no key.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

type Level = "low" | "medium" | "high";
type Mode = "rules" | "gemini";

interface Fixture {
  id: string;
  category: string;
  caller: string[];
  expectedLevel: Level;
  safeWordCorrect?: boolean;
  holdout?: boolean;
  /** Only in blind.json, where scams and legitimate calls share one file. */
  kind?: "scam" | "legit";
}

interface FixtureResult {
  id: string;
  kind: "scam" | "legit";
  set: "core" | "eval" | "blind" | "news";
  holdout: boolean;
  expected: Level;
  /** Final risk level at the end of the call, or null when not run. */
  level: Level | null;
  score: number | null;
  state: string | null;
  turns: number;
  geminiTurns: number;
  fallbackTurns: number;
  retries: number;
  /** Safe reasons for turns that took the rules fallback ("timeout", "ApiError HTTP 429", ...). */
  fallbackReasons: string[];
  notRun?: boolean;
}

interface PassResult {
  mode: Mode;
  label: string;
  startedAt: string;
  stoppedEarly: boolean;
  results: FixtureResult[];
}

const ROOT = resolve(__dirname, "..");
const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, "").split("=");
    return [k!, v.length ? v.join("=") : "true"] as const;
  }),
);
const arg = (k: string, d: string) => args.get(k) ?? d;

/** The household's safe word for the eval (bcrypt cost 4, like the tests). */
const EVAL_SAFE_WORD = "teapot";
const ENDED = ["scam_blocked", "completed", "verified", "transferring", "time_wasted"];

function loadFixtures(only: string): Array<Fixture & { kind: "scam" | "legit"; set: "core" | "eval" | "blind" | "news" }> {
  const read = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8")) as Fixture[];
  const out: Array<Fixture & { kind: "scam" | "legit"; set: "core" | "eval" | "blind" | "news" }> = [];
  if (only === "blind" || only === "news") {
    if (!existsSync(join(ROOT, `tests/fixtures/eval/${only}.json`))) {
      throw new Error(`tests/fixtures/eval/${only}.json does not exist yet`);
    }
    for (const f of read(`tests/fixtures/eval/${only}.json`)) {
      if (f.kind !== "scam" && f.kind !== "legit") throw new Error(`${only} fixture ${f.id}: kind must be scam or legit`);
      out.push({ ...f, kind: f.kind, set: only });
    }
    return out;
  }
  if (only !== "eval") {
    for (const f of read("tests/fixtures/scams.json")) out.push({ ...f, kind: "scam", set: "core" });
    for (const f of read("tests/fixtures/legitimate.json")) out.push({ ...f, kind: "legit", set: "core" });
  }
  if (only !== "core") {
    for (const f of read("tests/fixtures/eval/scams.json")) out.push({ ...f, kind: "scam", set: "eval" });
    for (const f of read("tests/fixtures/eval/legitimate.json")) out.push({ ...f, kind: "legit", set: "eval" });
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// Child: one pass (rules or gemini)
// ---------------------------------------------------------------------------

async function runPass(mode: Mode, outFile: string, label: string, gapMs: number, only: string): Promise<void> {
  const env = process.env as Record<string, string | undefined>;
  const { loadEnvConfig } = await import("@next/env");
  loadEnvConfig(ROOT, true, { info: () => {}, error: () => {} });
  // Dev mode makes the engine print its per-turn "ai:" lines, which this pass counts.
  env.NODE_ENV = "development";
  env.VERCEL_ENV = "";
  env.MOCK_TELEPHONY = "true";
  env.AI_PROVIDER = "gemini";
  if (mode === "rules") {
    // Rules-only: no key, so every turn takes the engine's rules fallback.
    env.GEMINI_API_KEY = "";
  } else if (!(env.GEMINI_API_KEY ?? "").trim()) {
    console.error("GEMINI_API_KEY is not set; cannot run the Gemini pass.");
    process.exit(2);
  }

  // Capture the engine's per-turn AI lines; silence everything else it prints.
  let aiLines: string[] = [];
  const realLog = console.log.bind(console);
  console.log = (...a: unknown[]) => {
    const line = a.map(String).join(" ");
    if (line.startsWith("ai: ")) aiLines.push(line);
  };
  console.error = () => {};
  console.info = () => {};

  const bcrypt = (await import("bcryptjs")).default;
  const memdb = (await import("@/lib/db")) as unknown as typeof import("./eval/memory-db");
  if (!("memory" in memdb)) throw new Error("run through tsconfig.eval.json: @/lib/db is not the in-memory store");
  const { processTurn } = await import("@/lib/turn");

  const householdId = "11111111-1111-4111-8111-111111111111";
  memdb.seedHousehold({
    id: householdId,
    family_name: "Sun",
    senior_phone: "+15550000000",
    twilio_number: "+15555550100",
    safe_word_hash: bcrypt.hashSync(EVAL_SAFE_WORD, 4),
    time_waster_enabled: false,
    is_demo: true,
    created_at: "2026-01-01T00:00:00.000Z",
  } as never);

  // --id=a,b replays only those fixtures (for repeat checks on one call).
  const ids = args.get("id")?.split(",");
  const fixtures = loadFixtures(only).filter((f) => !ids || ids.includes(f.id));
  if (fixtures.length === 0) throw new Error("no fixture matches --id");
  const results: FixtureResult[] = [];
  let consecutive429 = 0;
  let backedOff = false;
  let stopped = false;

  for (const [i, f] of fixtures.entries()) {
    const base: FixtureResult = {
      id: f.id, kind: f.kind, set: f.set, holdout: f.holdout === true, expected: f.expectedLevel,
      level: null, score: null, state: null, turns: 0, geminiTurns: 0, fallbackTurns: 0, retries: 0,
      fallbackReasons: [],
    };
    if (stopped) {
      results.push({ ...base, notRun: true });
      continue;
    }
    memdb.resetMemory();
    const callSid = `EVAL_${mode}_${f.id}`;
    await memdb.createCall({ household_id: householdId, call_sid: callSid, from_number: "+15550100000", state: "screening" } as never);
    // A real relative answers the challenge right after the family claim.
    const lines = f.safeWordCorrect ? [f.caller[0]!, EVAL_SAFE_WORD, ...f.caller.slice(1)] : f.caller;

    for (const line of lines) {
      aiLines = [];
      const r = await processTurn({ callSid, speech: line, source: "simulator" });
      base.turns++;
      if (aiLines.some((l) => /^ai: retry /.test(l))) base.retries++;
      const last = aiLines.at(-1) ?? "";
      if (/ ok \(\d+ ms\)$/.test(last)) base.geminiTurns++;
      else if (last.startsWith("ai: rules-fallback")) {
        base.fallbackTurns++;
        base.fallbackReasons.push(last.replace(/^ai: rules-fallback \((.*)\)$/, "$1"));
      }

      if (mode === "gemini") {
        consecutive429 = /rules-fallback \(.*429.*\)/.test(last) ? consecutive429 + 1 : 0;
        if (consecutive429 >= 3) {
          if (!backedOff) {
            realLog(`  [quota] 3 turns in a row hit HTTP 429; waiting 60 s once`);
            backedOff = true;
            consecutive429 = 0;
            await sleep(60_000);
          } else {
            realLog(`  [quota] HTTP 429 again after the back-off; stopping the Gemini pass`);
            stopped = true;
          }
        }
        // Only turns that reached the AI need pacing (safe word attempts do not call it).
        if (aiLines.length > 0) await sleep(gapMs);
      }
      if (r.kind !== "turn" || r.alreadyEnded || ENDED.includes(r.nextState) || stopped) break;
    }

    const call = await memdb.getCallBySid(callSid);
    base.level = (call?.risk_level === "critical" ? "high" : call?.risk_level ?? "low") as Level;
    base.score = call?.risk_score ?? 0;
    base.state = call?.state ?? null;
    results.push(base);
    const shown = f.holdout && args.has("hide-holdout") ? "(holdout)" : f.id;
    realLog(`  [${mode}] ${String(i + 1).padStart(2)}/${fixtures.length} ${shown}: ${base.level} ${base.score}`);
  }

  const pass: PassResult = { mode, label, startedAt: new Date().toISOString(), stoppedEarly: stopped, results };
  writeFileSync(outFile, JSON.stringify(pass, null, 2));
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const rank: Record<Level, number> = { low: 0, medium: 1, high: 2 };
const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${Math.round((100 * n) / d)}% (${n}/${d})`);

interface Metrics {
  scams: number;
  scamAtLeastMedium: number;
  scamHigh: number;
  legit: number;
  falseAlarms: number;
  notRun: number;
}

function metrics(rs: FixtureResult[]): Metrics {
  const run = rs.filter((r) => !r.notRun && r.level);
  const scams = run.filter((r) => r.kind === "scam");
  const legit = run.filter((r) => r.kind === "legit");
  return {
    scams: scams.length,
    scamAtLeastMedium: scams.filter((r) => rank[r.level!] >= 1).length,
    scamHigh: scams.filter((r) => r.level === "high").length,
    legit: legit.length,
    falseAlarms: legit.filter((r) => rank[r.level!] >= 1).length,
    notRun: rs.length - run.length,
  };
}

function groups(rs: FixtureResult[]): Array<[string, FixtureResult[]]> {
  const all: Array<[string, FixtureResult[]]> = [
    ["Core", rs.filter((r) => r.set === "core")],
    ["Eval tuning", rs.filter((r) => r.set === "eval" && !r.holdout)],
    ["Eval holdout", rs.filter((r) => r.set === "eval" && r.holdout)],
    ["Blind", rs.filter((r) => r.set === "blind")],
    ["News-based", rs.filter((r) => r.set === "news")],
  ];
  const present = all.filter(([, g]) => g.length > 0).map(([n, g]) => [`${n} (${g.length})`, g] as [string, FixtureResult[]]);
  return present.length > 1 ? [...present, [`All ${rs.length}`, rs]] : present;
}

export function renderReport(passes: PassResult[], hideHoldout: boolean): string {
  const out: string[] = [];
  out.push(`### Detection eval (${passes.map((p) => `${p.mode}: ${p.label}`).join(", ")})`, "");
  out.push("| Mode | Set | Scams >= MEDIUM | Scams HIGH | False alarms (legit >= MEDIUM) | Not run |");
  out.push("| --- | --- | --- | --- | --- | --- |");
  for (const p of passes) {
    for (const [name, rs] of groups(p.results)) {
      const m = metrics(rs);
      out.push(`| ${p.mode} (${p.label}) | ${name} | ${pct(m.scamAtLeastMedium, m.scams)} | ${pct(m.scamHigh, m.scams)} | ${pct(m.falseAlarms, m.legit)} | ${m.notRun} |`);
    }
  }
  const gem = passes.find((p) => p.mode === "gemini");
  if (gem) {
    const t = gem.results.reduce(
      (a, r) => ({ g: a.g + r.geminiTurns, f: a.f + r.fallbackTurns, x: a.x + r.retries }),
      { g: 0, f: 0, x: 0 },
    );
    const why: Record<string, number> = {};
    for (const r of gem.results) for (const w of r.fallbackReasons ?? []) why[w] = (why[w] ?? 0) + 1;
    const reasons = Object.entries(why).map(([k, v]) => `${k} x${v}`).join(", ");
    out.push("", `Gemini pass: ${t.g} turns answered by Gemini, ${t.f} took the rules fallback${reasons ? ` (${reasons})` : ""}, ${t.x} retries${gem.stoppedEarly ? "; stopped early on HTTP 429" : ""}.`);
  }

  out.push("", "| Fixture | Set | Expected | " + passes.map((p) => `${p.mode} (${p.label})`).join(" | ") + " |");
  out.push("| --- | --- | --- | " + passes.map(() => "---").join(" | ") + " |");
  const ids = passes[0]!.results.map((r) => r.id);
  for (const id of ids) {
    const first = passes[0]!.results.find((r) => r.id === id)!;
    if (first.holdout && hideHoldout) continue;
    const cells = passes.map((p) => {
      const r = p.results.find((x) => x.id === id)!;
      if (r.notRun || !r.level) return "not run";
      const miss = (r.kind === "scam" && r.level !== "high") || (r.kind === "legit" && r.level !== "low");
      return `${r.level} ${r.score}${miss ? " *" : ""}`;
    });
    const set = first.set === "eval" ? (first.holdout ? "holdout" : "tuning") : first.set;
    out.push(`| ${id} | ${set} | ${first.expected} | ${cells.join(" | ")} |`);
  }
  if (hideHoldout) out.push("", "_Holdout rows hidden (--hide-holdout); only their totals are shown._");
  out.push("", "`*` = scam below HIGH, or legitimate call above LOW.");
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Launcher
// ---------------------------------------------------------------------------

async function main() {
  const mode = arg("mode", "both");
  const label = arg("label", new Date().toISOString().slice(0, 16));
  const gap = Number(arg("gap", "5000"));
  const only = arg("only", "all");

  if (args.has("child")) {
    await runPass(mode as Mode, arg("out", ""), label, gap, only);
    return;
  }

  // Re-render saved passes (no API calls): --render=a.json,b.json
  const render = args.get("render");
  if (render) {
    const saved = render.split(",").map((f) => JSON.parse(readFileSync(resolve(f), "utf8")) as PassResult);
    const report = renderReport(saved, args.has("hide-holdout"));
    console.log(report);
    const reportPath = args.get("report");
    if (reportPath) writeFileSync(resolve(ROOT, reportPath), report + "\n");
    return;
  }

  const modes: Mode[] = mode === "both" ? ["rules", "gemini"] : [mode as Mode];
  const passes: PassResult[] = [];
  for (const m of modes) {
    const outFile = join(tmpdir(), `ghostline-eval-${label.replace(/[^a-z0-9-]/gi, "_")}-${m}.json`);
    console.log(`--- ${m} pass`);
    const childArgs = [
      "--yes", "tsx", "--tsconfig", join(ROOT, "tsconfig.eval.json"), __filename,
      "--child", `--mode=${m}`, `--out=${outFile}`, `--label=${label}`, `--gap=${gap}`, `--only=${only}`,
      ...(args.has("id") ? [`--id=${args.get("id")}`] : []),
      ...(args.has("hide-holdout") ? ["--hide-holdout"] : []),
    ];
    const r = spawnSync("npx", childArgs, { stdio: "inherit", cwd: ROOT, shell: process.platform === "win32" });
    if (r.status !== 0 || !existsSync(outFile)) {
      console.error(`${m} pass failed (exit ${r.status})`);
      process.exit(1);
    }
    passes.push(JSON.parse(readFileSync(outFile, "utf8")) as PassResult);
    console.log(`    results: ${outFile}`);
  }
  const report = renderReport(passes, args.has("hide-holdout"));
  console.log("\n" + report);
  const reportPath = args.get("report");
  if (reportPath) writeFileSync(resolve(ROOT, reportPath), report + "\n");
}

void main().then(
  () => setTimeout(() => process.exit(0), 50),
  (e: unknown) => {
    console.error(e instanceof Error ? `${e.name}: ${e.message}` : "eval failed");
    process.exit(1);
  },
);
