/**
 * Estado del espacio «De píxel a 3D». La sesión (el modelo y sus ajustes) se
 * recuerda por documento mientras la app siga abierta; el documento no cambia
 * hasta que se aplica una salida.
 */
import { create } from "zustand";
import { Voxel } from "../engine/pkg/spritefox_wasm";
import { framePixels } from "../engine/engine";
import { activeDoc, useApp } from "../state/store";

export const FACES = [
  { id: 0, key: "front", name: "Frente" },
  { id: 1, key: "back", name: "Atrás" },
  { id: 2, key: "left", name: "Izquierda" },
  { id: 3, key: "right", name: "Derecha" },
  { id: 4, key: "top", name: "Arriba" },
  { id: 5, key: "bottom", name: "Abajo" },
] as const;
export type FaceKey = (typeof FACES)[number]["key"];

export type ToolId = "pencil" | "eraser" | "fill" | "picker" | "line" | "rect" | "shape";
export const SHAPES = [
  { value: "box", label: "Caja" },
  { value: "sphere", label: "Esfera" },
  { value: "cylinder", label: "Cilindro" },
  { value: "cone", label: "Cono" },
  { value: "pyramid", label: "Pirámide" },
  { value: "capsule", label: "Cápsula" },
  { value: "torus", label: "Toro" },
] as const;

/** Un paso del deshacer propio del espacio. */
export interface Op { label: string; undo(): void; redo(): void }

export interface Session {
  docId: string;
  voxel: Voxel;
  face: number;
  tool: ToolId;
  color: string;
  colorOnly: boolean;
  rectFilled: boolean;
  shape: string;
  shapeErase: boolean;
  yaw: number;
  pitch: number;
  zoom: number;
  spin: boolean;
  lightOn: boolean;
  sunAzimuth: number;
  sunElevation: number;
  ambient: number;
  intensity: number;
  steps: number;
  dither: boolean;
  outline: "none" | "color" | "dark";
  outlineColor: string;
  colors: number;
  size: number;
  exact: boolean;
  turns: number;
  /** Celda de la vista que el puntero tiene encima: se marca en el 3D. */
  hover: { face: number; col: number; row: number } | null;
  undo: Op[];
  redo: Op[];
}

interface P3 {
  open: boolean;
  session: Session | null;
  /** Sube con cada cambio del modelo o de los ajustes. */
  rev: number;
  /** Sube cuando cambia la celda marcada: solo el 3D tiene que repintarse. */
  hoverRev: number;
}

export const useP3 = create<P3>(() => ({ open: false, session: null, rev: 0, hoverRev: 0 }));

const kept = new Map<string, Session>();

export const touch = () => useP3.setState((s) => ({ rev: s.rev + 1 }));
export const touchHover = () => useP3.setState((s) => ({ hoverRev: s.hoverRev + 1 }));
export const session = () => useP3.getState().session;

/** Cuántos píxeles de lado salen por defecto: lo que ocupa el bloque, girado. */
const defaultSize = (v: Voxel) => Math.min(256, Math.max(32, Math.ceil(Math.hypot(v.width(), v.height(), v.depth()))));

function fresh(docId: string, voxel: Voxel): Session {
  return {
    docId, voxel, face: 0, tool: "pencil", color: "#d94a3d", colorOnly: false, rectFilled: true, shape: "sphere", shapeErase: false,
    yaw: 35, pitch: 25, zoom: 1, spin: false, lightOn: true, sunAzimuth: -35, sunElevation: 40, ambient: 50, intensity: 70, steps: 0, dither: false,
    outline: "none", outlineColor: "#000000", colors: 0, size: defaultSize(voxel), exact: false, turns: 8, hover: null, undo: [], redo: [],
  };
}

