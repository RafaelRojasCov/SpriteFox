/**
 * Geometría de la selección en el lienzo: el contorno de la máscara, las
 * esquinas giradas de la caja de transformación, las manijas y qué hay bajo
 * el puntero. Todo en píxeles finos salvo donde se dice.
 */
import type { Transform } from "../engine/engine";

type P = { x: number; y: number };

/** Bordes de la máscara (rectángulo envolvente + un byte por sub-píxel) como segmentos [x0, y0, x1, y1]. */
export function outline(r: { x: number; y: number; w: number; h: number }, bits: Uint8Array): number[] {
  const { x: ox, y: oy, w, h } = r;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && bits[y * w + x] > 0;
  const segs: number[] = [];
  // Bordes horizontales, juntando tramos seguidos.
  for (let y = 0; y <= h; y++) {
    let start = -1;
    let kind = 0;
    for (let x = 0; x <= w; x++) {
      const k = x < w ? (on(x, y - 1) !== on(x, y) ? 1 : 0) : 0;
      if (k !== kind) {
        if (kind) segs.push(ox + start, oy + y, ox + x, oy + y);
        start = x;
        kind = k;
      }
    }
  }
  for (let x = 0; x <= w; x++) {
    let start = -1;
    let kind = 0;
    for (let y = 0; y <= h; y++) {
      const k = y < h ? (on(x - 1, y) !== on(x, y) ? 1 : 0) : 0;
      if (k !== kind) {
        if (kind) segs.push(ox + x, oy + start, ox + x, oy + y);
        start = y;
        kind = k;
      }
    }
  }
  return segs;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

export function rotateAround(p: P, c: P, deg: number): P {
  const s = Math.sin(rad(deg));
  const k = Math.cos(rad(deg));
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * k - dy * s, y: c.y + dx * s + dy * k };
}

/** Las ocho manijas, en orden: nw, n, ne, e, se, s, sw, w (sin girar). */
export function handlePoints(t: Transform): P[] {
  const { x, y, w, h } = t;
  return [
    { x, y }, { x: x + w / 2, y }, { x: x + w, y }, { x: x + w, y: y + h / 2 },
    { x: x + w, y: y + h }, { x: x + w / 2, y: y + h }, { x, y: y + h }, { x, y: y + h / 2 },
  ].map((p) => rotateAround(p, { x: t.px, y: t.py }, t.angle));
}

export function corners(t: Transform): P[] {
  const h = handlePoints(t);
  return [h[0], h[2], h[4], h[6]];
}

/** Transformación de la caja de una selección que aún no flota. */
export function boxOf(r: { x: number; y: number; w: number; h: number }): Transform {
  return { ...r, angle: 0, px: r.x + r.w / 2, py: r.y + r.h / 2, flip_x: false, flip_y: false };
}

export type Hit = { kind: "handle"; index: number } | { kind: "rotate" } | { kind: "pivot" } | { kind: "inside" } | { kind: "outside" };

/**
 * Qué hay bajo el punto `q` (píxeles finos, con decimales). `f` = píxeles de
 * pantalla por píxel fino, a lo ancho y a lo alto, para que las zonas tengan un tamaño fijo en pantalla.
 */
export function hitTest(t: Transform, q: P, f: P, floating: boolean): Hit {
  const r = 7;
  const dx = (p: P) => Math.abs(q.x - p.x) * f.x;
  const dy = (p: P) => Math.abs(q.y - p.y) * f.y;
  const dist = (p: P) => Math.hypot(dx(p), dy(p));
  if (floating && dist({ x: t.px, y: t.py }) <= r) return { kind: "pivot" };
  const hs = handlePoints(t);
  for (let i = 0; i < hs.length; i++) {
    if (dx(hs[i]) <= r && dy(hs[i]) <= r) return { kind: "handle", index: i };
  }
  const local = rotateAround(q, { x: t.px, y: t.py }, -t.angle);
  const inBox = local.x >= t.x && local.x <= t.x + t.w && local.y >= t.y && local.y <= t.y + t.h;
  if (inBox) return { kind: "inside" };
  // Junto a una esquina, por fuera: girar.
  if (corners(t).some((c) => dist(c) <= 22)) return { kind: "rotate" };
  return { kind: "outside" };
}

