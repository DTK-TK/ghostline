/**
 * scripts/design-compare.mjs
 *
 * Dev tool: opens a mockup (file://) and the matching app page in headless
 * Chrome at 1440px, waits for the animations, then compares every text element
 * by its text: box (x, y, w, h) and computed colour, font and background.
 * Writes screenshots to tmp-compare/. Needs the dev server running with
 * DESIGN_PREVIEW=true DEMO_MODE=true DASHBOARD_PASSCODE=ghost-demo-2026.
 *
 *   node scripts/design-compare.mjs live|try|landing [baseUrl]
 */
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { tmpdir } from "node:os";

const CHROME = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const [, , which = "live", base = "http://localhost:3100"] = process.argv;
const PAIRS = {
  live: { mock: "Live.dc.html", app: "/design-preview/live", height: 1120 },
  try: { mock: "TryCall.dc.html", app: "/design-preview/try", height: 1000 },
  landing: { mock: "Landing.dc.html", app: "/", height: 2400 },
};
const pair = PAIRS[which];
const PORT = 9400 + Math.floor(Math.random() * 500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, "--no-first-run", "--hide-scrollbars",
  `--user-data-dir=${join(tmpdir(), `ghostline-compare-${PORT}`)}`, `--window-size=1440,${pair.height}`, "about:blank",
], { stdio: "ignore" });

async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error("Chrome did not start");
}

function client(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") console.log("PAGE EXCEPTION", m.params.exceptionDetails.exception?.description?.slice(0, 300));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") console.log("PAGE ERROR", JSON.stringify(m.params.args.map((a) => a.value ?? a.description)).slice(0, 400));
  };
  const open = new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id; pending.set(i, res); setTimeout(() => { if (pending.has(i)) { pending.delete(i); console.log("timeout", method); res({ result: { result: { value: { out: [], scrollH: 0 } }, data: "" } }); } }, 20000); ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { open, send, close: () => ws.close() };
}

const EXTRACT = `(() => {
  const out = [];
  const props = ["color","backgroundColor","fontFamily","fontSize","fontWeight","letterSpacing","lineHeight","borderRadius","borderTopColor","borderTopWidth","opacity"];
  for (const el of document.querySelectorAll("body *")) {
    if (["SCRIPT","STYLE","X-DC","HELMET","LINK","PATH","CIRCLE","RECT","NEXT-ROUTE-ANNOUNCER"].includes(el.tagName.toUpperCase()) ) continue;
    const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("").replace(/\\s+/g," ").trim();
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const cs = getComputedStyle(el);
    const st = {}; for (const p of props) st[p] = cs[p];
    out.push({ tag: el.tagName.toLowerCase(), text: own.slice(0, 60), x: Math.round(r.x*10)/10, y: Math.round((r.y + scrollY)*10)/10, w: Math.round(r.width*10)/10, h: Math.round(r.height*10)/10, st });
  }
  const sheets = [...document.styleSheets].map(s => { let n = -1; try { n = s.cssRules.length; } catch {} return (s.href || "inline").slice(-60) + " rules=" + n; });
  const anims = [...document.querySelectorAll(".up")].slice(0, 8).map(e => { const cs = getComputedStyle(e); return cs.animationName + " " + cs.animationDuration + " " + cs.animationDelay + " " + cs.animationPlayState + " op=" + cs.opacity + " n=" + e.getAnimations().map(a => a.playState + ":" + Math.round(a.currentTime)).join(","); });
  return { out, sheets, anims, scrollH: document.documentElement.scrollHeight };
})()`;

async function load(c, url, shot) {
  await c.send("Page.navigate", { url });
  await sleep(1500);
  await c.send("Runtime.evaluate", { expression: "document.fonts.ready.then(()=>1)", awaitPromise: true });
  await sleep(4500);
  const r = await c.send("Runtime.evaluate", { expression: EXTRACT, returnByValue: true });
  const val = r.result.result.value;
  const full = await c.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: 1440, height: Math.min(val.scrollH, 4000), scale: 1 } });
  writeFileSync(shot, Buffer.from(full.result.data, "base64"));
  return val;
}

