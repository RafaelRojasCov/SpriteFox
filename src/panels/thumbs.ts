/** Las miniaturas de la timeline: pinta los `canvas[data-thumb]` de las celdas a la vista. */
import { useEffect, useRef, type RefObject } from "react";
import type { Doc } from "../state/store";

/** Hueco entre la miniatura y los bordes de su celda (px, en total). */
const GAP = 6;

/** `side`: lado de las celdas (px); 0 = sin miniaturas. */
export function useThumbs(box: RefObject<HTMLElement | null>, doc: Doc, side: number) {
  const timer = useRef(0);
  const draw = useRef(() => {});
  draw.current = () => {
    if (!box.current || !side) return;
    const view = box.current.getBoundingClientRect();
    // El tamaño con que se ve: con píxeles 2:1, el doble de ancho.
    const { width, height, pixel_ratio: [rx, ry] } = doc.meta;
    const [w, h] = [width * rx, height * ry];
    const room = side - GAP;
    const k = room / Math.max(w, h);
    const max = Math.round(room * devicePixelRatio);
    // Con la misma clave, la miniatura ya está al día.
    const key = `${doc.id}:${doc.engine.revision()}:${max}`;
    for (const c of box.current.querySelectorAll<HTMLCanvasElement>("canvas[data-thumb]")) {
      if (c.dataset.thumb === key) continue;
      const cell = c.closest<HTMLElement>("[data-layer]")!;
      const r = cell.getBoundingClientRect();
      if (r.right < view.left || r.left > view.right || r.bottom < view.top || r.top > view.bottom) continue;
      const t = doc.engine.cel_thumbnail(Number(cell.dataset.layer), Number(cell.dataset.frame), max);
      c.dataset.thumb = key;
      c.width = t.width;
      c.height = t.height;
      if (t.width) c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(t.data), t.width, t.height), 0, 0);
      t.free();
      c.style.width = `${Math.max(1, w * k)}px`;
      c.style.height = `${Math.max(1, h * k)}px`;
      c.style.imageRendering = k * devicePixelRatio >= 1 ? "pixelated" : "auto";
    }
  };
  // Poco después de cada cambio: así una ráfaga de cambios se pinta una vez.
  const soon = useRef(() => {
    timer.current ||= window.setTimeout(() => {
      timer.current = 0;
      draw.current();
    }, 60);
  }).current;
  useEffect(soon, [doc, side]);
  useEffect(() => {
    const el = box.current;
    el?.addEventListener("scroll", soon);
    window.addEventListener("resize", soon);
    return () => {
      el?.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
      clearTimeout(timer.current);
      timer.current = 0;
    };
  }, []);
}
