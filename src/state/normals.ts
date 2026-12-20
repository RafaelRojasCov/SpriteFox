/**
 * Mapas de normales: la vista (dibujo, normales o iluminado), la dirección que
 * se pinta, el pincel de suavizar y la luz de prueba. El mapa vive en el motor
 * como una capa; aquí solo está lo que la interfaz recuerda.
 */
import { create } from "zustand";
import type { Doc } from "./store";
import { activeDoc, patchDoc, refresh, run, say, setColor, useApp } from "./store";
import { Engine, litPixels, normalsPixels, normalsPreviewPixels } from "../engine/engine";
import { platform } from "../platform";

export type NormalView = "draw" | "normals" | "lit";
export type NormalBrush = "direction" | "smooth";

/** Los ajustes de generar (los mismos nombres que en el motor). */
export interface NormalParams {
  shape: number;
  detail: number;
  edge: number;
  facets: number;
  join: boolean;
  invert_x: boolean;
  invert_y: boolean;
}

export interface NormalPreset { id: string; name: string; params: NormalParams }

interface NormalsState {
  view: NormalView;
  brush: NormalBrush;
  /** Dirección que se pinta: giro (0° = a la derecha, en sentido contrario al reloj) e inclinación (0° = de frente). */
  angle: number;
  tilt: number;
  smoothRadius: number;
  smoothStrength: number;
  /** Luz de prueba, en píxeles finos; sigue al ratón en la vista iluminada. */
  light: { x: number; y: number; height: number; radius: number; ambient: number };
  /** Vista previa en vivo de «Crear mapa de normales»: qué capa y con qué ajustes. */
  preview: { layer: number; params: NormalParams } | null;
  /** Cambia con todo lo que obliga a recomponer el lienzo. */
  key: number;
}

export const useNormals = create<NormalsState>(() => ({
  view: "draw",
  brush: "direction",
  angle: 90,
  tilt: 0,
  smoothRadius: 1,
  smoothStrength: 1,
  light: { x: 0, y: 0, height: 8, radius: 64, ambient: 0.35 },
  preview: null,
  key: 0,
}));

export const setNormals = (patch: Partial<Omit<NormalsState, "key">>) => useNormals.setState((s) => ({ ...patch, key: s.key + 1 }));

/* ───────────── Dirección ───────────── */

const RAD = Math.PI / 180;

/** La normal de un giro y una inclinación (en grados). Y hacia arriba, como en el motor. */
export function directionVector(angle: number, tilt: number): [number, number, number] {
  const t = Math.min(90, Math.max(0, tilt)) * RAD;
  const a = angle * RAD;
  return [Math.sin(t) * Math.cos(a), Math.sin(t) * Math.sin(a), Math.cos(t)];
}

/** Giro e inclinación de una normal. */
export function vectorDirection([x, y, z]: number[]): { angle: number; tilt: number } {
  const tilt = Math.round(Math.atan2(Math.hypot(x, y), Math.max(0, z)) / RAD);
  const angle = tilt === 0 ? useNormals.getState().angle : Math.round(((Math.atan2(y, x) / RAD) % 360 + 360) % 360) % 360;
  return { angle, tilt: Math.min(90, tilt) };
}

/** El color con que se guarda una normal (igual que `lighting::encode`). */
export function normalHex([x, y, z]: number[]): string {
  const len = Math.hypot(x, y, z) || 1;
  const b = (v: number) => Math.round(((v / len) * 0.5 + 0.5) * 255).toString(16).padStart(2, "0");
  return `#${b(x)}${b(y)}${b(z)}`;
}

export const directionHex = (angle: number, tilt: number) => normalHex(directionVector(angle, tilt));

/** Pone la dirección que se pinta; el color de primer plano la sigue mientras se edita el mapa. */
export function setDirection(angle: number, tilt: number) {
  const a = ((Math.round(angle) % 360) + 360) % 360;
  const t = Math.min(90, Math.max(0, Math.round(tilt)));
  setNormals({ angle: a, tilt: t });
  setColor("fg", directionHex(a, t));
}

/* ───────────── Qué capa es qué ───────────── */

/** ¿La capa activa es un mapa de normales? */
export const mapActive = (d: Doc | null | undefined) => !!d && d.meta.layers.some((l) => l.id === d.layer && l.normal_of != null);

/** La capa con el mapa de la capa `layer` (o ella misma si lo es), si existe. */
export const mapOf = (d: Doc, layer: number): number | null => {
  const l = d.meta.layers.find((x) => x.id === layer);
  if (!l) return null;
  if (l.normal_of != null) return l.id;
  return d.meta.layers.find((x) => x.normal_of === l.id)?.id ?? null;
};

export const hasMaps = (d: Doc | null | undefined) => !!d && d.meta.layers.some((l) => l.normal_of != null);

/** Lo que se ve en el lienzo: sin ningún mapa, siempre el dibujo. */
export function effectiveView(d: Doc): NormalView {
  return hasMaps(d) ? useNormals.getState().view : "draw";
}

