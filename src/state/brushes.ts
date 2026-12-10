/** Pinceles: guardarlos para otra vez y hacer uno con lo seleccionado. */
import { activeDoc, run, say, useApp, type AppState, type Doc } from "./store";

/** Un pincel con dibujo: sus píxeles (finos, RGBA en base64) y la subdivisión del sprite del que salió. */
export interface BrushImage {
  w: number;
  h: number;
  sub: number;
  data: string;
}

export interface SavedBrush {
  shape: AppState["brushShape"];
  size: number;
  angle: number;
  image: BrushImage | null;
}

/** Lado de un pincel con dibujo, como mucho (en píxeles finos), y cuántos se pueden guardar. */
const MAX_SIDE = 128;
const MAX_SAVED = 48;
const KEY = "spritefox.brushes";

const bytes = new WeakMap<BrushImage, Uint8Array>();
export function brushBytes(b: BrushImage): Uint8Array {
  let v = bytes.get(b);
  if (!v) {
    v = Uint8Array.from(atob(b.data), (c) => c.charCodeAt(0));
    bytes.set(b, v);
  }
  return v;
}

const canvases = new WeakMap<BrushImage, HTMLCanvasElement>();
/** El dibujo del pincel, a tamaño real, para pintarlo en pantalla. */
export function brushCanvas(b: BrushImage): HTMLCanvasElement {
  let c = canvases.get(b);
  if (!c) {
    c = document.createElement("canvas");
    c.width = b.w;
    c.height = b.h;
    c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(brushBytes(b)), b.w, b.h), 0, 0);
    canvases.set(b, c);
  }
  return c;
}

const ok = (b: SavedBrush) =>
  ["square", "circle", "line"].includes(b.shape) && b.size >= 1 && b.size <= 64 && Number.isFinite(b.angle) &&
  (b.image === null || (b.image.w >= 1 && b.image.w <= MAX_SIDE && b.image.h >= 1 && b.image.h <= MAX_SIDE && b.image.sub >= 1 && b.image.sub <= 4 && brushBytes(b.image).length === b.image.w * b.image.h * 4));

/** Los pinceles guardados; lo que no se entienda se salta. */
function load(): SavedBrush[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as SavedBrush[]).filter((b) => {
      try {
        return ok(b);
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

function store(brushes: SavedBrush[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(brushes));
  } catch {
    say("No queda sitio para guardar más pinceles");
    return;
  }
  useApp.setState({ brushes });
}

useApp.setState({ brushes: load() });

/** El pincel de ahora, como se guardaría. */
export const currentBrush = (s: AppState): SavedBrush =>
  s.brushImage ? { shape: "square", size: 1, angle: 0, image: s.brushImage } : { shape: s.brushShape, size: s.brushSize, angle: s.brushShape === "line" ? s.brushAngle : 0, image: null };

export const sameBrush = (a: SavedBrush, b: SavedBrush) =>
  a.image || b.image
    ? !!a.image && !!b.image && a.image.w === b.image.w && a.image.h === b.image.h && a.image.sub === b.image.sub && a.image.data === b.image.data
    : a.shape === b.shape && a.size === b.size && a.angle === b.angle;

const px = (b: BrushImage, v: number) => String(Math.round((v / b.sub) * 100) / 100).replace(".", ",");
export const brushSizeText = (b: BrushImage) => `${px(b, b.w)}×${px(b, b.h)}`;

export function brushName(b: SavedBrush) {
  if (b.image) return `Dibujo de ${brushSizeText(b.image)}`;
  return b.shape === "line" ? `Línea de ${b.size} a ${b.angle}°` : `${b.shape === "circle" ? "Redondo" : "Cuadrado"} de ${b.size}`;
}

export function pickBrush(b: SavedBrush) {
  useApp.setState(b.image ? { brushImage: b.image } : { brushImage: null, brushShape: b.shape, brushSize: b.size, ...(b.shape === "line" ? { brushAngle: b.angle } : {}) });
}

/** Guarda el pincel de ahora o, si ya lo estaba, lo quita. */
export function toggleSaved() {
  const s = useApp.getState();
  const now = currentBrush(s);
  const rest = s.brushes.filter((b) => !sameBrush(b, now));
  if (rest.length < s.brushes.length) return store(rest);
  if (rest.length >= MAX_SAVED) return say(`Ya hay ${MAX_SAVED} pinceles guardados: quita alguno antes`);
  store([...rest, now]);
}

/** Convierte lo seleccionado de la capa activa en el pincel del lápiz. */
export function brushFromSelection() {
  const d = activeDoc();
  if (!d) return;
  if (!d.meta.selection && !d.meta.floating) return say("Selecciona antes el trozo de dibujo que quieras de pincel");
  const got = run((x) => {
    const data = x.engine.copy_selection(x.layer, x.frame).slice();
    return { data, rect: [...x.engine.copied_rect()] };
  });
  if (!got) return;
  const [, , w, h] = got.rect;
  const sub = d.meta.subdivision;
  if (w > MAX_SIDE || h > MAX_SIDE) return say(`Es demasiado grande para un pincel: como mucho, ${Math.floor(MAX_SIDE / sub)}×${Math.floor(MAX_SIDE / sub)} píxeles`);
  if (!got.data.some((v, i) => i % 4 === 3 && v > 0)) return say("En esta capa no hay nada dibujado en lo seleccionado");
  let text = "";
  for (let i = 0; i < got.data.length; i += 4096) text += String.fromCharCode(...got.data.subarray(i, i + 4096));
  // Con la selección puesta, el pincel solo pintaría dentro.
  run((x) => x.engine.deselect());
  const image = { w, h, sub, data: btoa(text) };
  useApp.setState({ brushImage: image, tool: "pencil" });
  say(`Pincel: dibujo de ${brushSizeText(image)}`);
}

/** Antes de cada trazo de lápiz o borrador: el dibujo del pincel, si lo tiene. */
export function loadBrush(d: Doc) {
  const s = useApp.getState();
  const b = s.brushImage;
  if (b) d.engine.brush_set(b.w, b.h, brushBytes(b), b.sub, s.brushPattern);
}
