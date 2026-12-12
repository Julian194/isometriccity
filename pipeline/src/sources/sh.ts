/**
 * Landesamt für Vermessung und Geoinformation Schleswig-Holstein open data (sh.ts): LoD2 buildings, DGM1 terrain, tree
 * crowns from the image-matched surface model (bDOM − DGM1).
 */
import { defineSource } from "../source.ts";

export default defineSource({
  id: "sh",
  attribution: "© GeoBasis-DE/LVermGeo SH, dl-de/by-2-0 (LoD2, DGM1, bDOM; verändert)",
  lod2: true,
  survey: "sh",
  dgm: true,
  fountains: true,
});
