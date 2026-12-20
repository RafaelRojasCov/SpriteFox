/**
 * La herramienta Luz sobre el lienzo: se dibujan los focos (la esfera y la
 * circunferencia punteada de su alcance) y se manejan con el puntero y el
 * teclado. Todo cabe en píxeles del sprite, también fuera del lienzo.
 */
import { addLight, applyLight, discardLight, lightOn, patchLight, removeLight, setLight, useLight } from "../state/light";
import { say, useApp, type Doc } from "../state/store";
import type { Frame } from "./referenceView";

type P = { x: number; y: number; f: { x: number; y: number } };

/** Radio de la esfera y margen para agarrar el borde, en píxeles de pantalla. */
const SPHERE = 9;
const GRAB = 6;

const half = (v: number) => Math.round(v * 2) / 2;

type Drag = { kind: "move" | "radius" | "height"; start: { x: number; y: number }; height: number };

export class LightView {
  /** Para repintar cuando algo cambia fuera del puntero. */
  ready = () => {};
  private drag: Drag | null = null;

  /** Se pinta en el viewport, encima del sprite. `dpr` pasa de píxeles de pantalla a los del canvas. */
  draw(ctx: CanvasRenderingContext2D, d: Doc, f: Frame, dpr: number, accent: string) {
    if (!lightOn(d)) return;
    const { lights, sel } = useLight.getState();
    const k = d.meta.subdivision;
    ctx.save();
    // Primero los que no están elegidos: el elegido queda encima.
    const order = lights.map((_, i) => i).sort((a, b) => Number(a === sel) - Number(b === sel));
    for (const i of order) {
      const l = lights[i];
      const [cx, cy] = [f.x0 + l.x * k * f.Fx, f.y0 + l.y * k * f.Fy];
      const [rx, ry] = [l.radius * k * f.Fx, l.radius * k * f.Fy];
      const on = i === sel;
      ctx.setLineDash([6 * dpr, 4 * dpr]);
      for (const [color, w] of [["#000", 3], [on ? accent : "#fff", 1.25]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w * dpr;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(rx, 1), Math.max(ry, 1), 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      // Un cuadrito en el borde: de ahí se cambia el alcance.
      const q = (on ? 4 : 3) * dpr;
      for (const [color, w] of [["#000", 3], ["#fff", 1]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w * dpr;
        ctx.strokeRect(cx + rx - q, cy - q, 2 * q, 2 * q);
      }
      // La esfera, con su brillo y del color de la luz.
      const r = (on ? SPHERE : SPHERE - 2) * dpr;
      const g = ctx.createRadialGradient(cx - r / 3, cy - r / 3, r / 6, cx, cy, r);
      g.addColorStop(0, "#fff");
      g.addColorStop(0.45, l.color);
      g.addColorStop(1, "#000");
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
      for (const [color, w] of [["#000", 3], [on ? accent : "#fff", 1.25]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = w * dpr;
        ctx.stroke();
      }
      if (lights.length > 1) {
        ctx.font = `${Math.round(10 * dpr)}px sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const [color, w] of [["#000", 3], ["#fff", 0]] as const) {
          ctx.strokeStyle = color;
          ctx.fillStyle = color;
          ctx.lineWidth = w * dpr;
          if (w) ctx.strokeText(String(i + 1), cx, cy + r + 9 * dpr);
          else ctx.fillText(String(i + 1), cx, cy + r + 9 * dpr);
        }
      }
    }
    ctx.restore();
  }

  /** Qué hay bajo el puntero: la esfera o el borde del alcance de qué foco. */
  private hit(d: Doc, q: P): { i: number; kind: "move" | "radius" } | null {
    const { lights, sel } = useLight.getState();
    const k = d.meta.subdivision;
    // El elegido primero, luego los demás de arriba abajo.
    const order = [sel, ...lights.map((_, i) => i).filter((i) => i !== sel).reverse()];
    for (const kind of ["move", "radius"] as const) {
      for (const i of order) {
        const l = lights[i];
        const [dx, dy] = [(q.x - l.x * k) * q.f.x, (q.y - l.y * k) * q.f.y];
        if (kind === "move" && Math.hypot(dx, dy) <= SPHERE + 2) return { i, kind };
        if (kind === "radius") {
          const near = Math.hypot(q.x - l.x * k, q.y - l.y * k) * Math.min(q.f.x, q.f.y);
          if (Math.abs(near - l.radius * k * Math.min(q.f.x, q.f.y)) <= GRAB) return { i, kind };
        }
      }
    }
    return null;
  }

  cursor(d: Doc, q: P): string {
    const h = this.hit(d, q);
    return h?.kind === "radius" ? "nwse-resize" : h ? "grab" : "crosshair";
  }

  /** Pulsar: agarra una esfera o un borde; en otro sitio, lleva el foco elegido ahí. */
  begin(d: Doc, q: P, alt: boolean): boolean {
    if (!lightOn(d)) return false;
    const s = useLight.getState();
    const k = d.meta.subdivision;
    if (alt) {
      this.drag = { kind: "height", start: { x: q.x, y: q.y }, height: s.lights[s.sel]?.height ?? 0 };
      return true;
    }
    const h = this.hit(d, q);
    if (h) setLight({ sel: h.i });
    const kind = h?.kind ?? "move";
    this.drag = { kind, start: { x: q.x, y: q.y }, height: 0 };
    if (kind === "move") patchLight(d, { x: half(q.x / k), y: half(q.y / k) });
    this.move(d, q);
    return true;
  }

  /** Arrastrar, o, con «Seguir el ratón», acompañar al puntero. True si lo ha gestionado. */
  move(d: Doc, q: P): boolean {
    if (!lightOn(d)) return false;
    const s = useLight.getState();
    const k = d.meta.subdivision;
    const l = s.lights[s.sel];
    if (!l) return false;
    const g = this.drag;
    if (!g) {
      if (!s.follow) return false;
      patchLight(d, { x: half(q.x / k), y: half(q.y / k) });
      return true;
    }
    if (g.kind === "move") patchLight(d, { x: half(q.x / k), y: half(q.y / k) });
    else if (g.kind === "radius") patchLight(d, { radius: Math.max(1, Math.round(Math.hypot(q.x - l.x * k, q.y - l.y * k) / k)) });
    else patchLight(d, { height: Math.max(0, Math.round(g.height + (g.start.y - q.y) / k)) });
    return true;
  }

  end(): boolean {
    const was = !!this.drag;
    this.drag = null;
    return was;
  }
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=true], [role=combobox], [role=slider]");

/**
 * Teclado: con el lienzo enfocado, las flechas mueven el foco (⇧ de 8 en 8),
 * ⌥ ↑ ↓ cambian la altura, + y − el alcance, Re Pág y Av Pág eligen el foco,
 * ↩ aplica y Esc descarta. Antes que los atajos de la app.
 */
export function installLightKeys(): () => void {
  const key = (e: KeyboardEvent) => {
    const st = useApp.getState();
    const d = st.docs.find((x) => x.id === st.activeId);
    if (!d || !lightOn(d) || st.dialog || e.metaKey || e.ctrlKey || typing(e.target)) return;
    if (document.querySelector("[role=dialog],[role=alertdialog],[role=menu]")) return;
    if (e.key === "Escape") {
      discardLight();
      say("Luz descartada: el dibujo sigue como estaba");
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    const onCanvas = e.target === document.body || (e.target instanceof HTMLElement && e.target.matches("canvas[data-canvas]"));
    if (!onCanvas) return;
    const s = useLight.getState();
    const l = s.lights[s.sel];
    if (!l) return;
    const step = e.shiftKey ? 8 : 1;
    const k = e.key;
    let said = "";
    if (k === "Enter") {
      applyLight();
    } else if (k.startsWith("Arrow")) {
      if (e.altKey) {
        if (k === "ArrowUp" || k === "ArrowDown") patchLight(d, { height: Math.max(0, l.height + (k === "ArrowUp" ? step : -step)) });
        else return;
        said = `altura ${useLight.getState().lights[s.sel].height}`;
      } else {
        const [dx, dy] = k === "ArrowLeft" ? [-step, 0] : k === "ArrowRight" ? [step, 0] : k === "ArrowUp" ? [0, -step] : [0, step];
        patchLight(d, { x: l.x + dx, y: l.y + dy });
        const n = useLight.getState().lights[s.sel];
        said = `en ${n.x}, ${n.y}`;
      }
    } else if (k === "+" || k === "=" || k === "-" || k === "_") {
      patchLight(d, { radius: Math.max(1, l.radius + (k === "-" || k === "_" ? -step : step)) });
      said = `alcance ${useLight.getState().lights[s.sel].radius}`;
    } else if (k === "PageUp" || k === "PageDown") {
      const n = s.lights.length;
      setLight({ sel: (s.sel + (k === "PageUp" ? -1 : 1) + n) % n });
      said = "elegido";
    } else if (k === "Delete" || k === "Backspace") {
      removeLight();
      said = "quitado";
    } else if (k === "Insert") {
      addLight(d);
      said = "añadido";
    } else return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (said) say(`Foco ${useLight.getState().sel + 1}: ${said}`);
  };
  window.addEventListener("keydown", key, true);
  return () => window.removeEventListener("keydown", key, true);
}
