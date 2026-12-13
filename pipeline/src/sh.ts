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
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { get as httpsGet } from "node:https";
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

// ---- the City of Norderstedt's tree register (Baumkataster) ------------------------------------------------------
/**
 * Trees on city land, each with its species (German name), height and crown diameter (m): the register of April 2021
 * on the state's open-data portal (Datenlizenz Deutschland – Zero 2.0; 30,176 trees, UTM32). The city's live WFS
 * (geoservice.norderstedt.de, updated 2026) doesn't answer from outside its network. Kept as data/raw/sh/trees-norderstedt.csv.
 */
const TREES = join(DIR, "trees-norderstedt.csv");
const TREES_URL = "https://opendata.schleswig-holstein.de/dataset/1b8a9db8-430c-45e6-ae7b-e12a6a8fa8d0/resource/07de8283-da37-44c0-9591-6885464c370b/download/07_baume.csv";

export async function downloadTrees() {
  if (existsSync(TREES)) return;
  mkdirSync(DIR, { recursive: true });
  const buf = await get(TREES_URL);
  if (!buf.toString("utf8", 0, 40).includes("BAUMART")) throw new Error("Norderstedt tree register: not the expected CSV");
  writeFileSync(`${TREES}.tmp`, buf);
  renameSync(`${TREES}.tmp`, TREES);
  console.log(`  sh tree register: ${buf.toString("utf8").split("\n").length - 2} trees`);
}

/** The register's German names -> the genus whose shape the renderer draws (greenery.ts GENUS), first match wins;
 *  genera it has no shape for take the nearest one (alder a hornbeam, rowan a cherry, hawthorn a fruit tree). */
const GERMAN: Array<[RegExp, string]> = [
  [/hainbuche|weißbuche|baumhasel|erle|kuchenbaum/, "carpinus"], [/platane/, "platanus"], [/rosskastanie/, "aesculus"],
  [/esskastanie/, "castanea"], [/buche/, "fagus"], [/eiche/, "quercus"], [/birke/, "betula"],
  [/felsenbirne|weißdorn|rotdorn|apfel/, "malus"], [/birne/, "pyrus"], [/eberesche|mehlbeere|oxelbeere|kirsch|pflaume|schlehe/, "prunus"],
  [/ahorn|amberbaum/, "acer"], [/linde/, "tilia"], [/esche/, "fraxinus"], [/ulme/, "ulmus"], [/pappel/, "populus"],
  [/weide/, "salix"], [/robinie|akazie/, "robinia"], [/gleditschie/, "gleditsia"], [/tulpenbaum/, "liriodendron"],
  [/walnuss/, "fagus"], [/föhre|kiefer/, "pinus"], [/lärche/, "larix"], [/rottanne|fichte|douglasie|hemlock|tanne/, "picea"],
  [/lebensbaum|eibe|wacholder|zypresse/, "thuja"], [/ginkgo/, "ginkgo"],
];
const genusOf = (name: string) => { const s = name.toLowerCase(); return GERMAN.find(([re]) => re.test(s))?.[1]; };

/**
 * The register's trees in a bbox [s, w, n, e], as OSM-like tags (genus, height, diameter_crown: greenery.ts
 * osmTreeCrown): the city's live register (cityPoints "gru:gruen_baum", 2026) where it was downloaded, else the CSV of 2021.
 */
