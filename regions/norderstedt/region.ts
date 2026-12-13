/** Norderstedt: the map (camera, borders, data sources, life on it), its cities and its credits. Its areas: areas.ts. */
import { OSM, defineRegion } from "../../pipeline/src/region.ts";
import { STYLES, preset } from "../../pipeline/src/styles.ts";

/**
 * North German suburb: Stuttgart's detail, but red and brown clinker brick and white render instead of southern
 * plaster, pitched tile roofs on homes OSM leaves untagged (townRoofs, as Brussels), and storeys of untagged
 * buildings from the medians of Garstedt's tagged ones (OSM extract of December 2026: house ≤120 m² 2, detached 1,
 * apartments 3, large blocks 5).
 */
const NORDERSTEDT = preset({
  ...STYLES.stuttgart,
  walls: {
    // homes with pitched roofs: red and brown clinker, white and cream render, a little yellow brick
    0: [
      [0.62, 0.30, 0.24], [0.62, 0.30, 0.24], [0.55, 0.28, 0.23], [0.48, 0.27, 0.22], [0.70, 0.40, 0.31],
      [0.95, 0.94, 0.91], [0.95, 0.94, 0.91], [0.90, 0.86, 0.78], [0.82, 0.70, 0.52],
    ],
    // flat-roofed homes and 1960s–80s blocks: white render, light brick, pale grey
    1: [[0.94, 0.93, 0.90], [0.88, 0.84, 0.76], [0.66, 0.38, 0.30], [0.82, 0.82, 0.80], [0.90, 0.88, 0.84]],
  },
  townRoofs: { maxHeight: 14, maxArea: 450, slate: 0.15 },
  // what OSM maps in these streets beyond Stuttgart's set: carports, fences and walls, stops, benches and bins; the
  // register's and the surface model's broadleaf trees on trunks, with species shapes; sun shadows (Wieliczka's)
  roofsOnPosts: true,
  barriers: true,
  streetFurniture: true,
  richTrees: true,
  trunks: true,
  castShadow: [0.60, 0.64, 0.80],
  // cleared sites left to grass (Garstedt has several, mapped with surface=grass or trees)
  overgrownSites: true,
  osmLevels: {
    house: [[120, 2], [Infinity, 1]], detached: [[Infinity, 1]], semidetached_house: [[Infinity, 2]],
    terrace: [[Infinity, 2]], bungalow: [[Infinity, 1]], residential: [[120, 2], [350, 3], [Infinity, 4]],
    apartments: [[600, 3], [Infinity, 5]], yes: [[40, 1], [200, 2], [600, 3], [Infinity, 4]],
    other: [[700, 1], [1500, 2], [Infinity, 3]],
  },
});

export default defineRegion({
  id: "norderstedt",
  region: {
    title: "Norderstedt",
    // Herold-Center / U Garstedt, the old centre of Garstedt. Test origin: fixed forever once tiles are published.
    origin: { lat: 53.6858, lon: 9.9815, h: 0 },
    // Garstedt's streets run roughly N–S / E–W (Ohechaussee, Berliner Allee): look diagonally across them
    headingDeg: 30,
    country: "Germany",
    municipalities: ["Norderstedt"],
    credits: [
      "Map data © OpenStreetMap contributors",
      "© GeoBasis-DE/LVermGeo SH, dl-de/by-2-0 (LoD2, DGM1, bDOM, DOP20)",
      "ALKIS: © GeoBasis-DE/LVermGeo SH/CC BY 4.0",
      "Trees, street lights, bins, thatched roofs, public art, roadworks: Stadt Norderstedt, dl-de/by-2-0",
    ],
    geoidM: 39.5, // EGM2008 around Hamburg
    groundH: 69, // ~30 m a.s.l. + geoid
    // OSM read with osmium-tool from the Geofabrik extract (osmlocal.ts) instead of Overpass. Norderstedt borders
    // Hamburg: Schleswig-Holstein's extract holds it; Hamburg's own streets south of the border need hamburg-latest
    osmExtract: "https://download.geofabrik.de/europe/germany/schleswig-holstein-latest.osm.pbf",
    // LoD2 buildings, DGM1 terrain and tree crowns (bDOM − DGM1) from LVermGeo SH (pipeline/src/sh.ts)
    sources: "sh",
    // the city (OSM relation 422634, admin_level 8): only tiles inside it are fetched and rendered, the edge fades along it
    outline: { relations: [422634] },
    look: "styled",
    style: NORDERSTEDT,
    effects: { clouds: true, layers: true },
    life: { vehicles: "detailed" },
  },
  cities: {
    norderstedt: { title: "Norderstedt", center: [53.6858, 9.9815], widthM: 1600 },
  },
  site: {
    painted: false,
    madeBy: { slug: "julian-kaiser", name: "Julian Kaiser" },
    sources: [
      OSM,
      { text: "© GeoBasis-DE/LVermGeo SH, dl-de/by-2-0 (verändert)", href: "https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload/" },
      { text: "Stadt Norderstedt: Bäume, Beleuchtung, Papierkörbe, Reetdächer, Kunst im öffentlichen Raum, Baustellen, dl-de/by-2-0", href: "https://opendata.schleswig-holstein.de/organization/norderstedt" },
    ],
    credits: [
      `© <a href="https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload/">GeoBasis-DE/LVermGeo SH</a>, <a href="https://www.govdata.de/dl-de/by-2-0">dl-de/by-2-0</a> (LoD2, DGM1, bDOM, DOP20; verändert)`,
      `ALKIS: © <a href="https://www.schleswig-holstein.de/DE/landesregierung/ministerien-behoerden/LVERMGEOSH/">GeoBasis-DE/LVermGeo SH</a>/<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> (verändert)`,
      `Bäume, Beleuchtung, Papierkörbe, Reetdächer, Kunst im öffentlichen Raum, Baustellen: <a href="https://opendata.schleswig-holstein.de/dataset/baumkataster">Stadt Norderstedt</a>, <a href="https://www.govdata.de/dl-de/by-2-0">dl-de/by-2-0</a> (verändert)`,
    ],
  },
});