try {
  mkdirSync("tmp-compare", { recursive: true });
  const c = client(await target());
  await c.open;
  await c.send("Page.enable");
  await c.send("Runtime.enable");
  await c.send("Network.enable");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: pair.height, deviceScaleFactor: 1, mobile: false });
  // Passcode cookie for the preview.
  const res = await fetch(`${base}/api/unlock`, { method: "POST", body: new URLSearchParams({ passcode: "ghost-demo-2026", next: "/live" }), redirect: "manual" });
  const cookie = res.headers.getSetCookie().find((x) => x.startsWith("ghostline_dash="));
  if (cookie) {
    await c.send("Network.setCookie", { name: "ghostline_dash", value: cookie.split(";")[0].split("=")[1], url: base });
  }
  const mock = await load(c, "file:///" + resolve("docs/design/redesign", pair.mock).replaceAll("\\", "/"), `tmp-compare/${which}-mock.png`);
  const app = await load(c, base + pair.app, `tmp-compare/${which}-app.png`);
  console.log("app anims:", app.anims, "mock anims:", mock.anims);
  writeFileSync(`tmp-compare/${which}-mock.json`, JSON.stringify(mock, null, 1));
  writeFileSync(`tmp-compare/${which}-app.json`, JSON.stringify(app, null, 1));

  // Match by (tag-less) text, in order, among elements with own text.
  const used = new Set();
  let diffs = 0;
  const norm = (s) => s.replace(/[\u2018\u2019]/g, "'");
  for (const m of mock.out.filter((e) => e.text)) {
    const idx = app.out.findIndex((a, i) => !used.has(i) && a.text && norm(a.text) === norm(m.text));
    if (idx < 0) { console.log(`MISSING in app: "${m.text}"`); diffs++; continue; }
    used.add(idx);
    const a = app.out[idx];
    const d = [];
    for (const k of ["x", "y", "w", "h"]) if (Math.abs(m[k] - a[k]) > 1.5) d.push(`${k}: ${m[k]} -> ${a[k]}`);
    for (const k of Object.keys(m.st)) {
      let mv = m.st[k], av = a.st[k];
      if (k === "fontFamily") { mv = mv.split(",")[0].replace(/["']/g, "").trim(); av = av.split(",")[0].replace(/["']/g, "").trim(); }
      if (k === "lineHeight" && mv === "normal") continue;
      if (mv !== av) d.push(`${k}: ${mv} -> ${av}`);
    }
    if (d.length) { diffs++; console.log(`DIFF "${m.text}" <${m.tag}>/<${a.tag}>\n   ${d.join("\n   ")}`); }
  }
  console.log(`\nscrollHeight mock=${mock.scrollH} app=${app.scrollH}; text elements with differences: ${diffs}`);
  // Pixel diff of the two screenshots, in the browser (canvas), no extra packages.
  const a64 = readFileSync(`tmp-compare/${which}-mock.png`).toString("base64");
  const b64 = readFileSync(`tmp-compare/${which}-app.png`).toString("base64");
  await c.send("Page.navigate", { url: "about:blank" });
  await sleep(300);
  const px = await c.send("Runtime.evaluate", {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = "data:image/png;base64," + s; });
      const [a, b] = await Promise.all([load(${JSON.stringify(a64)}), load(${JSON.stringify(b64)})]);
      const w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
      const get = (img) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); x.drawImage(img, 0, 0); return x.getImageData(0, 0, w, h).data; };
      const da = get(a), db = get(b);
      let diff = 0; const rows = new Map();
      for (let i = 0; i < da.length; i += 4) {
        const d = Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
        if (d > 24) { diff++; const y = Math.floor(i / 4 / w); const band = Math.floor(y / 20) * 20; rows.set(band, (rows.get(band) || 0) + 1); }
      }
      const bands = [...rows.entries()].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([y, n]) => "y" + y + "-" + (y + 20) + ":" + n);
      return { w, h, sizeA: a.width + "x" + a.height, sizeB: b.width + "x" + b.height, diff, pct: (100 * diff / (w * h)).toFixed(3), bands };
    })()`,
  });
  console.log("pixel diff:", JSON.stringify(px.result.result.value));
  c.close();} finally {
  chrome.kill();
}
