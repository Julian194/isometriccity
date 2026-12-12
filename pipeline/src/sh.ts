/**
 * Landesamt für Vermessung und Geoinformation Schleswig-Holstein open data (OpenGBD,
 * https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload/, Datenlizenz Deutschland – Namensnennung 2.0,
 * "© GeoBasis-DE/LVermGeo SH"), for regions with sources "sh". Everything is on the ETRS89/UTM32 grid (EPSG:25832),
 * heights NHN (DHHN2016), in 1 km × 1 km tiles named by their south-west corner in km:
 *
 *   lod2   3D buildings with roof shapes, CityGML 1.0 in the AdV profile (the same schema as LGL's and Bavaria's):
 *          LoD2_32_<e>_<n>_1_SH.xml; kept gzipped (≈ 10× smaller)
 *   dgm1   bare-earth terrain, 1 m, XYZ text ("564000.50 5949999.50 22.63", pixel centres): dgm1_32_<e>_<n>_1_sh_<year>.xyz
 *   bdom   image-matched surface model (bDOM), 0.2 m float32 GeoTIFF (5000 × 5000, row 0 = north): bdom20nc_…tif
 *
 * There is no nDOM: tree crowns come from bDOM − DGM1 (ndom1 here), each 1 m cell the highest of its 25 bDOM
 * pixels, so a crown reads as a dome like LGL's nDOM1 (canopy.ts crowns).
 *
 * The OpenGBD download client lists every tile with its file link in one GeoJSON index per product (the "Massendownload"
 * file, EPSG:25832 polygons); those are fetched once and kept. Downloads go to data/raw/sh/<product>/, decoded 1 km
 * rasters to data/raw/sh/<product>/<e>_<n>.f32.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import sharp from "sharp";
import { boxTouchesOutline } from "./outline.ts";
import { RAW } from "./paths.ts";
import { fromUtm, toUtm } from "./utm.ts";

const DIR = join(RAW, "sh");
const UA = { "User-Agent": "isometric-world/0.3 (open-data isometric map)" };
const BASE = "https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload";

type Product = "lod2" | "dgm1" | "bdom";
/** The index of each product: its Massendownload GeoJSON and the property holding a tile's file link. */
const INDEX: Record<Product, { file: string; link: string }> = {
  lod2: { file: "LOD2_SH_Massendownload.geojson", link: "data_link" },
  dgm1: { file: "DGM1_SH__Massendownload.geojson", link: "link_data" },
  bdom: { file: "bDOM_SH_Massendownload.geojson", link: "link_data" },
};
const local = (p: Product, e: number, n: number) => join(DIR, p, `${e}_${n}.${p === "lod2" ? "gml.gz" : p === "dgm1" ? "xyz.gz" : "tif"}`);

/** UTM32 extent of a bbox [s, w, n, e]: [minE, minN, maxE, maxN] (m). */
function utmBox([s, w, n, e]: number[]) {
  const pts = [[s, w], [s, e], [n, w], [n, e]].map(([la, lo]) => toUtm(la, lo));
  return [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
}

/** South-west corners (km) of the 1 km tiles covering a bbox [s, w, n, e] and touching the region's outline. */
export function tiles(bbox: number[]): Array<[number, number]> {
  const [e0, n0, e1, n1] = utmBox(bbox).map((v) => v / 1000);
  const out: Array<[number, number]> = [];
  for (let E = Math.floor(e0); E < e1; E++)
    for (let N = Math.floor(n0); N < n1; N++) {
      const c = [[E, N], [E + 1, N + 1]].map(([e, n]) => fromUtm(e * 1000, n * 1000));
      if (boxTouchesOutline([c[0][0], c[0][1], c[1][0], c[1][1]])) out.push([E, N]);
    }
  return out;
}

async function get(url: string): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(900_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (err) {
      if (attempt === 5) throw new Error(`${url}: ${(err as Error).message}`);
      await new Promise((res) => setTimeout(res, 3000 * attempt));
    }
  }
}

/** The file links of a product's tiles by "<e>_<n>" (km), from its index (downloaded once, ~9 MB). */
async function links(p: Product): Promise<Map<string, string>> {
  const file = join(DIR, `${p}-index.geojson`);
  if (!existsSync(file)) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, await get(`${BASE}/single.php?file=${INDEX[p].file}&id=4`));
  }
  const out = new Map<string, string>();
  for (const f of JSON.parse(readFileSync(file, "utf8")).features as Array<{ properties: Record<string, string>; geometry: { coordinates: number[][][] } }>) {
    // the tile's km corner from its file name (LoD2_32_564_5949_1_SH.xml, dgm1_32_564_5949_1_sh_2022.xyz,
    // bdom20nc_32_564_5949_1_sh_2023.tif): the polygons of the DGM1 and bDOM indexes are not all on the km grid
    const url = f.properties[INDEX[p].link], m = url && /_32_(\d{3})_(\d{4})_1_/i.exec(url);
    if (m) out.set(`${Number(m[1])}_${Number(m[2])}`, url);
  }
  return out;
}

