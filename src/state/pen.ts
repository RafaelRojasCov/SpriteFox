/**
 * Presión del lápiz de una tableta. En el navegador viene en los eventos del
 * puntero; en la app de macOS, el webview da el lápiz por un ratón y la presión
 * la manda aparte el lado nativo (`src-tauri/src/tablet.rs`), justo antes del
 * evento. Con ratón o trackpad no hay presión, y el trazo es el de siempre.
 */
import { create } from "zustand";
import { platform } from "../platform";
import { say, useApp } from "./store";

type Sample = { x: number; y: number; p: number; at: number };

/** Lo último que mandó el lado nativo, en las coordenadas del evento. */
let samples: Sample[] = [];
/** La última presión del trazo, y entre qué valores se ha movido. */
let last = 0;
let range: [number, number] = [0, 0];

/** Entre qué presiones fue el último trazo con lápiz (0–1); null: aún ninguno. */
export const usePen = create<{ range: [number, number] | null }>(() => ({ range: null }));

const listening = () => {
  const { size, opacity } = useApp.getState().pressure;
  return size || opacity;
};

export function penSample(x: number, y: number, p: number) {
  const k = useApp.getState().uiScale;
  samples.push({ x: x / k, y: y / k, p, at: performance.now() });
  if (samples.length > 200) samples = samples.slice(-100);
}

/** La muestra del sitio del evento (la más cercana; si hay varias, la última). Las de antes se descartan. */
function take(e: PointerEvent): number | null {
  let best = -1;
  let near = 1;
  samples.forEach((s, i) => {
    const d = Math.max(Math.abs(s.x - e.clientX), Math.abs(s.y - e.clientY));
    if (d <= near) [best, near] = [i, d];
  });
  if (best < 0) return null;
  samples.splice(0, best);
  return samples[0].p;
}

/** Empieza un trazo: con qué presión, o null si no es de un lápiz (o la presión está apagada). */
export function penBegin(e: PointerEvent): number | null {
  if (!listening()) return null;
  // Lo que quede de un trazo anterior no es de este.
  const now = performance.now();
  samples = samples.filter((s) => now - s.at < 500);
  const p = e.pointerType === "pen" ? e.pressure : take(e);
  if (p === null) return null;
  last = p;
  range = [p, p];
  return p;
}

/** Sigue el trazo: la presión de este punto, o la última que se sepa. */
export function penMove(e: PointerEvent): number {
  last = (e.pointerType === "pen" ? e.pressure : take(e)) ?? samples.at(-1)?.p ?? last;
  range = [Math.min(range[0], last), Math.max(range[1], last)];
  return last;
}

export function penEnd() {
  samples = [];
  usePen.setState({ range });
}

/** Lo que necesita el motor para un trazo que empieza con esta presión. */
export function penSettings(pressure: number) {
  const { size, opacity, minSize, minOpacity } = useApp.getState().pressure;
  return { pressure, size: size ? minSize : null, opacity: opacity ? Math.round((minOpacity / 100) * 255) : null };
}

export function togglePressure(what: "size" | "opacity") {
  useApp.setState((s) => ({ pressure: { ...s.pressure, [what]: !s.pressure[what] } }));
  const name = what === "size" ? "el tamaño" : "la opacidad";
  say(useApp.getState().pressure[what] ? `La presión del lápiz cambia ${name}` : `La presión del lápiz ya no cambia ${name}`);
}

/** Escucha al lápiz solo mientras la presión sirva de algo. */
export function installPen() {
  let stop: (() => void) | null = null;
  const sync = () => {
    if (listening() === !!stop) return;
    if (stop) {
      stop();
      stop = null;
    } else stop = platform.onPen(penSample);
  };
  sync();
  const un = useApp.subscribe(sync);
  return () => {
    un();
    stop?.();
  };
}
