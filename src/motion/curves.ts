/**
 * Movimiento con curvas, del lado de la interfaz: los tipos del JSON que
 * guarda el motor (ver docs/movimiento.md) y la misma Hermite cúbica, para
 * dibujar las curvas mientras se arrastra una clave sin pasar por el motor.
 */

export type Prop = "x" | "y" | "rotation" | "scale_x" | "scale_y" | "opacity";
export type Mode = "free" | "linear" | "constant";

export interface Key { t: number; v: number; in: number; out: number; mode?: Mode }
export interface Track { prop: Prop; keys: Key[] }
export interface Motion {
  id: string;
  name: string;
  duration: number;
  loop: boolean;
  /** Fracción del sprite: [0.5, 1] son los pies. */
  pivot: [number, number];
  tracks: Track[];
}

export interface PropInfo {
  id: Prop;
  name: string;
  unit: string;
  /** El valor si no hay pista. */
  rest: number;
  /** Paso del ajuste y de las flechas. */
  step: number;
  /** Lo mínimo que abarca la vista del valor. */
  span: number;
  /** Token de color de la pista. */
  color: string;
}

export const PROPS: PropInfo[] = [
  { id: "x", name: "Posición X", unit: "px", rest: 0, step: 1, span: 16, color: "var(--px-onion-next)" },
  { id: "y", name: "Posición Y", unit: "px", rest: 0, step: 1, span: 16, color: "var(--px-success)" },
  { id: "rotation", name: "Giro", unit: "°", rest: 0, step: 1, span: 30, color: "var(--px-warning)" },
  { id: "scale_x", name: "Escala X", unit: "×", rest: 1, step: 0.05, span: 0.5, color: "var(--px-danger)" },
  { id: "scale_y", name: "Escala Y", unit: "×", rest: 1, step: 0.05, span: 0.5, color: "var(--px-text-muted)" },
  { id: "opacity", name: "Opacidad", unit: "", rest: 1, step: 0.05, span: 1.2, color: "var(--px-text)" },
];
export const propInfo = (p: Prop) => PROPS.find((x) => x.id === p)!;

/** A millonésimas, como las guarda el motor. */
export const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function hermite(v0: number, m0: number, v1: number, m1: number, h: number, s: number) {
  const s2 = s * s;
  const s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * h * m0 + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * h * m1;
}

/** Las pendientes de un tramo; null si es constante. */
export function slopes(a: Key, b: Key): [number, number] | null {
  if (a.mode === "constant") return null;
  if (a.mode === "linear") {
    const m = b.t > a.t ? (b.v - a.v) / (b.t - a.t) : 0;
    return [m, m];
  }
  return [a.out, b.in];
}

export function evalKeys(keys: Key[], t: number, rest: number): number {
  if (!keys.length) return rest;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 0;
  while (keys[i + 1].t <= t) i++;
  const [a, b] = [keys[i], keys[i + 1]];
  const m = slopes(a, b);
  const h = b.t - a.t;
  if (!m) return a.v;
  return h > 0 ? hermite(a.v, m[0], b.v, m[1], h, (t - a.t) / h) : b.v;
}

/** La pendiente en `t`: lo que se ve como inclinación de la curva. */
export function slopeKeys(keys: Key[], t: number, after: boolean): number {
  const e = 1e-5;
  const v = (x: number) => evalKeys(keys, x, 0);
  return after ? (v(t + e) - v(t)) / e : (v(t) - v(t - e)) / e;
}

export const track = (m: Motion, p: Prop) => m.tracks.find((t) => t.prop === p);

export function evalProp(m: Motion, p: Prop, t: number) {
  return evalKeys(track(m, p)?.keys ?? [], t, propInfo(p).rest);
}

export interface Pose { x: number; y: number; rotation: number; sx: number; sy: number; opacity: number }

export function poseAt(m: Motion, t: number): Pose {
  const u = m.loop && m.duration > 0 ? ((t % m.duration) + m.duration) % m.duration : t;
  return {
    x: evalProp(m, "x", u), y: evalProp(m, "y", u), rotation: evalProp(m, "rotation", u),
    sx: evalProp(m, "scale_x", u), sy: evalProp(m, "scale_y", u), opacity: evalProp(m, "opacity", u),
  };
}

/** Copia del movimiento con la pista `p` cambiada; una pista sin claves desaparece. */
export function withKeys(m: Motion, p: Prop, keys: Key[]): Motion {
  const rest = m.tracks.filter((t) => t.prop !== p);
  const tracks = keys.length ? [...rest, { prop: p, keys }] : rest;
  tracks.sort((a, b) => PROPS.findIndex((x) => x.id === a.prop) - PROPS.findIndex((x) => x.id === b.prop));
  return { ...m, tracks };
}

/** Un número sin ceros de más. */
export const fmt = (n: number, d = 2) => String(Math.round(n * 10 ** d) / 10 ** d);

/**
 * Pone la clave `i` en (t, v) sin salirse de sus vecinas (a `gap` segundos
 * de ellas) ni de la duración. Lo usan el ratón, el teclado y los campos.
 */
export function placeKey(list: Key[], i: number, t: number, v: number, gap: number, duration: number): Key[] {
  const lo = i > 0 ? list[i - 1].t + gap : 0;
  const hi = i < list.length - 1 ? list[i + 1].t - gap : duration;
  const next = list.slice();
  next[i] = { ...list[i], t: r6(Math.min(Math.max(t, lo), Math.max(lo, hi))), v: r6(v) };
  return next;
}

/** El movimiento con otra duración: las claves se reparten en proporción. */
export function retimed(m: Motion, duration: number): Motion {
  const f = duration / m.duration;
  return {
    ...m,
    duration,
    tracks: m.tracks.map((tr) => ({ ...tr, keys: tr.keys.map((k) => ({ ...k, t: r6(k.t * f), in: r6(k.in / f), out: r6(k.out / f) })) })),
  };
}