/** Abre el espacio con el frame que se ve del documento activo. Devuelve el error si no hay nada que convertir. */
export function openPixel3D(): string | null {
  const d = activeDoc();
  if (!d) return "Abre un sprite antes.";
  for (const id of [...kept.keys()]) if (!useApp.getState().docs.some((x) => x.id === id)) kept.delete(id);
  let s = kept.get(d.id);
  if (!s) {
    try {
      const px = framePixels(d.engine, d.frame);
      s = fresh(d.id, Voxel.from_image(new Uint8Array(px.buffer, px.byteOffset, px.byteLength), d.meta.width, d.meta.height));
    } catch (e) {
      return String((e as Error).message ?? e);
    }
    kept.set(d.id, s);
  }
  useP3.setState({ open: true, session: s, rev: useP3.getState().rev + 1 });
  return null;
}

/** Cierra sin aplicar: el documento no se toca. */
export function closePixel3D() {
  useP3.setState({ open: false });
}

/** Cambia un ajuste de la sesión. */
export function setP3(patch: Partial<Session>) {
  const s = session();
  if (!s) return;
  Object.assign(s, patch);
  touch();
}

/** Sustituye el modelo (al abrir un archivo). */
export function replaceVoxel(voxel: Voxel) {
  const s = session();
  if (!s) return;
  s.voxel = voxel;
  s.undo = [];
  s.redo = [];
  s.face = 0;
  s.size = defaultSize(voxel);
  touch();
}

export function push(op: Op) {
  const s = session();
  if (!s) return;
  s.undo.push(op);
  s.redo = [];
  touch();
}

export function undo(): string | null {
  const s = session();
  const op = s?.undo.pop();
  if (!s || !op) return null;
  op.undo();
  s.redo.push(op);
  touch();
  return op.label;
}

export function redo(): string | null {
  const s = session();
  const op = s?.redo.pop();
  if (!s || !op) return null;
  op.redo();
  s.undo.push(op);
  touch();
  return op.label;
}

/** Píxeles de una vista: la dibujada o, si es automática, lo que sale de las demás. */
export function faceBuffer(s: Session, face: number): { buf: Uint8ClampedArray; drawn: boolean; w: number; h: number } {
  const w = s.voxel.view_w(face);
  const h = s.voxel.view_h(face);
  const own = s.voxel.view(face);
  const data = own ?? s.voxel.auto_view(face);
  return { buf: new Uint8ClampedArray(data), drawn: !!own, w, h };
}

/** Pone una vista (como un solo paso). `before` null = estaba automática. */
export function commitView(face: number, before: Uint8Array | null, after: Uint8Array | null, label: string, extra?: { line?: [number, number, number, number] }) {
  const s = session();
  if (!s) return;
  const v = s.voxel;
  const apply = (px: Uint8Array | null) => (px ? v.set_view(face, px) : v.clear_view(face));
  apply(after);
  if (extra?.line) v.add_line(face, ...extra.line);
  const line = extra?.line;
  push({
    label,
    undo() {
      if (line) v.remove_last_line();
      apply(before);
    },
    redo() {
      apply(after);
      if (line) v.add_line(face, ...line);
    },
  });
}

/**
 * Pone varias vistas a la vez en un solo paso de deshacer (para la propuesta de la IA:
 * atrás, laterales y arriba). Las que no se dan, se dejan como están.
 */
export function setViews(partial: Partial<Record<FaceKey, Uint8Array>>, label = "Completar las vistas") {
  const s = session();
  if (!s) return;
  const changes = FACES.filter((f) => partial[f.key]).map((f) => ({ id: f.id, before: s.voxel.view(f.id) ?? null, after: partial[f.key]! }));
  if (!changes.length) return;
  for (const c of changes) s.voxel.set_view(c.id, c.after);
  push({
    label,
    undo() { for (const c of changes) (c.before ? s.voxel.set_view(c.id, c.before) : s.voxel.clear_view(c.id)); },
    redo() { for (const c of changes) s.voxel.set_view(c.id, c.after); },
  });
}

/* En desarrollo, el estado queda a mano para los tests de flujo. */
if (import.meta.env.DEV) Object.assign(window, { __p3: { useP3, setP3, session, Voxel } });