/** Los píxeles que el lienzo debe enseñar en lugar del dibujo, si hay que cambiarlos. */
export function normalViewPixels(d: Doc, frame: number): Uint8ClampedArray<ArrayBuffer> | null {
  const st = useNormals.getState();
  if (st.preview) {
    try {
      return normalsPreviewPixels(d.engine, st.preview.layer, frame, JSON.stringify(st.preview.params));
    } catch {
      return null;
    }
  }
  const v = effectiveView(d);
  if (v === "normals") return normalsPixels(d.engine, frame);
  if (v === "lit") {
    const { x, y, height, radius, ambient } = st.light;
    const light = JSON.stringify({ x: x + 0.5, y: y + 0.5, height, radius, intensity: 1, color: [255, 255, 255] });
    return litPixels(d.engine, frame, light, JSON.stringify({ ambient, steps: 0, dither: false }));
  }
  return null;
}

/* ───────────── Cuentagotas y pincel de suavizar ───────────── */

/** Con el cuentagotas sobre un mapa: toma la dirección. Devuelve si lo manejó. */
export function pickDirection(d: Doc, x: number, y: number): boolean {
  if (!mapActive(d)) return false;
  const n = d.engine.normals_pick(d.layer, d.frame, x, y);
  if (n.length !== 3) {
    say("Ahí no hay normal");
    return true;
  }
  const { angle, tilt } = vectorDirection(Array.from(n));
  setDirection(angle, tilt);
  return true;
}

/** ¿Hay que suavizar en lugar de pintar la dirección? */
export const smoothing = (d: Doc) => mapActive(d) && useNormals.getState().brush === "smooth" && useApp.getState().tool === "pencil";

/**
 * Un gesto de suavizar: cada punto nuevo deshace y rehace el mismo paso, así
 * el trazo entero es uno solo en el historial y se ve mientras se arrastra.
 */
export function smoothGesture(d: Doc, first: { x: number; y: number }) {
  const pts: number[] = [];
  let applied = false;
  const add = (x: number, y: number) => {
    const sub = d.meta.subdivision;
    // El pincel mide `smoothRadius` píxeles (de sub-píxeles cada uno).
    const r = useNormals.getState().smoothRadius * sub;
    pts.push(x, y);
    try {
      if (applied) d.engine.undo();
      applied = d.engine.normals_smooth(d.layer, d.frame, new Int32Array(pts), r, useNormals.getState().smoothStrength);
    } catch (e) {
      say(String((e as Error).message ?? e));
    }
    refresh(d.id);
  };
  add(first.x, first.y);
  return add;
}

/* ───────────── Comandos ───────────── */

export const normalPresets = (): NormalPreset[] => JSON.parse(Engine.normals_presets());

/** La capa de dibujo de la capa activa (si es un mapa, la suya). */
export function baseLayer(d: Doc): number {
  return d.meta.layers.find((l) => l.id === d.layer)?.normal_of ?? d.layer;
}

/** Crea el mapa de la capa en los frames `from..=to`, y lo deja activo. */
export function createNormals(layer: number, from: number, to: number, params: NormalParams) {
  const map = run((d) => d.engine.normals_create(layer, from, to, JSON.stringify(params)));
  if (map !== undefined) {
    const d = activeDoc();
    if (d) {
      patchDoc(d.id, { layer: map });
      say("Mapa de normales creado: ahora editas las normales");
    }
  }
}

export function invertNormalsY() {
  run((d) => d.engine.normals_invert_y(d.layer));
  say("Y invertida: el mapa pasa de OpenGL a DirectX, o al revés");
}

export function clearNormals() {
  const d = activeDoc();
  if (!d) return;
  const base = baseLayer(d);
  run((x) => x.engine.normals_clear(base));
  // Se queda en la capa de dibujo.
  const now = activeDoc();
  if (now && !now.meta.layers.some((l) => l.id === now.layer)) patchDoc(now.id, { layer: base });
  say("Mapa de normales borrado");
}

/** Pide una PNG del tamaño del lienzo y la usa como mapa de la capa activa. */
export async function importNormals() {
  const d = activeDoc();
  if (!d) return;
  try {
    const [f] = await platform.openFiles("image", false);
    if (!f) return;
    const base = baseLayer(d);
    const map = run((x) => x.engine.normals_import_png(base, x.frame, f.bytes));
    if (map !== undefined) {
      patchDoc(d.id, { layer: map });
      say(`Mapa importado de ${f.name}`);
    }
  } catch (e) {
    say(String((e as Error).message ?? e));
  }
}

export function toggleNormalView() {
  const d = activeDoc();
  if (!d || !hasMaps(d)) {
    say("Esta capa no tiene mapa de normales: créalo en Capa › Crear mapa de normales");
    return;
  }
  const v = useNormals.getState().view;
  setNormals({ view: v === "normals" ? "draw" : "normals" });
}
