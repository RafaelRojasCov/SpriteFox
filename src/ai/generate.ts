/** Generar un sprite con IA: prompt → imagen → pixel art (motor) → una capa nueva, un solo paso de deshacer. */
import { Engine } from "../engine/engine";
import { activeDoc, newSprite, patchDoc, refresh, say, useApp } from "../state/store";
import { generateImage } from "./index";
import { upscalePng } from "./image";

export interface GenerateOpts {
  prompt: string;
  width: number;
  height: number;
  /** Ajustar a la paleta del sprite (si tiene). */
  usePalette: boolean;
  maxColors: number;
  removeBackground: boolean;
  /** Partir del frame actual. */
  fromCurrent: boolean;
  signal?: AbortSignal;
}

export const LIMITS = { side: [8, 512], colors: [2, 256] } as const;

const STYLE = "Pixel art sprite, clean flat colors, no anti-aliasing, no text, plain solid background. ";

/** Devuelve el id de la capa creada. Si se cancela o falla, el sprite queda igual. */
export async function generateLayer(o: GenerateOpts): Promise<number> {
  const prompt = o.prompt.trim();
  if (!prompt) throw new Error("Escribe qué quieres generar.");
  const w = Math.round(o.width), h = Math.round(o.height);
  if (w < LIMITS.side[0] || h < LIMITS.side[0] || w > LIMITS.side[1] || h > LIMITS.side[1]) throw new Error(`El tamaño va de ${LIMITS.side[0]} a ${LIMITS.side[1]} píxeles por lado.`);
  const d0 = activeDoc();
  const id0 = d0?.id ?? null;
  let reference: Uint8Array | undefined;
  if (o.fromCurrent && d0) reference = await upscalePng(d0.engine.export_png(d0.frame, 1, false));
  const png = await generateImage({ prompt: STYLE + prompt, reference, width: w, height: h, signal: o.signal });
  if (o.signal?.aborted) throw new DOMException("Cancelado.", "AbortError");
  const palette = o.usePalette && d0 ? d0.meta.palette.map((c) => c.slice(0, 7)) : [];
  const rgba = Engine.pixelize(png, JSON.stringify({
    width: w, height: h, remove_background: o.removeBackground, palette, max_colors: palette.length ? 0 : Math.round(o.maxColors),
  }));
  // Desde aquí no hay awaits: o entra entero o no entra.
  // Entra en el sprite desde el que se pidió; si ya no está o cambiaste de pestaña, no se toca ninguno.
  if ((activeDoc()?.id ?? null) !== id0) throw new Error("Cambiaste de pestaña mientras se generaba: no se cambió nada.");
  const d = d0 ? useApp.getState().docs.find((x) => x.id === id0)! : (newSprite(w, h, "transparent", 1), activeDoc()!);
  const name = JSON.stringify(["IA: " + prompt.slice(0, 24)]);
  const ids = d.engine.add_images(d.layer, d.frame, name, new Uint32Array([w, h]), rgba);
  refresh(d.id);
  patchDoc(d.id, { layer: ids[ids.length - 1], layers: null });
  say(`Generado con IA: capa de ${w}×${h}. ⌘Z la quita.`);
  return ids[ids.length - 1];
}
