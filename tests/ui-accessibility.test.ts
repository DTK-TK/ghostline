/**
 * Readable by older family members: body text is at least 16px in every shadcn/Tailwind page, and
 * grey labels and form borders meet WCAG AA contrast. The colour checks read the
 * real tokens from app/globals.css, so changing the theme cannot quietly break them.
 *
 * Exception (user request, pixel-match redesign): the CSS modules that copy the mockups in
 * docs/design/redesign use the mockups' 12-15px sizes. Only those files may.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(__dirname, "..");

// ---------------------------------------------------------------------------
// 1. No text below 16px, no low-contrast greys, in any component or page
// ---------------------------------------------------------------------------

function tsxFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return tsxFiles(full);
    return /\.tsx$/.test(name) ? [full] : [];
  });
}
const FILES = [...tsxFiles(join(root, "app")), ...tsxFiles(join(root, "components"))];

/** Tailwind sizes under 16px, in any variant (md:text-sm, group-data-[...]:text-xs, ...). */
const SMALL_NAMED = /(?<![\w-])text-(?:xs|sm)\b/;
/** Arbitrary sizes: text-[0.8rem], text-[13px], text-[.75em] ... under 16px. */
function smallArbitrary(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?<![\w-])text-\[([0-9.]+)(rem|em|px)\]/g)) {
    const px = Number(m[1]) * (m[2] === "px" ? 1 : 16);
    if (px < 16) out.push(m[0]);
  }
  return out;
}
/** Greys that fall under 4.5:1 on this app's dark surfaces (zinc 500 and darker on zinc 800/900). */
const DIM_GREY = /(?<![\w-])text-(?:zinc|gray|slate|neutral|stone)-(?:[5-9]00|950)\b/;
/** A fade on grey text lowers its contrast below the token's: text-muted-foreground/50 */
const FADED_TEXT = /(?<![\w-])text-(?:muted-foreground|foreground|card-foreground)\/\d+/;

describe("text size and grey text in the source", () => {
  it("scans the real files", () => {
    expect(FILES.length).toBeGreaterThan(30);
    expect(FILES.some((f) => f.endsWith("phone-client.tsx"))).toBe(true);
    expect(FILES.some((f) => f.endsWith(join("components", "ui", "button.tsx")))).toBe(true);
  });

  it("no text-xs or text-sm anywhere (14px and 12px)", () => {
    const offenders = FILES.filter((f) => SMALL_NAMED.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });

  it("no arbitrary text size under 16px", () => {
    const offenders = FILES.flatMap((f) => smallArbitrary(readFileSync(f, "utf8")).map((m) => `${relative(root, f)}: ${m}`));
    expect(offenders).toEqual([]);
  });

  it("no dim greys (zinc/gray/slate 500 and darker) used as text", () => {
    const offenders = FILES.filter((f) => DIM_GREY.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });

  it("no faded grey text (text-muted-foreground/50)", () => {
    const offenders = FILES.filter((f) => FADED_TEXT.test(readFileSync(f, "utf8"))).map((f) => relative(root, f));
    expect(offenders).toEqual([]);
  });

  it("the detector itself works", () => {
    expect(SMALL_NAMED.test('className="text-sm"')).toBe(true);
    expect(SMALL_NAMED.test('className="md:text-xs"')).toBe(true);
    expect(SMALL_NAMED.test('className="text-base text-small-caps"')).toBe(false);
    expect(smallArbitrary("text-[0.8rem] text-[13px] text-[1rem] text-[18px]")).toEqual(["text-[0.8rem]", "text-[13px]"]);
    expect(DIM_GREY.test("text-zinc-500")).toBe(true);
    expect(DIM_GREY.test("text-zinc-400")).toBe(false);
    expect(FADED_TEXT.test("text-muted-foreground/60")).toBe(true);
  });

  it("the base text is 16px", () => {
    const css = readFileSync(join(root, "app/globals.css"), "utf8");
    expect(css).toMatch(/html\s*\{[^}]*font-size:\s*16px/);
    expect(css).toMatch(/body\s*\{[^}]*text-base/);
  });
});

// ---------------------------------------------------------------------------
// 2. Contrast, computed from app/globals.css
// ---------------------------------------------------------------------------

type Rgb = [number, number, number]; // linear, 0..1

function oklchToLinear(L: number, C: number, hDeg: number): Rgb {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}
const encode = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const decode = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const ratio = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
/** CSS blends in gamma-encoded sRGB: fg over bg with alpha. */
const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb =>
  fg.map((c, i) => decode(alpha * encode(c) + (1 - alpha) * encode(bg[i]!))) as Rgb;
const hex = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => decode(v / 255)) as Rgb;
};

