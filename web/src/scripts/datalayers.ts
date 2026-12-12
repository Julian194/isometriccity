/**
 * Data layers over the map (opt-in with `?layers`): points of open data (street lamps, benches, bus stops, shops,
 * bin collection days …) drawn at their real place, a panel to switch them, a card on click. The layers come from a
 * JSON file { attribution, layers: { id: { title, icon, color, minZoom, points: [lat, lon, label, detail][] } } }
 * served at /regions/<region>/data/layers.json (dev: data/web/…). Experimental, not part of a region.
 */
import { llhToPixel } from "../../../pipeline/src/camera.ts";

interface Layer { title: string; icon: string; color: string; minZoom: number; points: Array<[number, number, string, string]> }
type ToScreen = (x: number, y: number) => [number, number];
type Hit = { x: number; y: number; layer: Layer; p: [number, number, string, string] };

export class DataLayers {
  private on = new Set<string>();
  private px: Record<string, Array<[number, number, string, string]>> = {};
  private hits: Hit[] = [];
  private card: HTMLDivElement;
  constructor(private data: { attribution: string; layers: Record<string, Layer> }, groundH: number, canvas: HTMLCanvasElement) {
    for (const [id, l] of Object.entries(data.layers)) {
      this.px[id] = l.points.map(([lat, lon, a, b]) => { const [x, y] = llhToPixel(lat, lon, groundH); return [x, y, a, b]; });
      if ((new URLSearchParams(location.search).get("layers") || "home,bus").split(",").includes(id)) this.on.add(id);
    }
    // the switches
    const panel = document.createElement("div");
    panel.id = "datalayers";
    panel.style.cssText = "position:absolute;left:12px;top:12px;z-index:20;background:rgba(255,255,255,.94);border-radius:10px;padding:8px 10px;font:13px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.2);color:#1f2937";
    panel.innerHTML = `<div style="font-weight:600;margin-bottom:4px">Ebenen</div>` + Object.entries(data.layers).map(([id, l]) =>
      `<label style="display:flex;gap:6px;align-items:center;cursor:pointer;padding:2px 0"><input type="checkbox" data-id="${id}" ${this.on.has(id) ? "checked" : ""}>${l.icon} ${l.title} <span style="color:#9ca3af">${l.points.length}</span></label>`).join("")
      + `<div style="color:#9ca3af;font-size:11px;margin-top:4px;max-width:200px">${data.attribution}</div>`;
    panel.addEventListener("change", (e) => { const t = e.target as HTMLInputElement; if (t.checked) this.on.add(t.dataset.id!); else this.on.delete(t.dataset.id!); });
    document.getElementById("map")!.appendChild(panel);
    // a button to fold the panel away (folded by default on phones), remembered in this browser
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.title = toggle.ariaLabel = "Ebenen (L)";
    toggle.textContent = "☰ Ebenen";
    toggle.style.cssText = "position:absolute;left:12px;top:12px;z-index:22;border:0;border-radius:10px;padding:8px 12px;font:600 14px system-ui,sans-serif;background:rgba(255,255,255,.94);color:#1f2937;box-shadow:0 2px 10px rgba(0,0,0,.2);cursor:pointer;touch-action:manipulation";
    document.getElementById("map")!.appendChild(toggle);
    const saved = localStorage.getItem("datalayers-open");
    let open = saved ? saved === "1" : window.innerWidth > 700;
    const apply = () => {
      panel.style.display = open ? "block" : "none";
      panel.style.top = "56px";
      toggle.textContent = open ? "✕ Ebenen" : "☰ Ebenen";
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
  /** after the map's own overlay: a pin per point of each switched-on layer, from its zoom on */
  draw(ctx: CanvasRenderingContext2D, toScreen: ToScreen, zoom: number, dpr: number, w: number, h: number) {
    this.hits.length = 0;
    ctx.save();
    ctx.font = `${12 * dpr}px system-ui, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const id of this.on) {
      const l = this.data.layers[id];
      if (zoom < l.minZoom) continue;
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
    this.card.innerHTML = `<div style="font-weight:600">${hit.layer.icon} ${hit.p[2]}</div>${hit.p[3] ? `<div style="color:#4b5563;margin-top:2px">${hit.p[3]}</div>` : ""}<div style="color:#9ca3af;font-size:11px;margin-top:4px">${hit.layer.title}</div>`;
    this.card.style.left = `${x + 12}px`; this.card.style.top = `${y - 10}px`; this.card.style.display = "block";
  }
}