export function registerTrees([s, w, n, e]: number[]): Array<{ lon: number; lat: number; tags: Record<string, string> }> {
  const out: Array<{ lon: number; lat: number; tags: Record<string, string> }> = [];
  const tree = (lat: number, lon: number, name: string, h: number, d: number, more: Record<string, string> = {}) => {
    const tags: Record<string, string> = { natural: "tree", ...more }, g = genusOf(name);
    if (g) tags.genus = g;
    if (name) tags["species:de"] = name; // the register's name (export.ts data layers)
    if (h > 2) tags.height = String(h);
    if (d > 1) tags.diameter_crown = String(d);
    out.push({ lon, lat, tags });
  };
  if (existsSync(cityFile("gru:gruen_baum"))) {
    for (const { lat, lon, p } of cityPoints("gru:gruen_baum", [s, w, n, e])) {
      const more: Record<string, string> = {};
      if (p.typ === "Naturdenkmal") more.denotation = "natural_monument";
      if (p.typ === "Privater Baum") more.operator_type = "private";
      if (Number(p.stammum) > 0) more.circumference = String(Number(p.stammum) / 100);
      tree(lat, lon, String(p.art_de ?? ""), Number(p.hoehem), Number(p.kronenm), more);
    }
    return out;
  }
  if (!existsSync(TREES)) throw new Error("run: npm run fetch (Norderstedt tree register missing)");
  for (const line of readFileSync(TREES, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/).slice(1)) {
    const f = line.split(";");
    if (f.length < 9) continue;
    const [lat, lon] = fromUtm(Number(f[7]), Number(f[8]));
    if (lat >= s && lat <= n && lon >= w && lon <= e) tree(lat, lon, f[1], Number(f[5]), Number(f[4]), /^\d{4}$/.test(f[2]) ? { start_date: f[2] } : {});
  }
  return out;
}

// ---- the City of Norderstedt's geoserver (Stadt Norderstedt, Datenlizenz Deutschland – Namensnennung 2.0) -----------
/**
 * Point layers of the city's WFS (geoservice.norderstedt.de, EPSG:25832), each kept whole in
 * data/raw/sh/city/<ns>_<layer>.json with `from`: where it came from. The server doesn't answer from outside the city's
 * network for weeks (it answers again since December 2026); its GeoJSON downloads saved by the Internet Archive
 * (web.archive.org, July and August 2026) stand in then, the snapshot nearest today. The roadworks change weekly: a copy
 * older than a week is fetched again.
 */
export const CITY_LAYERS = {
  trees: "gru:gruen_baum", lamps: "vkr:beleuchtung", bins: "eso:papierkorb", dogBags: "eso:hundebeutel",
  glass: "pub:glascontainer", clothes: "pub:altkleidercontainer", thatch: "pub:Reetdach", toilets: "pub:WC",
  charging: "pub:eLadestation", art: "pub:kunstir", roadworks: "vms:stvkinfoweb",
} as const;
const CITY = "https://geoservice.norderstedt.de/geoserver";
const cityFile = (type: string) => join(DIR, "city", `${type.replace(":", "_")}.json`);

/**
 * GET with node:https, following redirects. The Internet Archive answers Node's fetch (undici) with HTTP 429 every time,
 * whatever its headers, while node:https and curl get the file (December 2026).
 */
function archiveGet(url: string, timeout: number, hops = 5): Promise<{ status: number; url: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = httpsGet(url, { headers: UA, timeout }, (r) => {
      const to = r.headers.location;
      if (r.statusCode && r.statusCode >= 300 && r.statusCode < 400 && to && hops > 0) {
        r.resume();
        archiveGet(new URL(to, url).href, timeout, hops - 1).then(resolve, reject);
        return;
      }
      const parts: Buffer[] = [];
      r.on("data", (b: Buffer) => parts.push(b));
      r.on("end", () => resolve({ status: r.statusCode ?? 0, url, body: Buffer.concat(parts) }));
      r.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`timed out after ${timeout / 1000} s`)));
    req.on("error", reject);
  });
}

/**
 * Download a layer of the city's WFS (live, else its newest archived copy); skips one already there. Throws when
 * neither can be had: without it the map would quietly lose the city's lamps, bins or trees.
 */
