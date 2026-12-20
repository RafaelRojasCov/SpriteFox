/** «Girar sin perder calidad…»: llamadas al motor y utilidades del diálogo. */
import { activeDoc, useApp, type Doc } from "./store";
import { targets } from "./selection";

export type TurnMethod = "nearest" | "rotsprite" | "shear" | "dominant" | "edges";

/** En el orden en que el motor devuelve las imágenes. */
export const TURN_METHODS: { value: TurnMethod; label: string; hint: string }[] = [
  { value: "nearest", label: "Rápido", hint: "Copia cada píxel tal cual. Es el más rápido, pero corta las líneas finas." },
  { value: "rotsprite", label: "RotSprite", hint: "Amplía, redondea las diagonales y vuelve a reducir. Bueno para áreas de color con bordes." },
  { value: "shear", label: "Cizalla", hint: "Desliza filas y columnas enteras: no pierde ni mezcla ningún píxel y conserva el tramado." },
  { value: "dominant", label: "Dominante", hint: "Cada píxel toma el color que ocupa más área. Deja los bordes de las áreas con menos dientes." },
  { value: "edges", label: "Líneas limpias", hint: "Reconoce los bordes y sus pendientes (1:1, 2:1, 1:2) y elige el color de su lado. Mantiene enteras las líneas finas." },
];

export interface Cleanup {
  strays: boolean;
  joins: boolean;
}

export interface TurnPreview {
  x: number;
  y: number;
  w: number;
  h: number;
  advised: TurnMethod;
  reason: string;
  /** k si el dibujo es una ampliación entera ×k; 0 si no. */
  scale: number;
  images: Record<TurnMethod, Uint8ClampedArray<ArrayBuffer>>;
}

const opts = (angle: number, method: TurnMethod, cleanup: Cleanup, real = false) => JSON.stringify({ angle, method, cleanup, real });

/** Cómo queda con cada método. null si no hay nada que girar; lanza si no se puede (capa bloqueada…). */
export function previewTurn(d: Doc, angle: number, cleanup: Cleanup, real = false): TurnPreview | null {
  const b = d.engine.rotate_hq_preview(targets(d), d.frame, opts(angle, "nearest", cleanup, real));
  if (!b.length) return null;
  const head = new DataView(b.buffer, b.byteOffset, 28);
  const [x, y, w, h, advised, n, scale] = [0, 1, 2, 3, 4, 5, 6].map((i) => head.getUint32(i * 4, true));
  const size = w * h * 4;
  const slice = (i: number) => new Uint8ClampedArray(b.slice(28 + i * size, 28 + (i + 1) * size).buffer as ArrayBuffer);
  const reason = new TextDecoder().decode(b.subarray(28 + 5 * size, 28 + 5 * size + n));
  return {
    x: x | 0,
    y: y | 0,
    w,
    h,
    advised: TURN_METHODS[advised].value,
    reason,
    scale,
    images: { nearest: slice(0), rotsprite: slice(1), shear: slice(2), dominant: slice(3), edges: slice(4) },
  };
}

/** Gira de una vez lo seleccionado (o el cel) de las capas elegidas. */
export function applyTurn(d: Doc, angle: number, method: TurnMethod, cleanup: Cleanup, real = false): boolean {
  dropFloating(d);
  return d.engine.rotate_hq_apply(targets(d), d.frame, opts(angle, method, cleanup, real));
}

/** Crea `n` frames, uno por dirección. Devuelve el primero. */
export function createTurns(d: Doc, n: number, grow: boolean, method: TurnMethod, cleanup: Cleanup, real = false): number {
  dropFloating(d);
  return d.engine.rotate_hq_directions(targets(d), d.frame, n, grow, opts(0, method, cleanup, real));
}

/** Lo que flota se suelta solo al aplicar: cancelar el diálogo lo deja como estaba. */
function dropFloating(d: Doc) {
  if (d.meta.floating) d.engine.float_drop();
}

export function openRotateHq() {
  const d = activeDoc();
  if (!d) return;
  useApp.setState({ dialog: { kind: "rotateHq" } });
}
