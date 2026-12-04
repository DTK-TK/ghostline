/**
 * The Kiro hooks in .kiro/hooks and the scripts they run:
 *  - the secret scanner finds secrets, never prints a value, and blocks a commit
 *  - the three save hooks run checks that exist and that pass today
 *  - the hook files are valid, match the right paths, and point at real scripts
 *
 * Fake secrets are built from pieces so this file does not contain one itself.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BIG_FILE_BYTES,
  isCommitOrPush,
  parseHookInput,
  scanDiff,
  scanLine,
  scanText,
  skipPath,
  suspiciousFile,
} from "../scripts/hooks/secret-scan.mjs";
import { CHECKS, failedTests } from "../scripts/hooks/run-checks.mjs";

const root = join(__dirname, "..");
const rand = (n: number) => "aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xYzC".repeat(4).slice(0, n);

// Fake secrets, assembled at run time.
const SB_SECRET = ["sb", "secret", rand(30)].join("_");
const SUPABASE_PAT = ["sbp", rand(40)].join("_");
const GOOGLE_AQ = ["AQ", rand(40)].join(".");
const GOOGLE_AIZA = "AIza" + rand(35);
const JWT = ["eyJ" + rand(20), rand(30), rand(30)].join(".");
const TWILIO_SID = "AC" + "0123456789abcdef".repeat(2);
const envLine = (name: string, value: string) => `${name}=${value}`;
const REAL_PHONE = "+1" + "212" + "867" + "5309"; // outside 555: looks real
const FICTION_PHONE_A = "+1" + "555" + "010" + "0000"; // area 555 (what this repo uses)
const FICTION_PHONE_B = "+1" + "416" + "555" + "0123"; // exchange 555

describe("scanLine: what counts as a secret", () => {
  it.each([
    ["Supabase secret key", SB_SECRET],
    ["Supabase access token", SUPABASE_PAT],
    ["Google / Gemini API key (AQ.)", GOOGLE_AQ],
    ["Google API key (AIza)", GOOGLE_AIZA],
    ["JWT (Supabase anon or service key)", JWT],
    ["Twilio account SID", TWILIO_SID],
  ])("%s", (name, secret) => {
    const found = scanLine(`const k = "${secret}";`);
    expect(found.length).toBeGreaterThan(0);
    expect(found[0]).toContain(name.split(" (")[0]!.split(" / ")[0]!);
  });

  it("GEMINI_API_KEY, SUPABASE_SERVICE_ROLE_KEY and TWILIO_AUTH_TOKEN with a real-looking value", () => {
    for (const name of ["GEMINI_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "TWILIO_AUTH_TOKEN"]) {
      expect(scanLine(envLine(name, rand(32)))).toEqual([`${name} with a value`]);
    }
  });

  it("empty values and placeholders are fine (that is what .env.example holds)", () => {
    for (const name of ["GEMINI_API_KEY", "SUPABASE_SERVICE_ROLE_KEY", "TWILIO_AUTH_TOKEN"]) {
      for (const value of ["", "your-key-here-1234567890", "<paste your key here>", "xxxxxxxxxxxxxxxxxxxx", "test-gemini-key-123456"]) {
        expect(scanLine(envLine(name, value)), `${name}=${value}`).toEqual([]);
      }
    }
  });

  it("test stubs shorter than a real key are fine", () => {
    expect(scanLine(envLine("GEMINI_API_KEY", "gemini-value"))).toEqual([]);
  });

  it("a +1 number is a finding unless its area code or exchange is 555", () => {
    expect(scanLine(`call ${REAL_PHONE} now`)).toEqual(["phone number outside 555"]);
    expect(scanLine(`call ${REAL_PHONE.slice(0, 5)} ${REAL_PHONE.slice(5, 8)}-${REAL_PHONE.slice(8)} now`)).toEqual(["phone number outside 555"]);
    expect(scanLine(`from ${FICTION_PHONE_A}`)).toEqual([]);
    expect(scanLine(`from ${FICTION_PHONE_B}`)).toEqual([]);
    expect(scanLine("price is $1,234,567,8901")).toEqual([]);
  });

  it('"secret-scan: allow" skips a line', () => {
    expect(scanLine(`${SB_SECRET} // secret-scan: allow`)).toEqual([]);
  });

  it("ordinary code and prose are clean", () => {
    for (const line of ["const x = 1;", "Press 1 if you are safe and NOT calling.", "https://ghostline-fmcr.vercel.app/live", "DASHBOARD_PASSCODE=<set in Vercel>"]) {
      expect(scanLine(line)).toEqual([]);
    }
  });

  it("never returns the matched text", () => {
    const names = scanLine(`${SB_SECRET} ${GOOGLE_AQ} ${REAL_PHONE}`);
    expect(names.length).toBeGreaterThanOrEqual(3);
    for (const secret of [SB_SECRET, GOOGLE_AQ, REAL_PHONE]) expect(JSON.stringify(names)).not.toContain(secret);
  });
});

describe("scanText and scanDiff", () => {
  it("scanText gives line numbers and names only", () => {
    const findings = scanText(`ok\n${envLine("GEMINI_API_KEY", rand(32))}\nok\n${SB_SECRET}\n`);
    expect(findings.map((f) => f.line)).toEqual([2, 4]);
    expect(JSON.stringify(findings)).not.toContain(rand(32));
  });

  it("scanDiff looks only at added lines, with commit, path and new line number", () => {
    const diff = [
      "commit abcdef1234567890",
      "diff --git a/lib/x.ts b/lib/x.ts",
      "--- a/lib/x.ts",
      "+++ b/lib/x.ts",
      "@@ -1,2 +10,3 @@",
      ` context ${SB_SECRET}`, // context line: not added, ignored
      `-removed ${GOOGLE_AQ}`, // removed line: ignored
      "+fine",
      `+const k = "${SB_SECRET}";`,
    ].join("\n");
    const findings = scanDiff(diff);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ commit: "abcdef1", path: "lib/x.ts", line: 12 });
    expect(JSON.stringify(findings)).not.toContain(SB_SECRET);
  });

  it("skips env files, lock files, build output and images", () => {
    for (const p of [".env.local", ".env", "package-lock.json", "node_modules/x/y.js", ".next/server/a.js", "public/a.png"]) {
      expect(skipPath(p), p).toBe(true);
    }
    for (const p of ["README.md", "lib/db.ts", ".env.example", "tests/a.test.ts"]) expect(skipPath(p), p).toBe(false);
  });
});

describe("suspiciousFile", () => {
  it("flags archives by name and anything over 5 MB, and nothing else", () => {
    for (const p of ["a.zip", "dir/b.TAR", "c.tar.gz", "d.7z", "e.rar", "f.tgz"]) expect(suspiciousFile(p, 10), p).not.toBeNull();
    expect(suspiciousFile("big.bin", BIG_FILE_BYTES + 1)).not.toBeNull();
    for (const p of ["a.ts", "README.md", "public/logo.png", "package-lock.json"]) expect(suspiciousFile(p, 300_000), p).toBeNull();
    expect(suspiciousFile("edge.bin", BIG_FILE_BYTES)).toBeNull();
  });
});

describe("hook input", () => {
  it("reads the shell command and the saved path from the event JSON", () => {
    expect(parseHookInput(JSON.stringify({ tool_name: "execute_pwsh", tool_input: { command: "git commit -m x" } })).command).toBe("git commit -m x");
    expect(parseHookInput(JSON.stringify({ toolInput: { command: "ls" } })).command).toBe("ls");
    expect(parseHookInput(JSON.stringify({ file_path: "lib/a.ts" })).path).toBe("lib/a.ts");
    expect(parseHookInput(JSON.stringify({ path: "lib/b.ts" })).path).toBe("lib/b.ts");
    expect(parseHookInput("not json")).toEqual({ command: "", path: "" });
  });

  it("only commits and pushes are checked", () => {
    for (const c of ["git commit -m x", "git add -A; git commit -m x", "git push origin main", "git -C repo commit -am y"]) expect(isCommitOrPush(c), c).toBe(true);
    for (const c of ["git status", "git log --oneline", "npm test", "echo commit", "git diff --cached"]) expect(isCommitOrPush(c), c).toBe(false);
  });
});

describe("blocking a commit (real git repo)", () => {
  const script = join(root, "scripts", "hooks", "secret-scan.mjs");

  function repo(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "ghostline-scan-"));
    const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    git("config", "user.email", "t@example.test");
    git("config", "user.name", "t");
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    git("add", "-A");
    return { dir, git };
  }
  const hook = (dir: string, command: string) =>
    spawnSync(process.execPath, [script, "--hook"], {
      cwd: dir,
      encoding: "utf8",
      input: JSON.stringify({ tool_name: "execute_pwsh", tool_input: { command } }),
    });

  it("exit 2 and no value in the output when a staged file holds a secret", () => {
    const { dir } = repo({ "a.ts": `const key = "${SB_SECRET}";\n` });
    try {
      const res = hook(dir, 'git commit -m "add key"');
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("SECRET SCAN FAILED");
      expect(res.stderr).toContain("a.ts:1");
      expect(res.stderr).toContain("sb_secret_");
      expect(res.stdout + res.stderr).not.toContain(SB_SECRET);
      expect(res.stdout + res.stderr).not.toContain(SB_SECRET.slice(-12));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("also blocks git push, and a real-looking phone number", () => {
    const { dir } = repo({ "n.md": `Call ${REAL_PHONE} tonight\n` });
    try {
      expect(hook(dir, "git push origin main").status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lets a clean commit through, and ignores commands that are not commits", () => {
    const { dir } = repo({ "ok.ts": `export const phone = "${FICTION_PHONE_A}";\n` });
    try {
      expect(hook(dir, "git commit -m ok").status).toBe(0);
      expect(hook(dir, "npm test").status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("blocks a staged archive (it can hold .env.local) and a file over 5 MB, and says why", () => {
    const { dir } = repo({ "project.zip": "PK-not-really-a-zip", "ok.ts": "export const a = 1;\n" });
    try {
      const res = hook(dir, "git commit -m x");
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("project.zip");
      expect(res.stderr).toContain("archive staged");
      expect(res.stderr).not.toContain("ok.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const big = repo({ "huge.bin": "x".repeat(BIG_FILE_BYTES + 1) });
    try {
      const res = hook(big.dir, "git push origin main");
      expect(res.status).toBe(2);
      expect(res.stderr).toContain("huge.bin");
      expect(res.stderr).toContain("over 5 MB");
    } finally {
      rmSync(big.dir, { recursive: true, force: true });
    }
  });

  it("does not block a non-commit command even when a secret is staged", () => {
    const { dir } = repo({ "a.ts": `const key = "${SB_SECRET}";\n` });
    try {
      expect(hook(dir, "git status").status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("--file scans one saved file (the on-save hook)", () => {
    const dir = mkdtempSync(join(tmpdir(), "ghostline-scan-"));
    try {
      const bad = join(dir, "bad.ts");
      writeFileSync(bad, `x = "${GOOGLE_AQ}"\n`);
      const res = spawnSync(process.execPath, [script, "--file", bad], { encoding: "utf8" });
      expect(res.status).toBe(2);
      expect(res.stdout + res.stderr).not.toContain(GOOGLE_AQ);
      const good = join(dir, "good.ts");
      writeFileSync(good, "x = 1\n");
      expect(spawnSync(process.execPath, [script, "--file", good], { encoding: "utf8" }).status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the repository itself", () => {
  it("every tracked file is clean (same scan as npm run scan-secrets:tracked)", () => {
    const res = spawnSync(process.execPath, [join(root, "scripts", "hooks", "secret-scan.mjs"), "--tracked"], { cwd: root, encoding: "utf8" });
    expect(res.stderr).toBe("");
    expect(res.status).toBe(0);
  });

  it(".env.local is ignored by git and not tracked", () => {
    const tracked = spawnSync("git", ["ls-files", ".env.local", ".env"], { cwd: root, encoding: "utf8" });
    expect(tracked.stdout.trim()).toBe("");
    const ignored = spawnSync("git", ["check-ignore", ".env.local"], { cwd: root, encoding: "utf8" });
    expect(ignored.status).toBe(0);
  });
});

describe("run-checks", () => {
  it("has the three checks the save hooks run, each pointing at test files that exist", () => {
    expect(Object.keys(CHECKS).sort()).toEqual(["detection", "persona", "sms"]);
    for (const check of Object.values(CHECKS)) {
      expect(check.files.length).toBeGreaterThan(2);
      for (const f of check.files) expect(existsSync(join(root, f)), f).toBe(true);
    }
  });

  it("the detection check includes the all-fixtures rules-only guard", () => {
    expect(CHECKS.detection.files).toContain("tests/detection-eval-fixtures.test.ts");
  });

  it("failedTests lists the failing tests from vitest output", () => {
    const out = " FAIL  tests/a.test.ts > scams > scam-bank-2 reaches HIGH\n FAIL  tests/a.test.ts > scams > scam-bank-2 reaches HIGH\n ok\n";
    expect(failedTests(out)).toEqual(["FAIL  tests/a.test.ts > scams > scam-bank-2 reaches HIGH"]);
  });
});

describe(".kiro/hooks", () => {
  const dir = join(root, ".kiro", "hooks");
  const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
  const hooks = files.map((f) => {
    const json = JSON.parse(readFileSync(join(dir, f), "utf8"));
    return { file: f, ...json.hooks[0], version: json.version, count: json.hooks.length };
  });
  const byFile = (name: string) => hooks.find((h) => h.file === `${name}.json`)!;

  it("has the five hook files (four requirements; the secret scan is two hooks)", () => {
    expect(files.sort()).toEqual([
      "detection-eval-on-scoring-save.json",
      "persona-tests-on-save.json",
      "secret-scan-before-commit.json",
      "secret-scan-on-save.json",
      "sms-safety-on-save.json",
    ]);
    for (const h of hooks) {
      expect(h.version).toBe("v1");
      expect(h.count).toBe(1);
      expect(typeof h.name).toBe("string");
      expect(["agent", "command"]).toContain(h.action.type);
    }
  });

  it("(a) scoring save -> detection check; (b) persona save -> persona check; (c) alerts save -> sms check", () => {
    const cases: Array<[string, string, string[], string[]]> = [
      ["detection-eval-on-scoring-save", "check:detection", ["lib/scoring/rules.ts", "lib\\scoring\\combine.ts", "lib/scoring/ai.ts"], ["lib/alerts.ts", "lib/twiml.ts"]],
      ["persona-tests-on-save", "check:persona", ["lib/time-waster.ts", "lib/time-waster-exit.ts", "lib/persona-tactics.ts", "lib/providers/ai.ts", "lib\\scoring\\reply-guard.ts"], ["lib/alerts.ts", "lib/db.ts"]],
      ["sms-safety-on-save", "check:sms", ["lib/alerts.ts", "lib/alert-call.ts", "lib/sms-text.ts"], ["lib/time-waster.ts", "lib/db.ts"]],
    ];
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    for (const [id, script, hits, misses] of cases) {
      const h = byFile(id);
      expect(h.trigger).toBe("PostFileSave");
      expect(h.action.type).toBe("agent");
      expect(h.action.prompt).toContain(`npm run ${script}`);
      expect(pkg.scripts[script], script).toBeTruthy();
      const re = new RegExp(h.matcher);
      for (const p of hits) expect(re.test(p), `${id} should match ${p}`).toBe(true);
      for (const p of misses) expect(re.test(p), `${id} should not match ${p}`).toBe(false);
    }
  });

  it("(a) tells the agent never to loosen the guard and to fail loudly", () => {
    const prompt = byFile("detection-eval-on-scoring-save").action.prompt as string;
    expect(prompt).toMatch(/loudly/);
    expect(prompt).toMatch(/Never edit a fixture or loosen/);
  });

  it("(d) the commit hook runs before shell commands and the save hook after any file save", () => {
    const before = byFile("secret-scan-before-commit");
    expect(before.trigger).toBe("PreToolUse");
    expect(before.action).toMatchObject({ type: "command", command: "node scripts/hooks/secret-scan.mjs --hook" });
    expect(new RegExp(before.matcher).test("execute_pwsh")).toBe(true);
    expect(new RegExp(before.matcher).test("fsWrite")).toBe(false);
    const onSave = byFile("secret-scan-on-save");
    expect(onSave.trigger).toBe("PostFileSave");
    expect(onSave.matcher).toBeUndefined(); // every file
    expect(onSave.action.command).toBe("node scripts/hooks/secret-scan.mjs --hook");
    expect(existsSync(join(root, "scripts/hooks/secret-scan.mjs"))).toBe(true);
  });

  it("the npm scripts the README documents exist", () => {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    for (const s of ["check:detection", "check:persona", "check:sms", "scan-secrets", "scan-secrets:tracked", "scan-secrets:history", "reset-demo"]) {
      expect(pkg.scripts[s], s).toBeTruthy();
    }
  });
});
