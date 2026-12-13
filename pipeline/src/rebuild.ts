/**
 * Rebuild areas after a change to ground or scene code (or their data), so that a mistake shows after the first area,
 * not after the whole night:
 *
 *   npm run rebuild -- stuttgart                          # every area of the region, ground → scene → render, then export
 *   npm run rebuild -- stuttgart --from scene             # scene → render (ground unchanged)
 *   npm run rebuild -- metro-east-north metro-west-north  # only these areas (export still takes all of the region's)
 *   npm run rebuild -- stuttgart --canary metro-north-west --at 48.85,9.08;48.86,9.12
 *
 * 1. Canary first (--canary, default the first area): built, then the region exported (dev cache) and screenshots of
 *    --at (default: the canary's centre) taken on the running dev server. Their paths are printed: look at them while
 *    the rest builds, stop the run if they are wrong.
 * 2. Every area is checked, and the run stops at the first that fails:
 *    - render after ground/scene must have tiles to render (render.ts --stale redraws tiles older than their ground/scene);
 *    - a few sample tiles are compared before/after and the share of changed pixels logged (0 % everywhere: the
 *      change did not reach the pictures, a warning);
 * 3. The export at the end must encode tiles.
 *
 * Runs at nice 15. Logs and screenshots: data/rebuild/<date-time>/. Export takes the region's full area list, in
 * the order of the published (or else cached) world.json: one area alone would shrink the map.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { AREAS } from "./areas.ts";
import { DATA, DERIVED, CHROME, CHROME_ARGS, siteUrl } from "./paths.ts";
import { HOSTING } from "./hosting.ts";

const STEPS = ["ground", "scene", "render"] as const;
const argv = process.argv.slice(2);
const opt = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const names = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
if (!names.length) throw new Error("usage: npm run rebuild -- <region | areas…> [--from ground|scene|render] [--canary <area>] [--at lat,lon;…]");

const regionOf = (a: string) => { if (!AREAS[a]) throw new Error(`unknown area ${a}`); return AREAS[a].region; };
const isRegion = names.length === 1 && !AREAS[names[0]];
const region = isRegion ? names[0] : regionOf(names[0]);
const regionAreas = Object.keys(AREAS).filter((a) => AREAS[a].region === region);
if (!regionAreas.length) throw new Error(`no areas for ${region}`);
const areas = isRegion ? regionAreas : names;
for (const a of areas) if (regionOf(a) !== region) throw new Error(`${a} is in ${regionOf(a)}, not ${region}: one region per run`);
const from = (opt("from") ?? "ground") as (typeof STEPS)[number];
if (!STEPS.includes(from)) throw new Error(`--from ${from}: one of ${STEPS.join(", ")}`);
const steps = STEPS.slice(STEPS.indexOf(from));
const canary = opt("canary") ?? areas[0];
if (!areas.includes(canary)) throw new Error(`--canary ${canary} is not one of the areas being rebuilt`);
const order = [canary, ...areas.filter((a) => a !== canary)];

/**
 * the region's areas for export: production's world.json order, else the cache's; new ones after, once rendered (the
 * canary of a first build exports alone). Areas already on the map stay listed: export fails if one is missing.
 */
const published: unknown = await fetch(`${HOSTING.origin}/regions/${region}/data/world.json?t=${Date.now()}`)
  .then((r) => (r.ok ? r.json() : null)).catch(() => null);

function exportList(): string[] {
  const local = [join(DATA, "web", "regions", region, "data", "world.json"), join(DATA, "web-state", `${region}.json`)];
  for (const f of [published, ...local]) {
    if (typeof f === "string" && !existsSync(f)) continue;
    const raw: unknown = (typeof f === "string" ? JSON.parse(readFileSync(f, "utf8")) : (f as { areas?: unknown } | null))?.areas;
    const listed = Array.isArray(raw) ? raw.map((a) => (typeof a === "string" ? a : a?.id)).filter((a): a is string => typeof a === "string") : [];
    if (listed.length) return [...listed.filter((a) => regionAreas.includes(a)), ...regionAreas.filter((a) => !listed.includes(a) && rendered(a))];
  }
  console.warn(`  no world.json with an area list for ${region}: exporting in areas.ts order`);
  return regionAreas.filter(rendered);
}
const rendered = (a: string) => existsSync(join(DERIVED, a, "manifest.json"));

