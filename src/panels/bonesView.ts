/**
 * La herramienta Huesos sobre el lienzo: un punto en cada articulación y una
 * línea de cada pieza a su padre; la elegida, con el color de acento. El
 * puntero y el teclado posan (ver `state/rig`).
 */
import { beginDrag, cancelDrag, endDrag, nudge, readRig, removeKey, rigOn, selectNext, updateDrag, useRig, worldOf } from "../state/rig";
import { useApp, type Doc } from "../state/store";
import type { Frame } from "./referenceView";

type P = { x: number; y: number; f: { x: number; y: number } };

export class BonesView {
  draw(ctx: CanvasRenderingContext2D, d: Doc, f: Frame, dpr: number, accent: string) {
    if (!rigOn(d)) return;
    const r = readRig(d)!;
    const { selected, drag } = useRig.getState();
    const w = worldOf(d, d.frame);
    const at = (j: [number, number]) => [f.x0 + (j[0] + 0.5) * f.Fx, f.y0 + (j[1] + 0.5) * f.Fy] as const;
    const joints = r.bones.map((b, i) => (drag?.rest && drag.bone === b.id ? drag.joint : (w[i]?.joint ?? b.joint)));
    ctx.save();
    for (const [i, b] of r.bones.entries()) {
      const p = r.bones.findIndex((x) => x.id === b.parent);
      if (p < 0) continue;
      const [ax, ay] = at(joints[i]);
      const [bx, by] = at(joints[p]);
      for (const [color, lw] of [["#000", 3], [b.id === selected ? accent : "#fff", 1.25]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = lw * dpr;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    }
    // La elegida al final: queda encima.
    const order = r.bones.map((_, i) => i).sort((a, b) => Number(r.bones[a].id === selected) - Number(r.bones[b].id === selected));
    for (const i of order) {
      const on = r.bones[i].id === selected;
      const [x, y] = at(joints[i]);
      ctx.beginPath();
      ctx.arc(x, y, (on ? 5 : 4) * dpr, 0, Math.PI * 2);
      ctx.fillStyle = on ? accent : "#fff";
      ctx.fill();
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 1.5 * dpr;
      ctx.stroke();
    }
    ctx.restore();
  }

  cursor(d: Doc): string {
    if (!rigOn(d)) return "not-allowed";
    return useRig.getState().drag ? "grabbing" : "grab";
  }

  /** Pulsar: siempre lo gestiona Huesos (aunque no haya pieza ahí, no se pinta). */
  begin(d: Doc, q: P, alt: boolean): boolean {
    if (!rigOn(d)) return true;
    beginDrag(d, q.x, q.y, alt);
    return true;
  }

  move(d: Doc, q: P, shift: boolean): boolean {
    if (!useRig.getState().drag) return false;
    updateDrag(d, q.x, q.y, shift);
    return true;
  }

  end(d: Doc): boolean {
    if (!useRig.getState().drag) return false;
    endDrag(d);
    return true;
  }
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=true], [role=combobox], [role=slider]");

/**
 * Teclado con Huesos y el lienzo enfocado: ← → giran 15° (⇧, 1°), ⌥ + flechas
 * mueven un píxel, Tab y ⇧Tab eligen la pieza, ⌫ quita la clave. Esc o ⌘Z en
 * medio de un arrastre lo cancelan sin dejar nada. Antes que los atajos de la app.
 */
export function installBonesKeys(): () => void {
  const key = (e: KeyboardEvent) => {
    const st = useApp.getState();
    const d = st.docs.find((x) => x.id === st.activeId);
    if (!d || st.tool !== "bones") return;
    if (useRig.getState().drag && (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z"))) {
      cancelDrag();
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!rigOn(d) || st.dialog || e.metaKey || e.ctrlKey || typing(e.target)) return;
    if (document.querySelector("[role=dialog],[role=alertdialog],[role=menu]")) return;
    const onCanvas = e.target === document.body || (e.target instanceof HTMLElement && e.target.matches("canvas[data-canvas]"));
    if (!onCanvas) return;
    const k = d.meta.subdivision;
    const step = e.shiftKey ? 1 : 15;
    const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.key in dir && e.altKey) nudge(d, 0, dir[e.key][0] * k, dir[e.key][1] * k);
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") nudge(d, e.key === "ArrowLeft" ? -step : step, 0, 0);
    else if (e.key === "Tab") {
      // Solo con el foco en el lienzo, y pasada la última pieza Tab sigue de largo.
      if (!(e.target instanceof HTMLElement && e.target.matches("canvas[data-canvas]")) || !selectNext(d, e.shiftKey ? -1 : 1)) return;
    }
    else if (e.key === "Backspace" || e.key === "Delete") removeKey(d);
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("keydown", key, true);
  return () => window.removeEventListener("keydown", key, true);
}
