/** «Ajustar al lienzo»: lo que flota, al mayor tamaño que cabe entero, proporcionado y centrado. */
import type { Engine, Transform } from "../engine/engine";
import { rotateAround } from "../panels/selectionGeometry";
import { setFloating, step } from "./selection";
import { activeDoc, refresh, say } from "./store";

type Size = [number, number];

/** Lo que ocupa una caja de w×h girada. */
function turnedSize(w: number, h: number, deg: number): Size {
  const { x: c, y: s } = rotateAround({ x: 1, y: 0 }, { x: 0, y: 0 }, deg);
  return [w * Math.abs(c) + h * Math.abs(s), w * Math.abs(s) + h * Math.abs(c)];
}

/**
 * `t` ajustada a un lienzo de W×H píxeles finos, con la proporción de `base`.
 * `n`: paso en píxeles finos. A ángulos que no son rectos no hay rejilla a la
 * que ceñirse, así que no cuenta.
 */
export function fitTransform(t: Transform, [W, H]: Size, [w0, h0]: Size, n: number): Transform {
  const quarter = Math.abs(t.angle % 90) < 1e-4;
  const u = quarter ? n : 1;
  const [bw, bh] = turnedSize(w0, h0, t.angle);
  const k = Math.min(W / bw, H / bh);

  // De los enteros de alrededor que caben, los más fieles a la proporción.
  const around = (v: number) => [...new Set([Math.floor(v / u + 1e-6), Math.ceil(v / u - 1e-6)].map((i) => Math.max(1, i) * u))];
  const off = ([w, h]: Size) => Math.abs(Math.log((w * h0) / (h * w0)));
  const sizes = around(w0 * k).flatMap((w) => around(h0 * k).map((h): Size => [w, h]));
  const fits = ([w, h]: Size) => {
    const [a, b] = turnedSize(w, h, t.angle);
    return a <= W + 1e-6 && b <= H + 1e-6;
  };
  const good = sizes.filter(fits);
  let [w, h] = good.length ? good.reduce((a, b) => (off(b) < off(a) ? b : a)) : sizes[0];
  // Una tira finísima no puede adelgazar más: se acorta.
  while (!fits([w, h]) && Math.max(w, h) > u) {
    if (w > h) w -= u;
    else h -= u;
  }

  // Dónde se ve, y la caja sin girar que le corresponde.
  const [vw, vh] = quarter ? turnedSize(w, h, t.angle).map(Math.round) : [w, h];
  const left = Math.floor((W - vw) / 2 / u) * u;
  const top = Math.floor((H - vh) / 2 / u) * u;
  const x = Math.floor(left + (vw - w) / 2);
  const y = Math.floor(top + (vh - h) / 2);
  // De lado, el centro de la caja puede caer a medio píxel de donde hace falta: lo pone en su sitio el pivote.
  const ex = left + vw / 2 - (x + w / 2);
  const ey = top + vh / 2 - (y + h / 2);
  const cot = ex || ey ? 1 / Math.tan((t.angle * Math.PI) / 360) : 0;
  return { ...t, x, y, w, h, px: x + w / 2 + (ex - cot * ey) / 2, py: y + h / 2 + (cot * ex + ey) / 2 };
}

/** La proporción de antes del último ajuste: redondeada a píxeles, se iría perdiendo al repetirlo. */
const before = new WeakMap<Engine, { fitted: Size; base: Size }>();

export function fitCanvas() {
  const d = activeDoc();
  const t = d?.meta.floating;
  if (!d || !t) return;
  const last = before.get(d.engine);
  const base: Size = last && last.fitted[0] === t.w && last.fitted[1] === t.h ? last.base : [t.w, t.h];
  const now = fitTransform(t, [d.meta.width, d.meta.height], base, step(d));
  before.set(d.engine, { fitted: [now.w, now.h], base });
  setFloating(d, now);
  refresh(d.id);
  say("Ajustado al lienzo");
}
