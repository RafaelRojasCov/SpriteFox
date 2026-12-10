/**
 * Las capas de referencia en el lienzo. No son del dibujo (el motor no las
 * mezcla): se pintan aquí, a su resolución, y lo que tienen encima las tapa.
 */
import { layersAbove, type Transform } from "../engine/engine";
import { activeReference, isLocked, isVisible, opacityOf, placeOf, setPlace, type Place, type ReferenceLayer } from "../state/reference";
import { step } from "../state/selection";
import { say, useApp, type Doc } from "../state/store";
import { boxOf, cursorFor, handlePoints, hitTest, type Hit } from "./selectionGeometry";

type P = { x: number; y: number };

/** Dónde cae el sprite en el canvas, en píxeles de dispositivo. */
export interface Frame {
  x0: number;
  y0: number;
  W: number;
  H: number;
  /** Ancho y alto de un píxel fino. */
  Fx: number;
  Fy: number;
}

/** Imágenes ya leídas, por su clave; null mientras se lee. */
const bitmaps = new Map<string, ImageBitmap | null>();

function bitmapOf(d: Doc, l: ReferenceLayer, ready: () => void): ImageBitmap | null {
  const { key } = l.reference;
  if (!bitmaps.has(key)) {
    // Las que ya no usa ningún documento abierto, fuera.
    const used = new Set(useApp.getState().docs.flatMap((x) => x.meta.layers.map((y) => y.reference?.key)));
    for (const [k, b] of bitmaps) {
      if (used.has(k)) continue;
      b?.close();
      bitmaps.delete(k);
    }
    bitmaps.set(key, null);
    createImageBitmap(new Blob([d.engine.reference_png(l.id) as BlobPart], { type: "image/png" })).then(
      (b) => {
        bitmaps.set(key, b);
        ready();
      },
      () => say(`No se pudo leer la imagen de ${l.name}`),
    );
  }
  return bitmaps.get(key) ?? null;
}

/** Arrastrar la manija `i` de `p` hasta `q`, a pasos de `n`. Guarda la proporción, salvo con `free`. */
export function scaled([x, y, w, h]: Place, i: number, q: P, n: number, free: boolean): Place {
  const side = (low: boolean, high: boolean, at: number, len: number, v: number) => (low ? at + len - v : high ? v - at : len);
  const [left, right] = [[0, 6, 7].includes(i), [2, 3, 4].includes(i)];
  const [top, bottom] = [[0, 1, 2].includes(i), [4, 5, 6].includes(i)];
  const whole = (v: number) => Math.max(n, Math.round(v / n) * n);
  let nw = side(left, right, x, w, q.x);
  let nh = side(top, bottom, y, h, q.y);
  if (free) {
    nw = left || right ? whole(nw) : w;
    nh = top || bottom ? whole(nh) : h;
  } else {
    const k = !(left || right) ? nh / h : !(top || bottom) ? nw / w : Math.max(nw / w, nh / h);
    // Nunca menos de uno por su lado más corto.
    nw = Math.max(whole(w * k), w / Math.min(w, h));
    nh = (nw * h) / w;
  }
  const at = (low: boolean, high: boolean, p: number, len: number, to: number) => (low ? p + len - to : high || len === to ? p : p + (len - to) / 2);
  return [at(left, right, x, w, nw), at(top, bottom, y, h, nh), nw, nh];
}

export class ReferenceView {
  /** Cuando una imagen acaba de leerse. */
  ready = () => {};
  /** Lo que tapa a cada referencia con dibujo debajo. */
  private covers = new Map<number, HTMLCanvasElement>();
  private off = document.createElement("canvas");
  private drag: null | { id: number; p0: Place; place: Place; start: P; handle: number | null } = null;

  private all(d: Doc) {
    return d.meta.layers.filter((l): l is ReferenceLayer => !!l.reference && isVisible(d, l));
  }

  /** ¿Tiene dibujo debajo? Si no, va por debajo de todo, también del papel cebolla. */
  private over(d: Doc, l: ReferenceLayer) {
    const at = d.meta.layers.indexOf(l);
    return d.meta.layers.some((o, i) => i < at && o.kind === "image" && isVisible(d, o));
  }

  private placeOf(l: ReferenceLayer): Place {
    return this.drag?.id === l.id ? this.drag.place : placeOf(l);
  }

  /** El dibujo cambió: prepara lo que tapa a las referencias. */
  prepare(d: Doc) {
    this.covers.clear();
    for (const l of this.all(d)) {
      const at = d.meta.layers.indexOf(l);
      if (!this.over(d, l) || !d.meta.layers.some((o, i) => i > at && o.kind === "image" && isVisible(d, o))) continue;
      const { width, height } = d.meta;
      const cv = document.createElement("canvas");
      cv.width = width;
      cv.height = height;
      cv.getContext("2d")!.putImageData(new ImageData(layersAbove(d.engine, d.frame, l.id), width, height), 0, 0);
      this.covers.set(l.id, cv);
    }
  }