export async function downloadCity(type: string) {
  const file = cityFile(type);
  if (existsSync(file) && (type !== CITY_LAYERS.roadworks || Date.now() - statSync(file).mtimeMs < 7 * 864e5)) return;
  const url = `${CITY}/${type.split(":")[0]}/ows?service=WFS&version=1.0.0&request=GetFeature&typeName=${type}&outputFormat=application/json`;
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const archive = `https://web.archive.org/web/${today}id_/${url}`;
  const errors: string[] = [];
  for (const [src, timeout] of [[url, 20_000], [archive, 120_000], [archive, 120_000], [archive, 120_000]] as const) {
    try {
      const r = await archiveGet(src, timeout);
      if (r.status === 429) { await new Promise((res) => setTimeout(res, 60_000)); throw new Error("HTTP 429, rate limited"); } // the archive's limit: wait a minute
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      const j = JSON.parse(r.body.toString("utf8"));
      if (!Array.isArray(j.features)) throw new Error("no features");
      const from = src === url ? "live" : `web.archive.org ${/\/web\/(\d{8})/.exec(r.url)?.[1] ?? "?"}`;
      mkdirSync(join(DIR, "city"), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify({ from, features: j.features }));
      renameSync(`${file}.tmp`, file);
      console.log(`  sh city ${type}: ${j.features.length} (${from})`);
      return;
    } catch (err) {
      errors.push(`${src === url ? "live server" : "archive"}: ${(err as Error).message}`);
      console.log(`  sh city ${type}: ${errors.at(-1)}`);
    }
  }
  throw new Error(`sh city ${type}: no copy to be had (${errors.join("; ")}). Put the layer's GeoJSON in ${file} as { from, features } by hand, or try again later`);
}

/** A downloaded city layer's points in a bbox [s, w, n, e], with their properties ([] when it isn't there). */
export function cityPoints(type: string, [s, w, n, e]: number[]): Array<{ lat: number; lon: number; p: Record<string, unknown> }> {
  const file = cityFile(type);
  if (!existsSync(file)) return [];
  const out: Array<{ lat: number; lon: number; p: Record<string, unknown> }> = [];
  for (const f of JSON.parse(readFileSync(file, "utf8")).features) {
    const c = f.geometry?.type === "Point" ? f.geometry.coordinates : f.geometry?.type === "MultiPoint" ? f.geometry.coordinates[0] : null;
    if (!c) continue;
    const [lat, lon] = fromUtm(c[0], c[1]);
    if (lat >= s && lat <= n && lon >= w && lon <= e) out.push({ lat, lon, p: f.properties ?? {} });
  }
  return out;
}

// ---- ALKIS parcels: the property lines the gardens follow (preset gardens, ground.ts → gardens.ts) ----------------
/** The ALKIS-vereinfacht WFS of LVermGeo SH (CC BY 4.0, "© GeoBasis-DE/LVermGeo SH/CC BY 4.0"; no owner data):
 *  a municipality's parcels in one GML document by its AGS (stored query GetFlstByGemeinde). */
const ALKIS = "https://dienste.gdi-sh.de/WFS_SH_ALKIS_vereinf_OpenGBD";

/** The municipality's parcels (kept gzipped in data/raw/sh/alkis/<ags>.gml.gz), those touching a bbox [s, w, n, e]
 *  written to data/raw/<area>/alkis-parcels.json in alkis.ts's shape: { parcels: Array<[id, area m², ring lon/lat…]> }. */
