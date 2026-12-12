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

export class DataLayers {
  private on = new Set<string>();
  private px: Record<string, Array<[number, number, string, string]>> = {};
  /** glow layers: each lamp's head, 7 m over the ground, in art px */
  private heads: Record<string, Array<[number, number]>> = {};
  private hits: Hit[] = [];
  private card: HTMLDivElement;
  constructor(private data: { attribution: string; layers: Record<string, Layer> }, groundH: number, canvas: HTMLCanvasElement) {
    for (const [id, l] of Object.entries(data.layers)) {
      this.px[id] = l.points.map(([lat, lon, a, b]) => { const [x, y] = llhToPixel(lat, lon, groundH); return [x, y, a, b]; });
      if (l.glow) this.heads[id] = l.points.map(([lat, lon]) => llhToPixel(lat, lon, groundH + 7) as [number, number]);
      if ((new URLSearchParams(location.search).get("layers") || "bus,shops,food").split(",").includes(id)) this.on.add(id);
    }
    // the switches
    const panel = document.createElement("div");
    panel.id = "datalayers";
    panel.style.cssText = "position:absolute;left:12px;top:12px;z-index:20;background:rgba(255,255,255,.94);border-radius:10px;padding:8px 10px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.2);color:#1f2937";
    panel.innerHTML = `<div style="font-weight:600;margin-bottom:4px">Layers</div>` + Object.entries(data.layers).map(([id, l]) =>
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
  /**
   * after the map's own overlay: glow layers as night (the map dimmed to dusk, each lamp a warm pool of light on the
   * ground, flattened by the view's 45°, and a bright head on its mast), then a pin per point of the other layers
   */
  draw(ctx: CanvasRenderingContext2D, toScreen: ToScreen, zoom: number, dpr: number, w: number, h: number) {
    this.hits.length = 0;
    const night = [...this.on].filter((id) => this.data.layers[id].glow && zoom >= this.data.layers[id].minZoom);
    if (night.length) {
      ctx.save();
      ctx.fillStyle = "rgba(10, 16, 44, 0.62)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      const m = 4 * zoom * dpr, R = 11 * m, r = Math.max(1.2 * dpr, 0.9 * m); // screen px per metre (0.25 m art px)
      for (const id of night) for (const [i, p] of this.px[id].entries()) {
        const [sx, sy] = toScreen(p[0], p[1]);
        if (sx < -R || sy < -R || sx > w + R || sy > h + R) continue;
        ctx.save();
        ctx.translate(sx, sy); ctx.scale(1, Math.SQRT1_2);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
        g.addColorStop(0, "rgba(255, 196, 120, 0.42)"); g.addColorStop(0.45, "rgba(255, 168, 88, 0.16)"); g.addColorStop(1, "rgba(255, 150, 80, 0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R, 0, 2 * Math.PI); ctx.fill();
        ctx.restore();
        const [hx, hy] = toScreen(...this.heads[id][i]);
        const c = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 3);
        c.addColorStop(0, "rgba(255, 244, 214, 0.95)"); c.addColorStop(0.35, "rgba(255, 210, 140, 0.5)"); c.addColorStop(1, "rgba(255, 190, 110, 0)");
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(hx, hy, r * 3, 0, 2 * Math.PI); ctx.fill();
        this.hits.push({ x: hx / dpr, y: hy / dpr, layer: this.data.layers[id], p: p as [number, number, string, string] });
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
