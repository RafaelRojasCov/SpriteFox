/**
 * Completar las vistas con IA. La IA propone, el motor y este módulo comprueban:
 * tamaño exacto, solo colores de la paleta y una silueta que cuadre con el frente.
 * Nada se toca hasta que se acepta la propuesta (un solo paso de deshacer).
 */
import { create } from "zustand";
import { Engine } from "../engine/engine";
import { aiReady, askJson, generateImage, openAiSettings } from "../ai";
import { upscalePng } from "../ai/image";
import { activeDoc } from "../state/store";
import { FACES, session, setViews, useP3, type FaceKey, type Session } from "./model";

export interface Proposal {
  docId: string;
  /** Solo las caras pedidas: sus píxeles RGBA. */
  views: Partial<Record<FaceKey, Uint8Array>>;
}

export const useViewsAi = create<{ open: boolean }>(() => ({ open: false }));

let closedAt = -1e9;
useViewsAi.subscribe((x, prev) => { if (prev.open && !x.open) closedAt = performance.now(); });
export const markOverlayClosed = () => { closedAt = performance.now(); };
/** El diálogo de la IA se cerró hace un instante (con Esc): ese Esc no debe cerrar también el espacio. */
export const viewsAiJustClosed = () => performance.now() - closedAt < 100;

// Si el espacio se cierra, el diálogo de la IA no puede quedarse abierto.
useP3.subscribe((p) => { if (!p.open && useViewsAi.getState().open) useViewsAi.setState({ open: false }); });

/** Abre el diálogo, o lleva a Ajustes si no hay proveedor. */
export function openViewsAi() {
  if (!aiReady("vision") && !aiReady("image")) return openAiSettings();
  useViewsAi.setState({ open: true });
}

