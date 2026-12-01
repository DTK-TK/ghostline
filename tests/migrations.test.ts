/**
 * Static checks on the SQL (no database in the test run). Running the seed
 * twice against a real Supabase project is a manual check.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const migration0007 = read("supabase/migrations/0007_twilio_number.sql");
const seed = read("supabase/seeds/demo.sql");
const seedCode = seed
  .split("\n")
  .filter((line) => !line.trim().startsWith("--"))
  .join("\n");

describe("migration 0007 (audit fixes #1 and #4)", () => {
  it("adds households.twilio_number with a unique index, re-runnably", () => {
    expect(migration0007).toMatch(/ALTER TABLE households ADD COLUMN IF NOT EXISTS twilio_number text/);
    expect(migration0007).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS \w+\s+ON households \(twilio_number\)/);
  });

  it("adds the unique keys the seed's ON CONFLICT clauses need", () => {
    expect(migration0007).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS \w+\s+ON contacts \(household_id, phone\)/);
    expect(migration0007).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS \w+\s+ON family_members \(household_id, phone\)/);
  });

  it("is the last migration, in number order", () => {
    const files = readdirSync(join(root, "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();
    expect(files.at(-1)).toBe("0007_twilio_number.sql");
    expect(files.map((f) => f.slice(0, 4))).toEqual(["0001", "0002", "0003", "0004", "0005", "0006", "0007"]);
  });
});

describe("demo seed is re-runnable (audit fix #4)", () => {
  it("guards every insert with ON CONFLICT DO NOTHING", () => {
    const inserts = seedCode.match(/INSERT INTO/g) ?? [];
    const guards = seedCode.match(/ON CONFLICT \([^)]+\) DO NOTHING/g) ?? [];
    expect(inserts.length).toBe(3);
    expect(guards.length).toBe(inserts.length);
    expect(seedCode).toContain("ON CONFLICT (twilio_number) DO NOTHING");
  });

  it("reads every setting through NULLIF so an empty value uses the default", () => {
    const reads = seedCode.match(/current_setting\('app\.seed_\w+', true\)/g) ?? [];
    const guarded = seedCode.match(/NULLIF\(current_setting\('app\.seed_\w+', true\), ''\)/g) ?? [];
    expect(reads.length).toBeGreaterThan(0);
    expect(guarded.length).toBe(reads.length);
  });

  it("stores the Twilio number and the senior's phone in different columns", () => {
    expect(seedCode).toMatch(/INSERT INTO households \(family_name, senior_phone, twilio_number,/);
    expect(seedCode).toContain("'+15555550100'");
  });

  it("marks the household as the demo household and finds it by twilio_number", () => {
    expect(seedCode).toMatch(/VALUES \('Sun', v_senior, v_twilio, v_hash, true, true\)/);
    expect(seedCode).toContain("WHERE twilio_number = v_twilio");
  });

  it("uses only fake 555 placeholder numbers", () => {
    const numbers = seedCode.match(/\+1\d{10}/g) ?? [];
    expect(numbers.length).toBeGreaterThan(0);
    // 555 as the area code or the exchange: never a real subscriber.
    for (const n of numbers) expect(n).toMatch(/^\+1(555\d{7}|\d{3}555\d{4})$/);
  });
});