  private paint(ctx: CanvasRenderingContext2D, d: Doc, l: ReferenceLayer, { x0, y0, Fx, Fy }: Frame, fade = 1) {
    const b = bitmapOf(d, l, () => this.ready());
    if (!b) return;
    const { flip, turn } = l.reference;
    const [x, y, w, h] = this.placeOf(l);
    const [bw, bh] = turn % 2 ? [h, w] : [w, h];
    ctx.save();
    ctx.globalAlpha = opacityOf(d, l) * fade;
    ctx.translate(x0 + (x + w / 2) * Fx, y0 + (y + h / 2) * Fy);
    ctx.scale(Fx, Fy);
    ctx.rotate((turn * Math.PI) / 2);
    if (flip) ctx.scale(-1, 1);
    // Encogida, suave; agrandada, se ven sus píxeles.
    const [kx, ky] = turn % 2 ? [Fy, Fx] : [Fx, Fy];
    ctx.imageSmoothingEnabled = bw * kx < b.width || bh * ky < b.height;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(b, -bw / 2, -bh / 2, bw, bh);
    ctx.restore();
  }

  /** Las que no tienen dibujo debajo. */
  drawUnder(ctx: CanvasRenderingContext2D, d: Doc, f: Frame) {
    for (const l of this.all(d)) if (!this.over(d, l)) this.paint(ctx, d, l, f);
  }

  /** Las que tienen dibujo debajo: tapadas por lo que tienen encima. */
  drawOver(ctx: CanvasRenderingContext2D, d: Doc, f: Frame) {
    for (const l of this.all(d)) {
      if (!this.over(d, l)) continue;
      const cover = this.covers.get(l.id);
      if (!cover) {
        this.paint(ctx, d, l, f);
        continue;
      }
      const { width, height } = ctx.canvas;
      const off = this.off;
      if (off.width !== width || off.height !== height) Object.assign(off, { width, height });
      const o = off.getContext("2d")!;
      o.globalCompositeOperation = "copy";
      o.fillStyle = "transparent";
      o.fillRect(0, 0, width, height);
      o.globalCompositeOperation = "source-over";
      this.paint(o, d, l, f);
      o.globalCompositeOperation = "destination-out";
      o.imageSmoothingEnabled = false;
      o.drawImage(cover, f.x0, f.y0, f.W, f.H);
      ctx.drawImage(off, 0, 0);
    }
  }

  /** La que se está colocando: lo que se sale del sprite, más tenue, y sus manijas. */
  drawHandles(ctx: CanvasRenderingContext2D, d: Doc, f: Frame, color: string, dpr: number) {
    const l = this.placing(d);
    if (!l) return;
    const { x0, y0, W, H, Fx, Fy } = f;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.rect(x0, y0, W, H);
    ctx.clip("evenodd");
    this.paint(ctx, d, l, f, 0.5);
    ctx.restore();
    const [x, y, w, h] = this.placeOf(l);
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = color;
    ctx.fillStyle = "#fff";
    ctx.strokeRect(Math.round(x0 + x * Fx) + 0.5, Math.round(y0 + y * Fy) + 0.5, Math.round(w * Fx), Math.round(h * Fy));
    if (!isLocked(d, l)) {
      const hs = Math.round(7 * dpr);
      for (const p of handlePoints(boxOf({ x, y, w, h }))) {
        const hx = Math.round(x0 + p.x * Fx - hs / 2) + 0.5;
        const hy = Math.round(y0 + p.y * Fy - hs / 2) + 0.5;
        ctx.fillRect(hx, hy, hs, hs);
        ctx.strokeRect(hx, hy, hs, hs);
      }
    }
    ctx.restore();
  }

  /** La referencia que se coloca: la activa, a la vista y con Mover. */
  placing(d: Doc): ReferenceLayer | null {
    const l = useApp.getState().tool === "move" ? activeReference(d) : null;
    return l && isVisible(d, l) ? l : null;
  }

  private hit(l: ReferenceLayer, q: P & { f: P }): Hit {
    const [x, y, w, h] = this.placeOf(l);
    const box: Transform = boxOf({ x, y, w, h });
    return hitTest(box, q, q.f, false);
  }

  cursor(d: Doc, q: P & { f: P }): string | null {
    const l = this.placing(d);
    if (!l) return null;
    const hit = isLocked(d, l) ? null : this.hit(l, q);
    return hit?.kind === "handle" ? cursorFor(hit, 0) : "move";
  }

  /** Empieza a moverla o a escalarla. Devuelve si el gesto es suyo. */
  begin(d: Doc, q: P & { f: P }): boolean {
    const l = activeReference(d);
    if (!l) return false;
    if (!isVisible(d, l)) say("La capa está oculta");
    else if (isLocked(d, l)) say("La capa está bloqueada");
    else {
      const hit = this.placing(d) ? this.hit(l, q) : null;
      const p0 = placeOf(l);
      this.drag = { id: l.id, p0, place: p0, start: q, handle: hit?.kind === "handle" ? hit.index : null };
    }
    return true;
  }

  move(d: Doc, q: P, shift: boolean): boolean {
    const g = this.drag;
    if (!g) return false;
    const n = step(d);
    if (g.handle !== null) g.place = scaled(g.p0, g.handle, q, n, shift);
    else {
      let dx = Math.round((q.x - g.start.x) / n) * n;
      let dy = Math.round((q.y - g.start.y) / n) * n;
      if (shift) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      g.place = [g.p0[0] + dx, g.p0[1] + dy, g.p0[2], g.p0[3]];
    }
    return true;
  }

  end(): boolean {
    const g = this.drag;
    if (!g) return false;
    if (String(g.place) !== String(g.p0)) setPlace(g.id, g.place);
    this.drag = null;
    this.ready();
    return true;
  }
}