const snap = (v: number, n: number) => Math.round(v / n) * n;

/** Escala arrastrando la manija `index` hasta `q`. `keep`: mantener la proporción (⇧). `n`: paso. */
export function scaleTo(t0: Transform, index: number, q: P, n: number, keep: boolean): Transform {
  const local = rotateAround(q, { x: t0.px, y: t0.py }, -t0.angle);
  let l = t0.x;
  let tp = t0.y;
  let r = t0.x + t0.w;
  let b = t0.y + t0.h;
  const left = index === 0 || index === 6 || index === 7;
  const right = index === 2 || index === 3 || index === 4;
  const top = index === 0 || index === 1 || index === 2;
  const bottom = index === 4 || index === 5 || index === 6;
  if (left) l = Math.min(snap(local.x, n), r - n);
  if (right) r = Math.max(snap(local.x, n), l + n);
  if (top) tp = Math.min(snap(local.y, n), b - n);
  if (bottom) b = Math.max(snap(local.y, n), tp + n);
  if (keep && (left || right) && (top || bottom)) {
    const k = Math.max((r - l) / t0.w, (b - tp) / t0.h);
    const w = Math.max(n, snap(t0.w * k, n));
    const h = Math.max(n, snap(t0.h * k, n));
    if (left) l = r - w;
    else r = l + w;
    if (top) tp = b - h;
    else b = tp + h;
  }
  const t = { ...t0, x: l, y: tp, w: r - l, h: b - tp };
  // Si el pivote estaba en el centro, sigue en el centro.
  const centred = Math.abs(t0.px - (t0.x + t0.w / 2)) < 0.01 && Math.abs(t0.py - (t0.y + t0.h / 2)) < 0.01;
  if (centred && t0.angle === 0) {
    t.px = t.x + t.w / 2;
    t.py = t.y + t.h / 2;
  }
  return t;
}

/** Ángulo en grados de `q` respecto al pivote. */
export const angleOf = (t: Transform, q: P) => (Math.atan2(q.y - t.py, q.x - t.px) * 180) / Math.PI;

/** Normaliza a (-180, 180]. */
export function normAngle(a: number) {
  let v = ((a + 180) % 360 + 360) % 360 - 180;
  if (v === -180) v = 180;
  return Math.round(v * 10) / 10;
}

/** Volteada tal como se ve, en su sitio: girada, también cambia de lado el giro. */
export function mirrored(t: Transform, horizontal: boolean): Transform {
  const g = rotateAround({ x: t.x + t.w / 2, y: t.y + t.h / 2 }, { x: t.px, y: t.py }, t.angle);
  const angle = normAngle(-t.angle);
  return horizontal
    ? { ...t, angle, flip_x: !t.flip_x, x: Math.round(2 * g.x - t.x - t.w), px: 2 * g.x - t.px }
    : { ...t, angle, flip_y: !t.flip_y, y: Math.round(2 * g.y - t.y - t.h), py: 2 * g.y - t.py };
}

/** Cursor de la zona. Las manijas usan la flecha de redimensionar más cercana a su dirección girada. */
export function cursorFor(hit: Hit, angle: number): string {
  if (hit.kind === "inside") return "move";
  if (hit.kind === "pivot") return "crosshair";
  if (hit.kind === "rotate") return ROTATE_CURSOR;
  if (hit.kind === "handle") {
    const base = [315, 0, 45, 90, 135, 180, 225, 270][hit.index] + angle;
    const dirs = ["ns-resize", "nesw-resize", "ew-resize", "nwse-resize"];
    return dirs[Math.round((((base % 180) + 180) % 180) / 45) % 4];
  }
  return "crosshair";
}

/** Flecha circular (dibujo propio) para girar. */
export const ROTATE_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><g fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" stroke="#fff" stroke-width="4"/><path d="M15.5 3.5v3h-3" stroke="#fff" stroke-width="4"/><path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" stroke="#000" stroke-width="1.6"/><path d="M15.5 3.5v3h-3" stroke="#000" stroke-width="1.6"/></g></svg>',
)}") 10 10, alias`;