export async function fetchParcels(file: string, ags: string, [s, w, n, e]: number[]) {
  if (existsSync(file)) return;
  const gml = join(DIR, "alkis", `${ags}.gml.gz`);
  if (!existsSync(gml)) {
    mkdirSync(join(DIR, "alkis"), { recursive: true });
    const q = new URLSearchParams({ service: "WFS", version: "2.0.0", request: "GetFeature", StoredQuery_ID: "GetFlstByGemeinde", gemeindeschluessel: ags });
    writeFileSync(gml, gzipSync(await get(`${ALKIS}?${q}`)));
  }
  const xml = gunzipSync(readFileSync(gml)).toString("utf8"), parcels: Array<[string, number, number[]]> = [];
  for (const m of xml.matchAll(/<Flurstueck gml:id="([^"]+)">([\s\S]*?)<\/Flurstueck>/g)) {
    const area = Number(/<flaeche>([\d.]+)</.exec(m[2])?.[1] ?? 0);
    // the largest outer ring (a parcel in several parts, rare)
    const rings = [...m[2].matchAll(/<gml:exterior>[\s\S]*?<gml:posList>([^<]+)<\/gml:posList>/g)].map((r) => r[1].trim().split(/\s+/).map(Number));
    const ring = rings.sort((a, b) => b.length - a.length)[0];
    if (!ring || ring.length < 8) continue;
    const ll: number[] = [];
    let inBox = false;
    for (let i = 0; i < ring.length; i += 2) {
      const [la, lo] = fromUtm(ring[i], ring[i + 1]);
      if (la >= s && la <= n && lo >= w && lo <= e) inBox = true;
      ll.push(Math.round(lo * 1e7) / 1e7, Math.round(la * 1e7) / 1e7);
    }
    if (inBox) parcels.push([m[1], area, ll]);
  }
  writeFileSync(file, JSON.stringify({ parcels }));
  console.log(`  sh alkis: ${parcels.length} parcels`);
}

// ---- orthophoto (DOP20): each roof's real colour --------------------------------------------------------------
/** DOP20 WMS of LVermGeo SH (dl-de/by-2-0): RGB, 0.2 m; fetched as 1 km chunks at 0.25 m (4000 px, under its 5000). */
const DOP = "https://dienste.gdi-sh.de/WMS_SH_DOP20col_OpenGBD";
const DOP_M = 0.25, DOP_PX = 1000 / DOP_M;
const dopFile = (e: number, n: number) => join(DIR, "dop", `${e}_${n}.jpg`);

/** Download the orthophoto's 1 km chunks covering a bbox (skips ones already there). */
export async function downloadOrtho(bbox: number[]) {
  mkdirSync(join(DIR, "dop"), { recursive: true });
  for (const [e, n] of tiles(bbox)) {
    if (existsSync(dopFile(e, n))) continue;
    const q = new URLSearchParams({
      SERVICE: "WMS", VERSION: "1.1.1", REQUEST: "GetMap", LAYERS: "sh_dop20_rgb", STYLES: "", SRS: "EPSG:25832",
      BBOX: `${e * 1000},${n * 1000},${(e + 1) * 1000},${(n + 1) * 1000}`, WIDTH: String(DOP_PX), HEIGHT: String(DOP_PX), FORMAT: "image/jpeg",
    });
    const buf = await get(`${DOP}?${q}`);
    if (buf[0] !== 0xff) { console.log(`  sh dop ${e}_${n}: not an image (${buf.subarray(0, 80).toString()})`); continue; }
    writeFileSync(dopFile(e, n), buf);
    console.log(`  sh dop ${e}_${n}`);
  }
}

/** Orthophoto pixels by UTM32 point, 1 km chunks decoded on demand (a few kept at a time). */
class Ortho {
  chunks = new Map<string, Buffer | null>();
  async ensure(pts: Array<[number, number]>) {
    for (const key of new Set(pts.map(([x, y]) => `${Math.floor(x / 1000)}_${Math.floor(y / 1000)}`))) {
      if (this.chunks.has(key)) continue;
      const [e, n] = key.split("_").map(Number), f = dopFile(e, n);
      this.chunks.set(key, existsSync(f) ? await sharp(f).removeAlpha().raw().toBuffer() : null);
      if (this.chunks.size > 6) this.chunks.delete(this.chunks.keys().next().value!);
    }
  }
  at(x: number, y: number): [number, number, number] | null {
    const e = Math.floor(x / 1000), n = Math.floor(y / 1000), d = this.chunks.get(`${e}_${n}`);
    if (!d) return null;
    const i = (Math.floor(((n + 1) * 1000 - y) / DOP_M) * DOP_PX + Math.floor((x - e * 1000) / DOP_M)) * 3;
    return i >= 0 && i + 2 < d.length ? [d[i] / 255, d[i + 1] / 255, d[i + 2] / 255] : null;
  }
}