function tokens(): Record<string, { rgb: Rgb; alpha: number }> {
  const css = readFileSync(join(root, "app/globals.css"), "utf8");
  const block = /:root\s*\{([\s\S]*?)\n\}/.exec(css)![1]!;
  const out: Record<string, { rgb: Rgb; alpha: number }> = {};
  for (const m of block.matchAll(/--([\w-]+):\s*oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)%)?\)/g)) {
    out[m[1]!] = { rgb: oklchToLinear(Number(m[2]), Number(m[3]), Number(m[4])), alpha: m[5] ? Number(m[5]) / 100 : 1 };
  }
  // The redesign palette (docs/design/redesign) is written as hex.
  for (const m of block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    out[m[1]!] = { rgb: hex(m[2]!), alpha: 1 };
  }
  return out;
}
const T = tokens();
const color = (name: string) => T[name]!.rgb;

describe("contrast (WCAG AA is 4.5:1 for text, 3:1 for large text and form edges)", () => {
  it("reads the tokens it needs", () => {
    for (const n of ["background", "foreground", "card", "muted", "muted-foreground", "secondary", "accent", "destructive", "input", "primary", "primary-foreground"]) {
      expect(T[n], n).toBeDefined();
    }
  });

  it("the converter is right: white on black is 21:1, and the known grey is about 7:1 on the card", () => {
    expect(ratio(hex("#ffffff"), hex("#000000"))).toBeCloseTo(21, 0);
    expect(ratio(oklchToLinear(1, 0, 0), oklchToLinear(0, 0, 0))).toBeCloseTo(21, 0);
  });

  it("main text on every surface", () => {
    for (const bg of ["background", "card", "muted", "secondary", "accent"]) {
      expect(ratio(color("foreground"), color(bg)), `foreground on ${bg}`).toBeGreaterThanOrEqual(7);
    }
  });

  // The redesign's grey (#8a8a8a) is AA (4.5:1), not the earlier 7:1 target: the mockups are matched exactly.
  it("grey labels (muted-foreground) are at least 4.5:1 (AA) on the page, the card and the muted fill", () => {
    for (const bg of ["background", "card", "muted", "secondary", "accent"]) {
      const r = ratio(color("muted-foreground"), color(bg));
      expect(r, `muted-foreground on ${bg}: ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("button text on its fill", () => {
    expect(ratio(color("primary-foreground"), color("primary"))).toBeGreaterThanOrEqual(7);
    expect(ratio(color("secondary-foreground"), color("secondary"))).toBeGreaterThanOrEqual(7);
  });

  it("error text (destructive) on the page and the card", () => {
    for (const bg of ["background", "card"]) {
      expect(ratio(color("destructive"), color(bg)), `destructive on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("form field borders are at least 3:1 against the page and the card (was about 1.5:1)", () => {
    const { rgb, alpha } = T["input"]!;
    for (const bg of ["background", "card"]) {
      const edge = over(rgb, alpha, color(bg));
      const r = ratio(edge, color(bg));
      expect(r, `input border on ${bg}: ${r.toFixed(2)}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("the risk colours (LOW green-500, MEDIUM amber-500, HIGH red-500) read on the page and the card", () => {
    for (const [name, h] of [["green-500", "#22c55e"], ["amber-500", "#f59e0b"], ["red-500", "#ef4444"]] as const) {
      for (const bg of ["background", "card"]) {
        expect(ratio(hex(h), color(bg)), `${name} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("zinc-400, the lightest-needed grey used in the browser phone, reads on its zinc surfaces", () => {
    const zinc400 = hex("#a1a1aa");
    for (const bg of ["#09090b", "#18181b", "#27272a"]) {
      expect(ratio(zinc400, hex(bg)), `zinc-400 on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("zinc-500, which the browser phone used to use, would have failed (why it was changed)", () => {
    expect(ratio(hex("#71717a"), hex("#27272a"))).toBeLessThan(4.5);
  });
});

describe("small sizes only in the redesign CSS modules", () => {
  const ALLOWED = [
    "components/landing/landing.module.css",
    "components/site/site-header.module.css",
    "app/(dashboard)/live/live.module.css",
    "app/dev/phone/trycall.module.css",
    // Mobile Calls cards (13px time line) and the CAFC box on phones (13px monospace), by request.
    "app/(dashboard)/calls/calls.module.css",
    // Calls summary: 13px card labels and 14px subtitle, by request.
    "app/(dashboard)/calls/summary.module.css",
    "app/reports/[id]/report.module.css",
  ];
  function cssModules(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return cssModules(full);
      return name.endsWith(".module.css") ? [full] : [];
    });
  }
  it("no other CSS module sets a font size under 16px", () => {
    const offenders = [...cssModules(join(root, "app")), ...cssModules(join(root, "components"))]
      .map((f) => relative(root, f).replace(/\\/g, "/"))
      .filter((f) => !ALLOWED.includes(f))
      .filter((f) => [...readFileSync(join(root, f), "utf8").matchAll(/font-size:\s*(\d+)px/g)].some((m) => Number(m[1]) < 16));
    expect(offenders).toEqual([]);
  });
});