const now = new Date(), pad = (n: number) => String(n).padStart(2, "0");
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`; // local time
const LOG = join(DATA, "rebuild", stamp);
mkdirSync(LOG, { recursive: true });
const t0 = Date.now(), clock = () => `${Math.round((Date.now() - t0) / 60000)} min`;
const fail = (msg: string): never => { console.error(`\n✗ ${msg}\n  logs: ${LOG}`); process.exit(1); };

/** one pipeline step at nice 15; its output to <log>/<area>-<step>.log, returned */
function run(script: string, args: string[], log: string): string {
  const r = spawnSync("nice", ["-n", "15", "npx", "tsx", `src/${script}.ts`, ...args], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", maxBuffer: 1 << 30 });
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  writeFileSync(join(LOG, log), out);
  if (r.status !== 0) fail(`${script} ${args.join(" ")} exited ${r.status}: ${out.trim().split("\n").slice(-3).join(" | ")}`);
  return out;
}

/** up to 6 existing render tiles spread over the area, kept in memory to compare after the render */
function samples(area: string) {
  const dir = join(DERIVED, area, "render");
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".png")).sort() : [];
  const pick = files.length <= 6 ? files : Array.from({ length: 6 }, (_, i) => files[Math.floor(((i + 0.5) * files.length) / 6)]);
  return pick.map((f) => ({ f, before: readFileSync(join(dir, f)) }));
}
async function changed(area: string, before: Array<{ f: string; before: Buffer }>) {
  let diff = 0, total = 0;
  for (const s of before) {
    const a = await sharp(s.before).ensureAlpha().raw().toBuffer(), b = await sharp(join(DERIVED, area, "render", s.f)).ensureAlpha().raw().toBuffer();
    if (a.length !== b.length) { diff += a.length / 4; total += a.length / 4; continue; }
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) diff++;
    total += a.length / 4;
  }
  return total ? (100 * diff) / total : NaN;
}

const report: string[] = [];
async function build(area: string) {
  console.log(`${clock()}  ${area}: ${steps.join(" → ")}`);
  for (const step of steps.filter((s) => s !== "render")) {
    const out = run(step, [area], `${area}-${step}.log`);
    for (const l of out.split("\n")) if (/^\s*(crops|fields|gardens|football goals):/.test(l)) console.log(`    ${l.trim()}`);
  }
  const before = samples(area);
  const out = run("render", [area, "-j", "2", "--stale"], `${area}-render.log`);
  // cut-out tiles (painted landmarks) are composed over the render: recompose them, or the old render shows around each landmark
  if (existsSync(join(DERIVED, area, "cutouts.json"))) run("cutout", [area], `${area}-cutout.log`);
  const m = out.match(/(\d+) tiles, (\d+) to render/);
  if (!m) fail(`${area}: render printed no tile count`);
  const [all, todo] = [Number(m![1]), Number(m![2])];
  if (steps.length > 1 && todo === 0) fail(`${area}: ${steps.slice(0, -1).join(" and ")} ran, but render found nothing to redraw`);
  const pct = before.length ? await changed(area, before) : NaN;
  const line = `${area}: ${todo}/${all} tiles rendered, ${isNaN(pct) ? "no earlier tiles to compare" : `${pct.toFixed(1)} % of pixels changed in ${before.length} sample tiles`}`;
  console.log(`    ${line}`);
  report.push(line);
  return pct;
}

function exportRegion(label: string) {
  console.log(`${clock()}  export (${label})`);
  const out = run("export", exportList(), `export-${label}.log`);
  const enc = [...out.matchAll(/(\d+) to encode/g)].reduce((q, m) => q + Number(m[1]), 0);
  if (enc === 0) fail(`export (${label}) encoded no tiles: the renders did not change`);
  console.log(`    ${enc} tiles encoded; ${out.match(/world\.json:[^\n]*/)?.[0] ?? ""}`);
}

async function screenshots() {
  const [s, w, n, e] = AREAS[canary].bbox;
  const spots = (opt("at") ?? `${(s + n) / 2},${(w + e) / 2}`).split(";").map((p) => p.split(",").map(Number));
  let url: string;
  try { url = siteUrl(); } catch { console.log("    no dev server running: no screenshots (npm run dev)"); return; }
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: CHROME_ARGS });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  for (const [i, [la, lo]] of spots.entries()) {
    await page.goto(`${url.replace(/\/$/, "")}/${region}?at=${la},${lo},0.8`);
    await page.waitForTimeout(8000);
    const f = join(LOG, `canary-${i + 1}.png`);
    await page.screenshot({ path: f });
    console.log(`    look: ${f}`);
  }
  await browser.close();
}

console.log(`rebuild ${region}: ${order.length} areas, canary ${canary}; logs ${LOG}`);
const pcts = [await build(canary)];
exportRegion("canary");
await screenshots();
console.log(`    the rest builds now; stop it (Ctrl-C, or kill ${process.pid}) if the canary looks wrong`);
for (const a of order.slice(1)) pcts.push(await build(a));
if (pcts.every((p) => p === 0)) console.warn("\n  ! no sample tile changed in any area: the change did not reach the pictures?");
if (order.length > 1) exportRegion("all");
writeFileSync(join(LOG, "report.txt"), report.join("\n") + "\n");
console.log(`\n✓ ${clock()}: ${order.length} areas rebuilt and exported to the dev cache; report ${join(LOG, "report.txt")}`);
