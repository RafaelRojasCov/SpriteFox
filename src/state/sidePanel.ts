/** El panel derecho (color, paletas y vista previa anclada): cuánto mide y qué cabe en él. */
import { useSyncExternalStore } from "react";
import { useApp } from "./store";

/** Lo que puede medir, y lo que mide si no se toca (px). Con menos de 240, el nombre de la paleta ya no cabe. */
export const PANEL = { min: 240, normal: 240, max: 560 };
/** Lo que se le deja a lo demás: las herramientas (44) y un lienzo en el que se pueda dibujar (560). */
export const PANEL_ROOM = 604;
/** La ventana no baja de aquí. */
const WINDOW_MIN = 960;

const onResize = (fn: () => void) => {
  window.addEventListener("resize", fn);
  return () => window.removeEventListener("resize", fn);
};
const mostNow = () => Math.max(PANEL.min, Math.min(PANEL.max, Math.max(WINDOW_MIN, window.innerWidth) - PANEL_ROOM));

/** Lo más ancho que puede ser con esta ventana. */
export const useMostPanel = () => useSyncExternalStore(onResize, mostNow);

/** El que se ve: el elegido, o menos si la ventana no da para tanto. */
export const panelWidth = (chosen = useApp.getState().panelWidth, most = mostNow()) => Math.max(PANEL.min, Math.min(most, chosen));

/** Cambia el ancho, sin pasarse. */
export const setPanelWidth = (w: number) => useApp.setState({ panelWidth: Math.round(panelWidth(w)) });

/**
 * Cuántos colores por fila caben en una paleta de `n`. De 8 se pasa a 16, para
 * que las rampas de 8 sigan enteras, y solo si hay más de una fila. En una
 * paleta grande los colores son más pequeños.
 */
export function columnsFor(n: number, width: number) {
  if (n > 64) return width >= 456 ? 24 : width >= 312 ? 16 : 12;
  return n > 8 && width >= 344 ? 16 : 8;
}

/** Cómo se ponen los colores de una paleta de `n` en el panel. */
export function usePaletteShape(n: number) {
  const most = useMostPanel();
  const columns = useApp((s) => columnsFor(n, panelWidth(s.panelWidth, most)));
  return { columns, small: n > 64 };
}
