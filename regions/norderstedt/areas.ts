/**
 * Norderstedt: the areas the pipeline fetches, renders and paints (bbox: south, west, north, east; WGS84). The first
 * is the test patch.
 */
import { defineAreas } from "../../pipeline/src/region.ts";

export default defineAreas({
  /** Test patch (~1.2 km): Garstedt from the Herold-Center and U Garstedt up to Achternfelde. */
  garstedt: { title: "Garstedt", bbox: [53.6815, 9.9705, 53.6915, 9.9895] },
});
