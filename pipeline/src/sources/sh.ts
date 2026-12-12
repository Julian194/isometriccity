/**
 * Landesamt für Vermessung und Geoinformation Schleswig-Holstein open data (sh.ts): LoD2 buildings, DGM1 terrain, tree
 * crowns from the image-matched surface model (bDOM − DGM1), roof colours from the orthophoto (DOP20), ALKIS parcels for
 * the house gardens; the City of Norderstedt's tree register for each tree's species (sh.ts registerTrees).
 */
import { defineSource } from "../source.ts";

export default defineSource({
  id: "sh",
  attribution: "© GeoBasis-DE/LVermGeo SH, dl-de/by-2-0 (LoD2, DGM1, bDOM, DOP20; verändert) · ALKIS: © GeoBasis-DE/LVermGeo SH/CC BY 4.0 · Stadt Norderstedt (Bäume, Beleuchtung, Papierkörbe, Reetdächer), dl-de/by-2-0",
  lod2: true,
  survey: "sh",
  dgm: true,
  fountains: true,
  gardens: true,
});
