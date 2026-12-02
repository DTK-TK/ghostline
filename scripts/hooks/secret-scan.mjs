#!/usr/bin/env node
/**
 * scripts/hooks/secret-scan.mjs
 *
 * Finds secrets before they reach git. It reports WHAT matched and WHERE
 * (file and line, or commit and file) and never prints the value itself.
 *
 *   node scripts/hooks/secret-scan.mjs --staged     added lines of `git diff --cached`
 *   node scripts/hooks/secret-scan.mjs --tracked    every tracked file as it is now
 *   node scripts/hooks/secret-scan.mjs --history    every line ever added, all branches
 *   node scripts/hooks/secret-scan.mjs --file <p>   one file (the on-save hook)
 *   node scripts/hooks/secret-scan.mjs --hook       read a Kiro hook event on stdin
 *
 * Exit codes: 0 clean, 2 something found (2 is what blocks a Kiro PreToolUse
 * hook), 1 the scan itself failed.
 *
 * What counts:
 *   sb_secret_...            a Supabase secret key
 *   AQ.xxxx / AIza...        a Google (Gemini) API key
 *   eyJ...eyJ...             a JWT, which is what Supabase anon and service keys are
 *   AC<32 hex> / SK<32 hex>  a Twilio account SID or API key
 *   GEMINI_API_KEY=value, SUPABASE_SERVICE_ROLE_KEY=value, TWILIO_AUTH_TOKEN=value
 *                            with a real-looking value (placeholders and empty are fine)
 *   +1 phone numbers         when neither the area code nor the exchange is 555
 *                            (555 numbers are fiction; the demo data uses only those)
 *
 * A line containing "secret-scan: allow" is skipped.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

/** [name, regex]. Regexes have no capture needs; the value is never printed. */
export const PATTERNS = [
  ["Supabase secret key (sb_secret_)", /sb_secret_[A-Za-z0-9_-]{8,}/],
  ["Google / Gemini API key (AQ.)", /\bAQ\.[A-Za-z0-9_-]{20,}/],
  ["Google API key (AIza)", /\bAIza[0-9A-Za-z_-]{30,}/],
  ["JWT (Supabase anon or service key)", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["Twilio account SID", /\bAC[0-9a-f]{32}\b/],
  ["Twilio API key SID", /\bSK[0-9a-f]{32}\b/],
];

/** Env-style assignments whose value must be empty or a placeholder. */
export const SECRET_ENV_NAMES = ["GEMINI_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "TWILIO_AUTH_TOKEN"];

const ENV_ASSIGNMENT = new RegExp(
  String.raw`\b(${SECRET_ENV_NAMES.join("|")})\b\s*[:=]\s*["']?([^\s"'#]+)`,
);

const PLACEHOLDER = /^(?:your[-_]|<|\.{3}|x{3,}|\*{3,}|changeme|placeholder|example|fake|dummy|test|todo|\$\{|\$\(|process\.env|env\.|mem\.|vi\.)/i;

export const ALLOW_MARK = "secret-scan: allow";

const PHONE = /(?<![\d+])\+1[ .-]?\(?(\d{3})\)?[ .-]?(\d{3})[ .-]?(\d{4})(?!\d)/g;

function looksLikeSecretValue(value) {
  if (value.length < 16) return false;
  if (PLACEHOLDER.test(value)) return false;
  return true;
}

/** Names of the patterns that match one line. Never returns the matched text. */
export function scanLine(line) {
  if (line.includes(ALLOW_MARK)) return [];
  const found = [];
  for (const [name, re] of PATTERNS) if (re.test(line)) found.push(name);
  const env = ENV_ASSIGNMENT.exec(line);
  if (env && looksLikeSecretValue(env[2])) found.push(`${env[1]} with a value`);
  for (const m of line.matchAll(PHONE)) {
    const [, area, exchange] = m;
    if (area[0] < "2") continue; // not a real area code
    if (area !== "555" && exchange !== "555") {
      found.push("phone number outside 555");
      break;
    }
  }
  return found;
}

/** Findings in a block of text: [{ line, name }]. */
export function scanText(text) {
  const out = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const name of scanLine(line)) out.push({ line: i + 1, name });
  });
  return out;
}

/**
 * Findings in a unified diff (git diff, git log -p): only added lines count.
 * Returns [{ commit, path, line, name }] with no values.
 */
export function scanDiff(diff) {
  const out = [];
  let commit = "";
  let path = "";
  let newLine = 0;
  for (const raw of diff.split(/\r?\n/)) {
    const c = /^commit ([0-9a-f]{7,40})/.exec(raw);
    if (c) {
      commit = c[1].slice(0, 7);
      continue;
    }
    if (raw.startsWith("+++ ")) {
      path = raw.slice(4).replace(/^b\//, "");
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (h) {
      newLine = Number(h[1]);
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      for (const name of scanLine(raw.slice(1))) out.push({ commit, path, line: newLine, name });
      newLine += 1;
    } else if (!raw.startsWith("-") && !raw.startsWith("\\")) {
      newLine += 1;
    }
  }
  return out;
}

/** Files that are never worth scanning. */
export function skipPath(p) {
  return (
    /(^|\/)(node_modules|\.next|\.git)\//.test(p) ||
    /(^|\/)package-lock\.json$/.test(p) ||
    /\.(png|jpg|jpeg|gif|ico|webp|pdf|woff2?|ttf|zip)$/i.test(p) ||
    /(^|\/)\.env(\.local)?$/.test(p) // gitignored; checked separately by --tracked
  );
}

// ---------------------------------------------------------------------------
// Hook input
// ---------------------------------------------------------------------------

/** Pulls the shell command and the file path out of whatever hook JSON Kiro sends. */
export function parseHookInput(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { command: "", path: "" };
  }
  const pick = (obj, keys) => {
    for (const k of keys) if (obj && typeof obj[k] === "string") return obj[k];
    return "";
  };
  const inputs = [data, data?.tool_input, data?.toolInput, data?.input, data?.args, data?.arguments].filter(Boolean);
  let command = "";
  let path = "";
  for (const o of inputs) {
    command ||= pick(o, ["command", "cmd", "script"]);
    path ||= pick(o, ["file_path", "filePath", "path", "file"]);
  }
  return { command, path };
}

/** True when a shell command commits or pushes. */
export function isCommitOrPush(command) {
  return /\bgit\b[^|;&\n]*\b(commit|push)\b/.test(command);
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

function git(args, opts = {}) {
  return spawnSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts });
}

function report(title, findings) {
  if (findings.length === 0) {
    console.log(`secret-scan: ${title}: clean`);
    return 0;
  }
  console.error(`\nSECRET SCAN FAILED: ${title}: ${findings.length} finding(s). Values are not shown.`);
  for (const f of findings) {
    const where = f.commit ? `commit ${f.commit} ${f.path}:${f.line}` : `${f.path}:${f.line}`;
    console.error(`  - ${f.name}  (${where})`);
  }
  console.error("Remove it, rotate it if it was ever real, or mark a harmless line with: secret-scan: allow\n");
  return 2;
}

function scanStaged() {
  const diff = git(["diff", "--cached", "--no-color", "-U0"]);
  if (diff.status !== 0) throw new Error("git diff --cached failed");
  return report("staged changes", scanDiff(diff.stdout).filter((f) => !skipPath(f.path)));
}

function scanTracked() {
  const list = git(["ls-files", "-z"]);
  if (list.status !== 0) throw new Error("git ls-files failed");
  const findings = [];
  for (const path of list.stdout.split("\0").filter(Boolean)) {
    if (skipPath(path) || !existsSync(path)) continue;
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    for (const f of scanText(text)) findings.push({ path, ...f });
  }
  // .env.local must stay out of git.
  const tracked = new Set(list.stdout.split("\0"));
  for (const env of [".env", ".env.local"]) {
    if (tracked.has(env)) findings.push({ path: env, line: 0, name: "env file is tracked by git" });
  }
  return report("tracked files", findings);
}

function scanHistory() {
  return new Promise((resolve, reject) => {
    const child = spawn("git", ["log", "--all", "-p", "--no-color", "--no-ext-diff", "-U0", "--format=commit %H"]);
    const findings = [];
    let commit = "";
    let path = "";
    let newLine = 0;
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (raw) => {
      const c = /^commit ([0-9a-f]{7,40})/.exec(raw);
      if (c) {
        commit = c[1].slice(0, 7);
        return;
      }
      if (raw.startsWith("+++ ")) {
        path = raw.slice(4).replace(/^b\//, "");
        return;
      }
      const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
      if (h) {
        newLine = Number(h[1]);
        return;
      }
      if (raw.startsWith("+") && !raw.startsWith("+++")) {
        if (!skipPath(path)) for (const name of scanLine(raw.slice(1))) findings.push({ commit, path, line: newLine, name });
        newLine += 1;
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error("git log failed"));
      else resolve(report("git history (all branches)", findings));
    });
  });
}

function scanFile(path) {
  if (!path || skipPath(path.replace(/\\/g, "/")) || !existsSync(path)) {
    console.log(`secret-scan: nothing to scan for "${path}"`);
    return 0;
  }
  const findings = scanText(readFileSync(path, "utf8")).map((f) => ({ path, ...f }));
  return report(path, findings);
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

async function runHook() {
  const { command, path } = parseHookInput(await readStdin());
  // Before a shell command: only commits and pushes are checked.
  if (command) {
    if (!isCommitOrPush(command)) return 0;
    const staged = scanStaged();
    // `git commit -a` also takes tracked, unstaged edits.
    const unstaged = /\s-\w*a\w*\b|--all\b/.test(command) ? reportWorkingTree() : 0;
    return staged || unstaged;
  }
  // After a file save.
  if (path) return scanFile(path);
  return scanStaged();
}

function reportWorkingTree() {
  const diff = git(["diff", "--no-color", "-U0"]);
  if (diff.status !== 0) throw new Error("git diff failed");
  return report("unstaged changes (git commit -a)", scanDiff(diff.stdout).filter((f) => !skipPath(f.path)));
}

async function main(argv) {
  const mode = argv[0];
  if (mode === "--staged") return scanStaged();
  if (mode === "--tracked") return scanTracked();
  if (mode === "--history") return scanHistory();
  if (mode === "--file") return scanFile(argv[1] ?? "");
  if (mode === "--hook") return runHook();
  console.error("usage: secret-scan.mjs --staged | --tracked | --history | --file <path> | --hook");
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error("secret-scan failed:", err instanceof Error ? err.message : "error");
      process.exitCode = 1;
    },
  );
}
