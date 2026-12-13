/**
 * Data layers over the map (Region effects.layers): points of open data (bus stops, shops, businesses, street lamps,
 * benches …) drawn at their real place, a panel to switch them (L), a card on click. export.ts exportLayers writes
 * them: { attribution, layers: { id: { title, icon, color, minZoom, points: [lat, lon, label, detail][] } } }.
 * `?layers=bus,shops` picks the layers shown first.
 */
import { llhToPixel } from "../../../pipeline/src/camera.ts";

/** glow: drawn as lights at night (the street lamps) instead of pins */
interface Layer { title: string; icon: string; color: string; minZoom: number; glow?: boolean; points: Array<[number, number, string, string]> }
type ToScreen = (x: number, y: number) => [number, number];
/** OSM names and opening hours go into the panel and the card as text */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
type Hit = { x: number; y: number; layer: Layer; p: [number, number, string, string] };
/**
 * where the map is drawn: one level of tiles side by side, every pixel that is not the background the edge fades into
 * (export.ts BG, as edgeclouds.ts reads it) is map. Returns a test for a point in art px.
 */
export async function mapShape(tiles: Array<{ x: number; y: number; url: string }>, span: number) {
  const res = 256, xs = tiles.map((t) => t.x), ys = tiles.map((t) => t.y), x0 = Math.min(...xs), y0 = Math.min(...ys);
  const W = (Math.max(...xs) - x0 + 1) * res, H = (Math.max(...ys) - y0 + 1) * res;
  const g = Object.assign(document.createElement("canvas"), { width: W, height: H }).getContext("2d", { willReadFrequently: true })!;
  await Promise.all(tiles.map(async (t) => g.drawImage(await createImageBitmap(await (await fetch(t.url)).blob()), (t.x - x0) * res, (t.y - y0) * res, res, res)));
  const px = g.getImageData(0, 0, W, H).data;
  return (x: number, y: number) => {
    const i = Math.floor(x / span * res) - x0 * res, j = Math.floor(y / span * res) - y0 * res, k = (j * W + i) * 4;
    return i >= 0 && j >= 0 && i < W && j < H && px[k + 3] > 128 && Math.max(Math.abs(px[k] - 14), Math.abs(px[k + 1] - 15), Math.abs(px[k + 2] - 18)) > 48;
  };
}
const rad = Math.PI / 180;
/** the sun's altitude in degrees at a time and place (low-precision solar position, ~0.1°: plenty for dusk) */
function sunAltitude(t: Date, lat: number, lon: number) {
  const d = t.getTime() / 864e5 - 10957.5; // days since J2000
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const L = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = (23.439 - 3.6e-7 * d) * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = (18.697374558 + 24.06570982441908 * d) * 15 * rad + lon * rad - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha)) / rad;
}
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(Math.round(min) % 60).padStart(2, "0")}`;

export class DataLayers {
  private on = new Set<string>();
  private px: Record<string, Array<[number, number, string, string]>> = {};
  /** glow layers: each lamp's head, 7 m over the ground, in art px */
  private heads: Record<string, Array<[number, number]>> = {};
  private hits: Hit[] = [];
  private card: HTMLDivElement;
  /** the time bar of the night view; minutes after local midnight shown, null: the clock's */
  private clock: HTMLDivElement;
  private minutes: number | null = null;
  /** true while glow layers draw: the map asks the traffic for its lights then */
  night = false;
  /**
   * inMap: whether a point (art px) lies on a rendered tile; points off the map aren't shown.
   * at: where the sun is reckoned (the region's origin).
   */
  constructor(private data: { attribution: string; layers: Record<string, Layer> }, groundH: number, canvas: HTMLCanvasElement,
    inMap: (x: number, y: number) => boolean, private at: { lat: number; lon: number }) {
    const q = new URLSearchParams(location.search);
    for (const [id, l] of Object.entries(data.layers)) {
      l.points = l.points.filter(([lat, lon]) => inMap(...llhToPixel(lat, lon, groundH)));
      this.px[id] = l.points.map(([lat, lon, a, b]) => { const [x, y] = llhToPixel(lat, lon, groundH); return [x, y, a, b]; });
      if (l.glow) this.heads[id] = l.points.map(([lat, lon]) => llhToPixel(lat, lon, groundH + 7) as [number, number]);
      if ((q.get("layers") || "bus,shops,food").split(",").includes(id)) this.on.add(id);
    }
    // the time of day (`?time=21:30` picks one): the clock's if it is dark now, else an hour after today's sunset
    const now = new Date(), set = this.sunset();
    const t = q.get("time")?.match(/^(\d{1,2}):(\d{2})$/);
    if (t) this.minutes = +t[1] * 60 + +t[2];
    else if (sunAltitude(now, at.lat, at.lon) > -3) this.minutes = (set + 60) % 1440;
    this.clock = document.createElement("div");
    this.clock.style.cssText = "position:absolute;left:50%;bottom:44px;transform:translateX(-50%);z-index:20;display:none;align-items:center;gap:10px;background:rgba(17,24,48,.88);color:#f5e6c8;border-radius:999px;padding:6px 14px;font:13px system-ui,sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.35)";
    this.clock.innerHTML = `<span>🌙</span><input type="range" min="0" max="1439" step="5" aria-label="Time of day" style="width:min(46vw,260px);accent-color:#ffbf6b"><b style="font-variant-numeric:tabular-nums;min-width:3em"></b><button type="button" style="border:0;border-radius:999px;padding:3px 9px;background:#ffbf6b;color:#1f2937;font:600 12px system-ui,sans-serif;cursor:pointer">Now</button><span style="color:#9aa3c0;font-size:11px">sunset ${hhmm(set)}</span>`;
    const range = this.clock.querySelector("input")!;
    range.addEventListener("input", () => { this.minutes = +range.value; });
    this.clock.querySelector("button")!.addEventListener("click", () => { this.minutes = null; });
    for (const ev of ["pointerdown", "click", "wheel"]) this.clock.addEventListener(ev, (e) => e.stopPropagation()); // not a pan or a pick
    document.getElementById("map")!.appendChild(this.clock);
    // the switches
    const panel = document.createElement("div");
    panel.id = "datalayers";
    panel.style.cssText = "position:absolute;left:12px;top:12px;z-index:20;background:rgba(255,255,255,.94);border-radius:10px;padding:8px 10px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.2);color:#1f2937";
    panel.innerHTML = `<div style="font-weight:600;margin-bottom:4px">Layers</div>` + Object.entries(data.layers).filter(([, l]) => l.points.length).map(([id, l]) => // none on the map: no switch
      `<label style="display:flex;gap:6px;align-items:center;cursor:pointer;padding:2px 0"><input type="checkbox" data-id="${id}" ${this.on.has(id) ? "checked" : ""}>${l.icon} ${esc(l.title)} <span style="color:#9ca3af">${l.points.length}</span></label>`).join("")
      + `<div style="color:#9ca3af;font-size:11px;margin-top:4px;max-width:200px">${esc(data.attribution)}</div>`;
    panel.addEventListener("change", (e) => { const t = e.target as HTMLInputElement; if (t.checked) this.on.add(t.dataset.id!); else this.on.delete(t.dataset.id!); });
    document.getElementById("map")!.appendChild(panel);
    // a button to fold the panel away (folded by default on phones), remembered in this browser
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.title = toggle.ariaLabel = "Layers (L)";
    toggle.textContent = "☰ Layers";
    toggle.style.cssText = "position:absolute;left:12px;top:12px;z-index:22;border:0;border-radius:10px;padding:8px 12px;font:600 14px system-ui,sans-serif;background:rgba(255,255,255,.94);color:#1f2937;box-shadow:0 2px 10px rgba(0,0,0,.2);cursor:pointer;touch-action:manipulation";
    document.getElementById("map")!.appendChild(toggle);
    const saved = localStorage.getItem("datalayers-open");
    let open = saved ? saved === "1" : window.innerWidth > 700;
    const apply = () => {
      panel.style.display = open ? "block" : "none";
      panel.style.top = "56px";
      toggle.textContent = open ? "✕ Layers" : "☰ Layers";
      localStorage.setItem("datalayers-open", open ? "1" : "0");
    };
    toggle.addEventListener("click", (e) => { e.stopPropagation(); open = !open; apply(); });
    window.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "l" && !(e.target as HTMLElement)?.closest?.("input, textarea")) { open = !open; apply(); } });
    apply();
    // bigger touch targets on phones
    if (window.matchMedia("(pointer: coarse)").matches) for (const l of panel.querySelectorAll("label")) (l as HTMLElement).style.padding = "7px 0";
    // the card
    this.card = document.createElement("div");
    this.card.style.cssText = "position:absolute;z-index:21;display:none;background:#fff;border-radius:8px;padding:8px 10px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);max-width:260px;color:#1f2937;pointer-events:none";
    document.getElementById("map")!.appendChild(this.card);
    canvas.parentElement!.addEventListener("click", (e) => this.click(e as MouseEvent));
  }
  /** today's sunset at `at`, in minutes after local midnight (the sun's upper edge under the horizon, -0.833°) */
  private sunset() {
    const day = new Date(); day.setHours(12, 0, 0, 0);
    for (let m = 720; m < 1440; m += 2) if (sunAltitude(new Date(day.getTime() + (m - 720) * 6e4), this.at.lat, this.at.lon) < -0.833) return m;
    return 1440; // midsummer far north
  }
  /**
   * after the map's own overlay: glow layers as night, as dark as the sun at the time shown makes it (dusk tinted warm,
   * night deep blue); each lamp switches on below 1° of sun and is a warm pool of light on the ground, flattened by the
   * view's 45°, under a bright head on its mast; `cars` (Traffic.lights) get head and tail lights. Then a pin per point
   * of the other layers.
   */
  draw(ctx: CanvasRenderingContext2D, toScreen: ToScreen, zoom: number, dpr: number, w: number, h: number, cars: number[] | null = null) {
    this.hits.length = 0;
    const night = [...this.on].filter((id) => this.data.layers[id].glow && zoom >= this.data.layers[id].minZoom);
    this.night = night.length > 0;
    this.clock.style.display = this.night ? "flex" : "none";
    if (night.length) {
      const day = new Date(), live = this.minutes === null;
      const min = live ? day.getHours() * 60 + day.getMinutes() + day.getSeconds() / 60 : this.minutes!;
      day.setHours(0, 0, 0, 0);
      const alt = sunAltitude(new Date(day.getTime() + min * 6e4), this.at.lat, this.at.lon);
      const range = this.clock.querySelector("input")!, label = this.clock.querySelector("b")!;
      if (document.activeElement !== range) range.value = String(Math.round(min));
      label.textContent = live ? `${hhmm(min)} now` : hhmm(min);
      // dark: 0 with the sun 6° up, 1 once it is 12° under (nautical dusk); dusk: the warm band around sunset
      const dark = smooth(6, -12, alt), dusk = smooth(8, 0, alt) * smooth(-9, -2, alt), on = smooth(1, -3, alt);
      ctx.save();
      if (dusk > 0.01) { ctx.fillStyle = `rgba(255, 128, 60, ${0.22 * dusk})`; ctx.fillRect(0, 0, w, h); }
      if (dark > 0.01) { ctx.fillStyle = `rgba(10, 16, 44, ${0.66 * dark})`; ctx.fillRect(0, 0, w, h); }
      ctx.globalCompositeOperation = "lighter";
      // up close (zoom ≥ 1.5) the pools reach a third further and burn nearly twice as bright: the street is what one looks at
      const near = smooth(0.4, 1.5, zoom), k = on * (1 + 0.9 * near);
      const m = 4 * zoom * dpr, R = (11 + 4 * near) * m, r = Math.max(1.2 * dpr, 0.9 * m); // screen px per metre (0.25 m art px)
      for (const id of night) for (const [i, p] of this.px[id].entries()) {
        const [sx, sy] = toScreen(p[0], p[1]), [hx, hy] = toScreen(...this.heads[id][i]);
        if (sx < -R || sy < -R || sx > w + R || sy > h + R) continue;
        this.hits.push({ x: hx / dpr, y: hy / dpr, layer: this.data.layers[id], p: p as [number, number, string, string] });
        if (on <= 0) { // off by day: the lamp's head only, a dark dot
          ctx.globalCompositeOperation = "source-over";
          ctx.fillStyle = "rgba(40, 44, 52, 0.8)"; ctx.beginPath(); ctx.arc(hx, hy, r * 0.8, 0, 2 * Math.PI); ctx.fill();
          continue;
        }
        ctx.save();
        ctx.translate(sx, sy); ctx.scale(1, Math.SQRT1_2);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
        g.addColorStop(0, `rgba(255, 200, 128, ${0.5 * k})`); g.addColorStop(0.3, `rgba(255, 176, 96, ${0.3 * k})`); g.addColorStop(0.7, `rgba(255, 160, 84, ${0.12 * k})`); g.addColorStop(1, "rgba(255, 150, 80, 0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R, 0, 2 * Math.PI); ctx.fill();
        ctx.restore();
        const c = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 3);
        c.addColorStop(0, `rgba(255, 244, 214, ${0.95 * on})`); c.addColorStop(0.35, `rgba(255, 210, 140, ${0.5 * on})`); c.addColorStop(1, "rgba(255, 190, 110, 0)");
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(hx, hy, r * 3, 0, 2 * Math.PI); ctx.fill();
      }
      if (cars && on > 0) for (let j = 0; j + 8 < cars.length; j += 9) { // beams fading from the bumper, a red glow behind
        const [fx, fy, lx, ly, rx, ry, bx, by, a] = cars.slice(j, j + 9), mx = (lx + rx) / 2, my = (ly + ry) / 2;
        if (Math.max(fx, mx) < -50 || Math.min(fx, mx) > w + 50 || Math.max(fy, my) < -50 || Math.min(fy, my) > h + 50) continue;
        const g = ctx.createLinearGradient(fx, fy, mx, my);
        g.addColorStop(0, `rgba(255, 246, 214, ${0.22 * on * a})`); g.addColorStop(1, "rgba(255, 240, 200, 0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(lx, ly); ctx.lineTo(rx, ry); ctx.closePath(); ctx.fill();
        const t = ctx.createRadialGradient(bx, by, 0, bx, by, 0.9 * m);
        t.addColorStop(0, `rgba(255, 40, 30, ${0.35 * on * a})`); t.addColorStop(1, "rgba(255, 40, 30, 0)");
        ctx.fillStyle = t; ctx.beginPath(); ctx.arc(bx, by, 0.9 * m, 0, 2 * Math.PI); ctx.fill();
      }
      ctx.restore();
    }
    ctx.save();
    ctx.font = `${12 * dpr}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const id of this.on) {
      const l = this.data.layers[id];
      if (zoom < l.minZoom || l.glow) continue;
      const r = Math.max(6, Math.min(11, 9 * Math.sqrt(zoom))) * dpr;
      for (const p of this.px[id]) {
        const [sx, sy] = toScreen(p[0], p[1]);
        if (sx < -20 || sy < -20 || sx > w + 20 || sy > h + 20) continue;
        const cy = sy - r * 1.6;
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - r * 0.55, cy + r * 0.6); ctx.lineTo(sx + r * 0.55, cy + r * 0.6); ctx.closePath();
        ctx.fillStyle = l.color; ctx.fill();
        ctx.beginPath(); ctx.arc(sx, cy, r, 0, 2 * Math.PI); ctx.fillStyle = l.color; ctx.fill();
        ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = "#fff"; ctx.stroke();
        if (r > 7 * dpr) ctx.fillText(l.icon, sx, cy + 0.5 * dpr);
        this.hits.push({ x: sx / dpr, y: cy / dpr, layer: l, p: p as [number, number, string, string] });
      }
    }
    ctx.restore();
  }
  private click(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    const hit = this.hits.reduce<{ d: number; h: Hit | null }>((b, h) => { const d = Math.hypot(h.x - x, h.y - y); return d < b.d ? { d, h } : b; }, { d: window.matchMedia("(pointer: coarse)").matches ? 28 : 16, h: null }).h;
    if (!hit) { this.card.style.display = "none"; return; }
    this.card.innerHTML = `<div style="font-weight:600">${hit.layer.icon} ${esc(hit.p[2])}</div>${hit.p[3] ? `<div style="color:#4b5563;margin-top:2px">${esc(hit.p[3])}</div>` : ""}<div style="color:#9ca3af;font-size:11px;margin-top:4px">${esc(hit.layer.title)}</div>`;
    this.card.style.left = `${x + 12}px`; this.card.style.top = `${y - 10}px`; this.card.style.display = "block";
  }
}
