/** LVermGeo Schleswig-Holstein: LoD2, DGM1, bDOM and DOP20 tiles, ALKIS parcels (sh.ts). */
import { parcelsFile } from "../alkis.ts";
import type { FetchCtx } from "../fetchctx.ts";
import * as sh from "../sh.ts";

/** Municipalities (AGS) whose parcels the areas need; one GML document each. */
const AGS = ["01060063"]; // Norderstedt

export async function fetchSource({ area }: FetchCtx) {
  const [s, w, n, e] = area.bbox, m = 0.005, g = 0.02; // as for LGL: objects just past the edge; terrain as far as ground.ts reads
  await sh.download("lod2", [s - m, w - m, n + m, e + m]);
  await sh.download("dgm1", [s - g, w - g, n + g, e + g]);
  await sh.download("bdom", [s - m, w - m, n + m, e + m]);
  await sh.downloadOrtho([s - m, w - m, n + m, e + m]); // each roof's colour (scene.ts)
  await sh.downloadTrees(); // the city's tree register: species and size per tree (scene.ts)
}

// house gardens (preset gardens): the ALKIS property lines
export async function fetchLate({ name, area, styled, style }: FetchCtx) {
  if (!(styled && (style.gardens || style.crops))) return;
  const [s, w, n, e] = area.bbox, m = 0.005;
  for (const ags of AGS) await sh.fetchParcels(parcelsFile(name), ags, [s - m, w - m, n + m, e + m]);
}
