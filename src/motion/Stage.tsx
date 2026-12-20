/**
 * El escenario: el sprite animado (sus frames siguen corriendo) moviéndose con
 * el movimiento, sobre el suelo y con su trayectoria dibujada.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { framePixels } from "../engine/engine";
import type { Doc } from "../state/store";
import { poseAt, type Motion } from "./curves";

/** Cuántos puntos tiene la trayectoria. */
const PATH_STEPS = 96;

/** Lo que mide el sprite y dónde está el pivote, en píxeles del sprite. */
export function spriteBox(doc: Doc, m: Motion) {
  const sub = doc.meta.subdivision;
  const w = doc.meta.width / sub;
  const h = doc.meta.height / sub;
  return { w, h, px: m.pivot[0] * w, py: m.pivot[1] * h };
}

export function Stage({ doc, motion, bounds, t, frame }: { doc: Doc; motion: Motion; bounds: Motion; t: number; frame: number }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 240, h: 180 });
  const sprite = useRef<{ key: string; img: HTMLCanvasElement } | null>(null);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.max(80, Math.floor(e.contentRect.width)), h: Math.max(60, Math.floor(e.contentRect.height)) }));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);

  const sb = spriteBox(doc, motion);

  // La zona que recorre (con el movimiento guardado: no baila mientras se arrastra) fija el zoom.
  const world = useMemo(() => {
    const b = spriteBox(doc, bounds);
    let [x0, y0, x1, y1] = [0, 0, b.w, b.h];
    for (let i = 0; i <= PATH_STEPS; i++) {
      const p = poseAt(bounds, (bounds.duration * i) / PATH_STEPS);
      const corners = [[0, 0], [b.w, 0], [0, b.h], [b.w, b.h]].map(([cx, cy]) => {
        const [qx, qy] = [(cx - b.px) * p.sx, (cy - b.py) * p.sy];
        const a = (p.rotation * Math.PI) / 180;
        return [b.px + qx * Math.cos(a) - qy * Math.sin(a) + p.x, b.py + qx * Math.sin(a) + qy * Math.cos(a) - p.y];
      });
      for (const [cx, cy] of corners) [x0, y0, x1, y1] = [Math.min(x0, cx), Math.min(y0, cy), Math.max(x1, cx), Math.max(y1, cy)];
    }
    return { x0, y0, x1, y1 };
  }, [doc.meta.width, doc.meta.height, doc.meta.subdivision, bounds]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const c = canvas.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = size.w * dpr;
    c.height = size.h * dpr;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const css = getComputedStyle(c);
    const muted = css.getPropertyValue("--px-text-muted").trim() || "#999";
    const ok = css.getPropertyValue("--px-success").trim() || "#4c8";

    const margin = 14;
    const ww = world.x1 - world.x0;
    const wh = world.y1 - world.y0;
    const k = Math.max(1, Math.min(16, Math.floor(Math.min((size.w - 2 * margin) / ww, (size.h - 2 * margin) / wh))));
    // El mundo, centrado; el sprite en reposo está en (0, 0).
    const ox = Math.round((size.w - ww * k) / 2 - world.x0 * k);
    const oy = Math.round((size.h - wh * k) / 2 - world.y0 * k);

    // El suelo: la base del sprite en reposo.
    g.strokeStyle = muted;
    g.globalAlpha = 0.6;
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(0, oy + sb.h * k + 0.5);
    g.lineTo(size.w, oy + sb.h * k + 0.5);
    g.stroke();
    g.setLineDash([]);

    // La trayectoria del pivote.
    g.strokeStyle = ok;
    g.globalAlpha = 0.9;
    g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i <= PATH_STEPS; i++) {
      const p = poseAt(motion, (motion.duration * i) / PATH_STEPS);
      const [x, y] = [ox + (sb.px + p.x) * k, oy + (sb.py - p.y) * k];
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();

    // El sprite, con el frame que toca.
    const key = `${doc.id}:${doc.meta.revision}:${frame}`;
    if (sprite.current?.key !== key) {
      const px = framePixels(doc.engine, frame);
      // El motor ya cambió de tamaño (por ejemplo, al convertir en frames) y la interfaz aún no: se pinta en cuanto se ponga al día.
      if (px.length !== doc.meta.width * doc.meta.height * 4) return;
      const off = document.createElement("canvas");
      off.width = doc.meta.width;
      off.height = doc.meta.height;
      off.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(px), doc.meta.width, doc.meta.height), 0, 0);
      sprite.current = { key, img: off };
    }
    const p = poseAt(motion, t);
    g.save();
    g.globalAlpha = Math.max(0, Math.min(1, p.opacity));
    g.translate(ox + (sb.px + p.x) * k, oy + (sb.py - p.y) * k);
    g.rotate((p.rotation * Math.PI) / 180);
    g.scale(p.sx, p.sy);
    g.imageSmoothingEnabled = false;
    g.drawImage(sprite.current.img, -sb.px * k, -sb.py * k, sb.w * k, sb.h * k);
    g.restore();

    // El pivote.
    g.globalAlpha = 1;
    g.strokeStyle = css.getPropertyValue("--px-danger").trim() || "#e55";
    g.lineWidth = 1;
    const [cx, cy] = [ox + (sb.px + p.x) * k, oy + (sb.py - p.y) * k];
    g.beginPath();
    g.moveTo(cx - 4, cy);
    g.lineTo(cx + 5, cy);
    g.moveTo(cx, cy - 4);
    g.lineTo(cx, cy + 5);
    g.stroke();
  }, [size, motion, t, frame, world, sb.w, sb.h, sb.px, sb.py, doc.meta.revision, doc.engine, doc.id, doc.meta.width, doc.meta.height]);

  return (
    <div ref={box} className="h-full min-h-0 w-full overflow-hidden rounded-sm bg-canvas-backdrop">
      <canvas ref={canvas} role="img" aria-label="Escenario: el sprite moviéndose" style={{ width: size.w, height: size.h }} className="block" />
    </div>
  );
}