const hex = (c: ArrayLike<number>) => `#${[c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const unhex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/** La paleta del sprite o, si no tiene, los colores del frente. */
export function paletteFor(s: Session): string[] {
  const d = activeDoc();
  const own = (d?.meta.palette ?? []).map((c) => c.slice(0, 7).toLowerCase());
  if (own.length) return [...new Set(own)];
  const front = s.voxel.view(0)!;
  const set = new Set<string>();
  for (let i = 0; i < front.length && set.size < 64; i += 4) if (front[i + 3] > 0) set.add(hex(front.subarray(i, i + 3)));
  return [...set];
}

async function pngOf(rgba: Uint8Array, w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (!blob) throw new Error("No se pudo preparar el frente para enviarlo.");
  return upscalePng(new Uint8Array(await blob.arrayBuffer()));
}

const occupied = (rgba: Uint8Array, w: number, h: number) => {
  const rows = new Array<boolean>(h).fill(false);
  const cols = new Array<boolean>(w).fill(false);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rgba[(y * w + x) * 4 + 3] > 0) { rows[y] = true; cols[x] = true; }
  return { rows, cols };
};

const same = (a: boolean[], b: boolean[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Que lo propuesto no contradiga la geometría del frente. Lanza con un mensaje claro. */
export function checkSilhouette(s: Session, key: FaceKey, id: number, rgba: Uint8Array) {
  const name = FACES[id].name.toLowerCase();
  const [w, h] = [s.voxel.view_w(id), s.voxel.view_h(id)];
  const have = occupied(rgba, w, h);
  if (!have.rows.includes(true)) throw new Error(`La vista «${name}» llegó vacía. No se cambió nada.`);
  const front = occupied(s.voxel.view(0)!, s.voxel.width(), s.voxel.height());
  const bad = (what: string) => new Error(`La vista «${name}» no cuadra con el frente (${what}). No se cambió nada.`);
  if (key === "back") {
    if (!same(have.rows, front.rows)) throw bad("alto distinto");
    if (!same(have.cols, front.cols.slice().reverse())) throw bad("ancho distinto");
  } else if (key === "left" || key === "right") {
    if (!same(have.rows, front.rows)) throw bad("alto distinto");
  } else if (!same(have.cols, front.cols)) throw bad("ancho distinto");
}

/** Cuadrícula de índices → RGBA, comprobando tamaño y colores. */
function toRgba(grid: number[][], w: number, h: number, pal: string[], name: string): Uint8Array {
  if (grid.length !== h || grid.some((r) => r.length !== w)) {
    throw new Error(`La vista «${name}» llegó de ${grid[0]?.length ?? 0}×${grid.length} y debía medir ${w}×${h}. No se cambió nada.`);
  }
  const out = new Uint8Array(w * h * 4);
  grid.forEach((row, y) => row.forEach((v, x) => {
    if (v < -1 || v >= pal.length) throw new Error(`La vista «${name}» usa un color que no está en la paleta. No se cambió nada.`);
    if (v >= 0) out.set([...unhex(pal[v]), 255], (y * w + x) * 4);
  }));
  return out;
}

/** Qué celdas de la vista puede ocupar el objeto según el frente. */
function maskOf(s: Session, id: number, w: number, h: number): boolean[] {
  const [fw, fh] = [s.voxel.width(), s.voxel.height()];
  const fr = s.voxel.view(0)!;
  const { rows, cols } = occupied(fr, fw, fh);
  const m = new Array<boolean>(w * h).fill(false);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      m[y * w + x] = id === 1 ? fr[(y * fw + (fw - 1 - x)) * 4 + 3] > 0 : id === 2 || id === 3 ? rows[y] : cols[x];
    }
  }
  return m;
}

const MAX_OUTSIDE = 0.2;

/**
 * Una imagen generada → vista: recorta al contenido, la ajusta al hueco permitido (nearest),
 * pasa los colores a la paleta y corta lo que sale de la silueta. Con demasiado fuera, o casi
 * vacía, se rechaza.
 */
export function fitToMask(rgba: Uint8Array, bw: number, bh: number, mask: boolean[], w: number, h: number, pal: string[], name: string): Uint8Array {
  let x0 = bw, y0 = bh, x1 = -1, y1 = -1;
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (rgba[(y * bw + x) * 4 + 3] >= 128) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const useless = new Error(`La imagen de la vista «${name}» no sirve: no se distingue el objeto del fondo. No se cambió nada ni se pidieron más vistas.`);
  if (x1 < 0) throw useless;
  let mx0 = w, my0 = h, mx1 = -1, my1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x]) { mx0 = Math.min(mx0, x); mx1 = Math.max(mx1, x); my0 = Math.min(my0, y); my1 = Math.max(my1, y); }
  if (mx1 < 0) throw useless;
  const [cw, ch, mw, mh] = [x1 - x0 + 1, y1 - y0 + 1, mx1 - mx0 + 1, my1 - my0 + 1];
  const rgb = pal.map(unhex);
  const out = new Uint8Array(w * h * 4);
  let opaque = 0, outside = 0;
  for (let y = 0; y < mh; y++) {
    for (let x = 0; x < mw; x++) {
      const sx = x0 + Math.min(cw - 1, Math.floor(((x + 0.5) * cw) / mw));
      const sy = y0 + Math.min(ch - 1, Math.floor(((y + 0.5) * ch) / mh));
      const i = (sy * bw + sx) * 4;
      if (rgba[i + 3] < 128) continue;
      opaque++;
      const [gx, gy] = [mx0 + x, my0 + y];
      if (!mask[gy * w + gx]) { outside++; continue; }
      let best = 0, bd = Infinity;
      rgb.forEach((c, k) => { const d = (c[0] - rgba[i]) ** 2 + (c[1] - rgba[i + 1]) ** 2 + (c[2] - rgba[i + 2]) ** 2; if (d < bd) { bd = d; best = k; } });
      out.set([...rgb[best], 255], (gy * w + gx) * 4);
    }
  }
  if (!opaque || outside / opaque > MAX_OUTSIDE) {
    throw new Error(`La imagen de la vista «${name}» no cuadra con la silueta del frente (${Math.round((100 * outside) / Math.max(1, opaque))} % fuera). No se cambió nada ni se pidieron más vistas.`);
  }
  // Líneas que el frente exige y quedaron vacías: se repiten desde la más cercana con contenido.
  const need = (x: number, y: number) => mask[y * w + x];
  const has = (x: number, y: number) => out[(y * w + x) * 4 + 3] > 0;
  const fill = (lines: number, across: number, at: (l: number, a: number) => [number, number]) => {
    const full = Array.from({ length: lines }, (_, l) => Array.from({ length: across }, (_, a) => at(l, a)).some(([x, y]) => has(x, y)));
    const wanted = Array.from({ length: lines }, (_, l) => Array.from({ length: across }, (_, a) => at(l, a)).some(([x, y]) => need(x, y)));
    const given = full.filter((v, l) => v && wanted[l]).length;
    if (given < 0.6 * wanted.filter(Boolean).length) return;
    for (let l = 0; l < lines; l++) {
      if (!wanted[l] || full[l]) continue;
      let src = -1;
      for (let d = 1; d < lines && src < 0; d++) for (const c of [l - d, l + d]) if (c >= 0 && c < lines && full[c]) { src = c; break; }
      if (src < 0) continue;
      for (let a = 0; a < across; a++) {
        const [x, y] = at(l, a), [sx, sy] = at(src, a);
        if (need(x, y) && has(sx, sy)) out.copyWithin((y * w + x) * 4, (sy * w + sx) * 4, (sy * w + sx) * 4 + 4);
      }
    }
  };
  fill(h, w, (l, a) => [a, l]);
  fill(w, h, (l, a) => [l, a]);
  return out;
}

const SYSTEM = "Eres un ayudante de pixel art. Contestas solo con JSON, sin texto alrededor.";

/** Pide las vistas `faces` (índices de FACES, sin el frente) a partir del frente. Cancelable con `signal`. */
export async function requestViews(faces: number[], signal: AbortSignal): Promise<Proposal> {
  const s = session();
  const doc = activeDoc();
  if (!s || !doc) throw new Error("No hay un modelo abierto.");
  const docId = doc.id;
  const pal = paletteFor(s);
  const [w, h, d] = [s.voxel.width(), s.voxel.height(), s.voxel.depth()];
  const front = await pngOf(s.voxel.view(0)!, w, h);
  const views: Proposal["views"] = {};
  if (aiReady("vision")) {
    const dims = faces.map((f) => `${FACES[f].key}: ${s.voxel.view_h(f)} filas de ${s.voxel.view_w(f)} columnas`).join("; ");
    const prompt =
      `La imagen es la vista frontal de un objeto en pixel art de ${w}×${h} celdas y ${d} de fondo. ` +
      `Dibuja estas vistas del mismo objeto: ${dims}. ` +
      `Cada vista es una lista de filas; cada celda es un índice de esta paleta: ${pal.map((c, i) => `${i}=${c}`).join(", ")}, o -1 si está vacía. ` +
      `Reglas: "back" es el frente visto desde atrás (espejado) con la misma silueta; en "left" y "right" el frente queda a la derecha y a la izquierda; ` +
      `en "top" el frente queda abajo y en "bottom" arriba. Las filas vacías o llenas deben coincidir con el alto del frente y las columnas de top, bottom y back con su ancho. ` +
      `Responde {"views":{"<vista>":[[...]]}} solo con las vistas pedidas.`;
    const props = Object.fromEntries(faces.map((f) => [FACES[f].key, { type: "array", items: { type: "array", items: { type: "integer", minimum: -1, maximum: pal.length - 1 } } }]));
    const out = await askJson<{ views: Record<string, number[][]> }>({
      prompt, system: SYSTEM, images: [front], signal,
      schema: { type: "object", required: ["views"], properties: { views: { type: "object", required: faces.map((f) => FACES[f].key), properties: props, additionalProperties: false } } },
    });
    for (const f of faces) views[FACES[f].key] = toRgba(out.views[FACES[f].key], s.voxel.view_w(f), s.voxel.view_h(f), pal, FACES[f].name.toLowerCase());
  } else {
    // Una vista a la vez: si la primera no sirve, no se pagan las demás.
    for (const f of faces) {
      const [vw, vh] = [s.voxel.view_w(f), s.voxel.view_h(f)];
      const png = await generateImage({
        prompt: `Pixel art, ${FACES[f].key} view of this same object, flat colors, no anti-aliasing, plain background.`,
        reference: front, width: vw, height: vh, signal,
      });
      if (signal.aborted) throw new DOMException("Cancelado.", "AbortError");
      const k = 4;
      const big = new Uint8Array(Engine.pixelize(png, JSON.stringify({ width: vw * k, height: vh * k, remove_background: true, palette: [], max_colors: 64 })));
      const name = FACES[f].name.toLowerCase();
      const fitted = fitToMask(big, vw * k, vh * k, maskOf(s, f, vw, vh), vw, vh, pal, name);
      checkSilhouette(s, FACES[f].key, f, fitted);
      views[FACES[f].key] = fitted;
    }
  }
  if (signal.aborted) throw new DOMException("Cancelado.", "AbortError");
  for (const f of faces) checkSilhouette(s, FACES[f].key, f, views[FACES[f].key]!);
  return { docId, views };
}

/** ¿Sigue valiendo una propuesta? El sprite activo y el espacio abierto tienen que ser los mismos. */
export function stillValid(p: Proposal, s: Session) {
  return activeDoc()?.id === p.docId && s.docId === p.docId && useP3.getState().open && session() === s;
}

/** Aplica las caras elegidas en un solo paso de deshacer del espacio. */
export function acceptProposal(p: Proposal, keys: FaceKey[]) {
  const s = session();
  if (!s || !stillValid(p, s)) throw new Error("Cambió el sprite o se cerró el espacio mientras tanto: no se aplicó nada.");
  setViews(Object.fromEntries(keys.map((k) => [k, p.views[k]!])), "Completar las vistas con IA");
}
