/** Norderstedt: the map (camera, borders, data sources, life on it), its cities and its credits. Its areas: areas.ts. */
import { DEM, OSM, defineRegion } from "../../pipeline/src/region.ts";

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
      "Terrain: Copernicus DEM © DLR, Airbus DS",
    ],
    geoidM: 39.5, // EGM2008 around Hamburg
    groundH: 69, // ~30 m a.s.l. + geoid
    // OSM read with osmium-tool from the Geofabrik extract (osmlocal.ts) instead of Overpass. Norderstedt borders
    // Hamburg: Schleswig-Holstein's extract holds it; Hamburg's own streets south of the border need hamburg-latest
    osmExtract: "https://download.geofabrik.de/europe/germany/schleswig-holstein-latest.osm.pbf",
    look: "styled",
    style: "stuttgart", // central-European preset: plaster, red/brown tile roofs, deciduous crowns
    effects: { clouds: true },
    life: { vehicles: "detailed" },
  },
  cities: {
    norderstedt: { title: "Norderstedt", center: [53.6858, 9.9815], widthM: 1600 },
  },
  site: {
    painted: false,
    madeBy: { slug: "julian-kaiser", name: "Julian Kaiser" },
    sources: [OSM, DEM],
    credits: [], // OSM and Copernicus only (for now: Schleswig-Holstein LoD2 next)
  },
});
