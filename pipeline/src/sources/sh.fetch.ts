/** LVermGeo Schleswig-Holstein: LoD2, DGM1 and bDOM tiles (sh.ts). */
import type { FetchCtx } from "../fetchctx.ts";
import * as sh from "../sh.ts";

export async function fetchSource({ area }: FetchCtx) {
  const [s, w, n, e] = area.bbox, m = 0.005, g = 0.02; // as for LGL: objects just past the edge; terrain as far as ground.ts reads
  await sh.download("lod2", [s - m, w - m, n + m, e + m]);
  await sh.download("dgm1", [s - g, w - g, n + g, e + g]);
  await sh.download("bdom", [s - m, w - m, n + m, e + m]);
}
