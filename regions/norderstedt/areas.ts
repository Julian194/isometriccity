/**
 * Norderstedt: the areas the pipeline fetches, renders and paints (bbox: south, west, north, east; WGS84). The first
 * is the test patch.
 */
import { defineAreas } from "../../pipeline/src/region.ts";

export default defineAreas({
  /** Test patch (~1.2 km): Garstedt from the Herold-Center and U Garstedt up to Achternfelde. */
  garstedt: { title: "Garstedt", bbox: [53.6815, 9.9705, 53.6915, 9.9895] },
  // The city in six boxes of ~20 km², overlapping ~500 m; the region's `outline` trims them to the city's border.
  /** Garstedt, Herold-Center, U Garstedt, the border with Hamburg-Langenhorn and Schnelsen. */
  "norderstedt-southwest": { title: "Garstedt", bbox: [53.645, 9.930, 53.686, 10.006] },
  /** Glashütte south, Tangstedter Landstraße, the border with Hamburg-Duvenstedt side. */
  "norderstedt-southeast": { title: "Glashütte Süd", bbox: [53.645, 10.000, 53.686, 10.078] },
  /** Norderstedt-Mitte, Rathaus, Moorbek, Stadtpark (the 2011 Landesgartenschau). */
  "norderstedt-west": { title: "Norderstedt-Mitte · Stadtpark", bbox: [53.682, 9.930, 53.723, 10.006] },
  /** Glashütte, Harksheide-Süd, the Glasmoor. */
  "norderstedt-east": { title: "Glashütte · Harksheide", bbox: [53.682, 10.000, 53.723, 10.078] },
  /** Friedrichsgabe, the AKN to Quickborn, the industrial estates of Nordport. */
  "norderstedt-northwest": { title: "Friedrichsgabe", bbox: [53.719, 9.930, 53.762, 10.006] },
  /** Harksheide-Nord, U Norderstedt-Mitte to Ulzburger Straße, the fields to Tangstedt. */
  "norderstedt-northeast": { title: "Harksheide-Nord", bbox: [53.719, 10.000, 53.762, 10.078] },
});