/** Download a product's tiles covering a bbox (skips ones already there), three at a time. */
export async function download(p: Product, bbox: number[]) {
  mkdirSync(join(DIR, p), { recursive: true });
  const index = await links(p);
  const todo = tiles(bbox).filter(([e, n]) => !existsSync(local(p, e, n)) && !existsSync(`${local(p, e, n)}.none`));
  let done = 0;
  const total = todo.length;
  const worker = async () => {
    for (let t = todo.shift(); t; t = todo.shift()) {
      const [e, n] = t, file = local(p, e, n), url = index.get(`${e}_${n}`);
      done++;
      if (!url) { writeFileSync(`${file}.none`, ""); console.log(`  sh ${p} ${e}_${n}: none (outside Schleswig-Holstein?)`); continue; }
      const buf = await get(url);
      writeFileSync(`${file}.${process.pid}.tmp`, p === "bdom" ? buf : gzipSync(buf));
      renameSync(`${file}.${process.pid}.tmp`, file);
      console.log(`  sh ${p} ${e}_${n} (${done}/${total})`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

/** 1000×1000 float32 DGM1 raster of a 1 km cell, row 0 = north, NaN where missing; cached as .f32. */
function dgm(e: number, n: number): Float32Array | null {
  const cache = join(DIR, "dgm1", `${e}_${n}.f32`);
  if (existsSync(cache)) { const b = readFileSync(cache); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); }
  const file = local("dgm1", e, n);
  if (!existsSync(file)) return null;
  const out = new Float32Array(1000 * 1000).fill(NaN), txt = gunzipSync(readFileSync(file)).toString("latin1");
  let i = 0;
  while (i < txt.length) {
    const j = txt.indexOf("\n", i), line = txt.slice(i, j < 0 ? txt.length : j);
    i = j < 0 ? txt.length : j + 1;
    const a = line.indexOf(" "), b = line.indexOf(" ", a + 1);
    if (a < 0 || b < 0) continue;
    const x = Math.floor(Number(line.slice(0, a)) - e * 1000), y = Math.floor((n + 1) * 1000 - Number(line.slice(a + 1, b)));
    if (x >= 0 && x < 1000 && y >= 0 && y < 1000) out[y * 1000 + x] = Number(line.slice(b + 1));
  }
  writeFileSync(cache, Buffer.from(out.buffer));
  return out;
}

/** 1000×1000 float32 nDOM (bDOM − DGM1, each 1 m cell the highest of its 0.2 m bDOM pixels, ≥ 0); cached as .f32. */
async function ndom(e: number, n: number): Promise<Float32Array | null> {
  const cache = join(DIR, "bdom", `${e}_${n}.ndom.f32`);
  if (existsSync(cache)) { const b = readFileSync(cache); return new Float32Array(b.buffer, b.byteOffset, b.length / 4); }
  const file = local("bdom", e, n), ground = dgm(e, n);
  if (!existsSync(file) || !ground) return null;
  const { data, info } = await sharp(file, { limitInputPixels: false }).extractChannel(0).raw({ depth: "float" }).toBuffer({ resolveWithObject: true });
  const src = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)), W = info.width, k = W / 1000;
  if (info.height !== W || !Number.isInteger(k)) throw new Error(`${file}: ${info.width}×${info.height}`);
  const out = new Float32Array(1000 * 1000).fill(NaN);
  for (let y = 0; y < 1000; y++) for (let x = 0; x < 1000; x++) {
    let top = -Infinity;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) {
      const v = src[(y * k + dy) * W + x * k + dx];
      if (v > -1000 && v > top) top = v;
    }
    const g = ground[y * 1000 + x];
    if (top > -Infinity && !Number.isNaN(g)) out[y * 1000 + x] = Math.max(0, top - g);
  }
  writeFileSync(cache, Buffer.from(out.buffer));
  return out;
}

/** UTM32 raster sampler over every 1 km cell touching a bbox: (east, north) -> value (bilinear on 1 m pixel centres);
 *  the same contract as lgl.ts rasterSampler. "ndom1": bDOM − DGM1. */
export async function rasterSampler(p: "dgm1" | "ndom1", bbox: number[]) {
  const cells = new Map<string, Float32Array | null>();
  for (const [e, n] of tiles(bbox)) cells.set(`${e}_${n}`, p === "dgm1" ? dgm(e, n) : await ndom(e, n));
  const px = (x: number, y: number) => {
    const e = Math.floor(x / 1000), n = Math.floor(y / 1000), c = cells.get(`${e}_${n}`);
    if (!c) return NaN;
    return c[(999 - Math.floor(y - n * 1000)) * 1000 + Math.floor(x - e * 1000)];
  };
  const at = (east: number, north: number) => {
    const fx = east - 0.5, fy = north - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    const v00 = px(ix, iy), v10 = px(ix + 1, iy), v01 = px(ix, iy + 1), v11 = px(ix + 1, iy + 1);
    return (v00 * (1 - ax) + v10 * ax) * (1 - ay) + (v01 * (1 - ax) + v11 * ax) * ay;
  };
  return { at, px };
}

/** Every LoD2 CityGML document (1 km tile) touching a bbox, as text; parse with lod2.ts parseLod2 (its default
 *  source, LGL_LOD2, is the same AdV profile on the same grid and datum). */
export function* lod2Files(bbox: number[]): Generator<{ name: string; xml: string }> {
  for (const [e, n] of tiles(bbox)) {
    const file = local("lod2", e, n);
    if (existsSync(file)) yield { name: `LoD2_32_${e}_${n}_1_SH.xml`, xml: gunzipSync(readFileSync(file)).toString("utf8") };
  }
}

export { fromUtm, toUtm };