/** Roof colours of the house style, one per roofing a photo can tell apart (as gugik.ts; north German roofs are
 *  mostly red and dark-brown tile, anthracite concrete tile and grey membranes). */
const ROOFS: Record<string, number[]> = {
  red: [0.72, 0.33, 0.24], orange: [0.82, 0.50, 0.30], brown: [0.56, 0.34, 0.25], darkBrown: [0.40, 0.27, 0.22],
  graphite: [0.30, 0.31, 0.34], grey: [0.55, 0.56, 0.58], lightGrey: [0.77, 0.77, 0.76], copper: [0.45, 0.70, 0.60],
};
function roofing([h, s, l]: [number, number, number]): string {
  if (s < 0.12 || l < 0.18) return l < 0.32 ? "graphite" : l < 0.58 ? "grey" : "lightGrey";
  if (h >= 80 && h <= 200) return "copper";
  if (h > 200 && h < 330) return l < 0.35 ? "graphite" : "grey";
  if (l < 0.30) return "darkBrown";
  if (s < 0.28) return "brown";
  return h > 20 && h < 50 && l > 0.45 ? "orange" : "red";
}
function rgbToHsl([r, g, b]: number[]): [number, number, number] {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function inRing([x, y]: [number, number], r: Array<[number, number]>) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * Each LoD2 roof's colour from the orthophoto (as gugik.ts roofColour): the median of the photo's pixels in the
 * middle of its largest footprint (shrunk to 60 %: the photo leans tall roofs off their footprint), without foliage
 * and deep shadow, tells the roofing; that roofing's palette colour with a quarter of the photo's own. Sets roofRgb.
 */
export async function colourRoofs(buildings: Array<{ xy: Array<Array<[number, number]>>; roofRgb?: number[] }>) {
  const ortho = new Ortho(), key = (b: { xy: Array<Array<[number, number]>> }) => b.xy[0]?.[0] ? `${Math.floor(b.xy[0][0][0] / 1000)}_${Math.floor(b.xy[0][0][1] / 1000)}` : "";
  let coloured = 0;
  for (const b of [...buildings].sort((a, c) => key(a).localeCompare(key(c)))) {
    if (!b.xy.length) continue;
    await ortho.ensure(b.xy.flat());
    const ring = b.xy.reduce((a, c) => (c.length > a.length ? c : a));
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const r = ring.map(([x, y]) => [cx + (x - cx) * 0.6, cy + (y - cy) * 0.6] as [number, number]);
    const xs = r.map((p) => p[0]), ys = r.map((p) => p[1]), px: number[][] = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += DOP_M) for (let y = Math.min(...ys); y <= Math.max(...ys); y += DOP_M) {
      if (!inRing([x, y], r)) continue;
      const v = ortho.at(x, y);
      if (!v) continue;
      const [R, G, B] = v, lum = 0.299 * R + 0.587 * G + 0.114 * B;
      if (lum < 0.12 || (G > R + 0.03 && G > B + 0.03)) continue; // shadow, foliage over the roof
      px.push(v);
    }
    if (px.length < 12) continue;
    const med = [0, 1, 2].map((k) => px.map((p) => p[k]).sort((a, c) => a - c)[px.length >> 1]);
    const base = ROOFS[roofing(rgbToHsl(med))];
    b.roofRgb = base.map((v, k) => Math.round((v * 0.75 + med[k] * 0.25) * 100) / 100);
    coloured++;
  }
  console.log(`  sh orthophoto roof colours: ${coloured}/${buildings.length}`);
}
