/** La vista previa (S31): su zoom y sus ajustes. */
import { useApp, type AppState } from "./store";

/** Cuánto mide en pantalla un píxel del sprite. */
export const PREVIEW_ZOOMS = [0.125, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16];

/** Cambia algo de la vista previa; si ya estaba así, no avisa a nadie. */
export function setPreview(patch: Partial<AppState["preview"]>) {
  const p = useApp.getState().preview;
  if (Object.entries(patch).some(([k, v]) => p[k as keyof typeof p] !== v)) useApp.setState({ preview: { ...p, ...patch } });
}

/** El zoom con el que cabe entera, con algo de aire. */
export function previewFit(w: number, h: number, boxW: number, boxH: number) {
  const k = Math.min(boxW / w, boxH / h) * 0.9;
  return k >= 1 ? Math.floor(k) : Math.max(k, 0.01);
}

/** El zoom que se ve ahora (con «Ajustar», el que ha salido). */
let shown = 1;

/** Acerca (1) o aleja (-1) un paso, desde lo que se ve. Sin nada, el zoom actual. */
export function previewZoom(dir?: 1 | -1) {
  const now = useApp.getState().preview.scale || shown;
  if (dir) {
    const next = dir > 0 ? PREVIEW_ZOOMS.find((z) => z > now) : [...PREVIEW_ZOOMS].reverse().find((z) => z < now);
    if (next) setPreview({ scale: next });
  }
  return now;
}
previewZoom.shown = (k: number) => { shown = k; };
