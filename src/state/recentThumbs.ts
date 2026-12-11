/**
 * Las miniaturas de los recientes. Se guardan aparte de los ajustes, y si el
 * almacenamiento se llena, lo que sobra son ellas.
 */
import { create } from "zustand";
import { framePixels, readMeta, type Engine } from "../engine/engine";

const KEY = "spritefox.thumbs";
/** Lado mayor, en píxeles: el hueco de Inicio (48 px) en una pantalla Retina. */
const SIDE = 96;

/** Por ruta: la imagen, o «» si ya se intentó y no se pudo. */
type Thumbs = Record<string, string>;

function load(): Thumbs {
  try {
    const saved = Object.entries(JSON.parse(localStorage.getItem(KEY) ?? "{}") as object);
    return Object.fromEntries(saved.filter(([, v]) => v === "" || (typeof v === "string" && v.startsWith("data:image/png;"))));
  } catch {
    return {};
  }
}

export const useRecentThumbs = create<Thumbs>(load);

/** Devuelve si ha quedado guardado. Si no cabe, no queda nada: mejor que una miniatura vieja. */
function put(thumbs: Thumbs): boolean {
  useRecentThumbs.setState(thumbs, true);
  try {
    localStorage.setItem(KEY, JSON.stringify(thumbs));
    return true;
  } catch {
    localStorage.removeItem(KEY);
    return false;
  }
}

/** Guarda algo que importa más que las miniaturas: si no cabe, les quita el sitio. */
export function overThumbs(write: () => void) {
  try {
    write();
  } catch {
    localStorage.removeItem(KEY);
    write();
  }
}

/** El primer frame, entero y sin suavizar. */
function draw(e: Engine): string {
  const { width, height, pixel_ratio: [rx, ry] } = readMeta(e);
  const k = Math.min(1, SIDE / Math.max(width * rx, height * ry));
  const w = Math.max(1, Math.round(width * rx * k));
  const h = Math.max(1, Math.round(height * ry * k));
  const out = new ImageData(w, h);
  const from = framePixels(e, 0);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(((y + 0.5) * height) / h) * width;
    for (let x = 0; x < w; x++) {
      const i = (row + Math.floor(((x + 0.5) * width) / w)) * 4;
      out.data.set(from.subarray(i, i + 4), (y * w + x) * 4);
    }
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.putImageData(out, 0, 0);
  return c.toDataURL("image/png");
}

/** La miniatura de este archivo pasa a ser la de este sprite. Nunca falla: abrir y guardar no dependen de ella. */
export function keepThumb(path: string, e: Engine) {
  try {
    put({ ...useRecentThumbs.getState(), [path]: draw(e) });
  } catch (err) {
    console.warn("miniatura:", err);
  }
}

/** Apunta que se va a leer el archivo, para no volver a intentarlo. Devuelve si ha quedado apuntado. */
export const markTried = (path: string) => put({ ...useRecentThumbs.getState(), [path]: "" });

/** Quita las que no cumplan esto. */
function only(keep: (path: string) => boolean) {
  const all = Object.entries(useRecentThumbs.getState());
  const kept = all.filter(([p]) => keep(p));
  if (kept.length < all.length) put(Object.fromEntries(kept));
}

/** Se ha escrito en ese archivo: su miniatura ya no vale. */
export const staleThumb = (path: string) => only((p) => p !== path);
/** La lista de recientes ha cambiado. */
export const keepThumbsOf = (recent: { path: string }[]) => only((p) => recent.some((r) => r.path === p));
