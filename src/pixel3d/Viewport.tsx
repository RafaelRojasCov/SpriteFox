/** La vista 3D: arrastrar para girar, rueda para acercar, sol arrastrable. */
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { Voxel } from "../engine/pkg/spritefox_wasm";
import { setP3, useP3, type Session } from "./model";

/** Las opciones de imagen que entiende el motor, con lo que se ve en pantalla. */
export function renderOptions(s: Session, forOutput: boolean): string {
  const v = s.voxel;
  const diag = Math.hypot(v.width(), v.height(), v.depth());
  const scale = s.exact ? 1 : (s.size / diag) * s.zoom;
  const hover = !forOutput && s.hover ? [s.hover.face, s.hover.col, s.hover.row] : null;
  return JSON.stringify({
    width: s.size,
    height: s.size,
    yaw: s.yaw,
    pitch: s.pitch,
    roll: 0,
    scale,
    light: s.lightOn ? { azimuth: s.sunAzimuth, elevation: s.sunElevation, ambient: s.ambient / 100, intensity: s.intensity / 100, steps: s.steps, dither: s.dither } : null,
    outline: { kind: s.outline, color: s.outlineColor, amount: 0.45 },
    highlight: hover,
    colors: s.colors > 1 ? s.colors : undefined,
  });
}

export const render = (s: Session, forOutput: boolean) => s.voxel.render(renderOptions(s, forOutput));

/** Los datos de una imagen de salida o de la vista previa. */
export function toImageData(data: Uint8Array, size: number) {
  return new ImageData(new Uint8ClampedArray(data), size, size);
}

export function Viewport({ s }: { s: Session }) {
  const rev = useP3((x) => x.rev);
  const hoverRev = useP3((x) => x.hoverRev);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef(0);
  const drag = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const c = canvas.current;
      if (!c) return;
      try {
        c.getContext("2d")!.putImageData(toImageData(render(s, false), s.size), 0, 0);
        c.dataset.rendered = String(Number(c.dataset.rendered ?? 0) + 1);
      } catch {
        /* Sin celdas no hay nada que dibujar. */
        c.getContext("2d")!.clearRect(0, 0, s.size, s.size);
      }
    });
    return () => cancelAnimationFrame(frame.current);
  }, [s, rev, hoverRev]);

  // Girar solo.
  useEffect(() => {
    if (!s.spin) return;
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      s.yaw = (s.yaw + ((t - last) / 1000) * 45) % 360;
      last = t;
      setP3({});
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [s, s.spin]);

  const onDown = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    setP3({ yaw: (s.yaw + (e.clientX - d.x) * 0.7) % 360, pitch: Math.max(-90, Math.min(90, s.pitch + (e.clientY - d.y) * 0.7)) });
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onKey = (e: KeyboardEvent) => {
    const k = e.key;
    if (k === "ArrowLeft") setP3({ yaw: (s.yaw - 5) % 360 });
    else if (k === "ArrowRight") setP3({ yaw: (s.yaw + 5) % 360 });
    else if (k === "ArrowUp") setP3({ pitch: Math.max(-90, s.pitch - 5) });
    else if (k === "ArrowDown") setP3({ pitch: Math.min(90, s.pitch + 5) });
    else if (k === "+" || k === "=") setP3({ zoom: Math.min(4, s.zoom * 1.1) });
    else if (k === "-") setP3({ zoom: Math.max(0.25, s.zoom / 1.1) });
    else return;
    e.preventDefault();
  };

  return (
    <canvas
      ref={canvas}
      width={s.size}
      height={s.size}
      tabIndex={0}
      role="application"
      aria-label="Vista 3D. Arrastra o usa las flechas para girar; más y menos para acercar."
      data-testid="p3-3d"
      className="aspect-square w-full max-w-[300px] cursor-grab touch-none rounded-sm bg-surface outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--px-focus) active:cursor-grabbing"
      style={{ imageRendering: "pixelated", backgroundImage: "repeating-conic-gradient(var(--px-checker-a) 0% 25%, var(--px-checker-b) 0% 50%)", backgroundSize: "16px 16px" }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onWheel={(e) => setP3({ zoom: Math.max(0.25, Math.min(4, s.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))) })}
      onKeyDown={onKey}
    />
  );
}

/** El disco del sol: dónde está la luz vista desde el frente. */
export function SunPad({ s }: { s: Session }) {
  const el = (s.sunElevation * Math.PI) / 180;
  const az = (s.sunAzimuth * Math.PI) / 180;
  const px = Math.sin(az) * Math.cos(el);
  const py = -Math.sin(el);
  const size = 72;
  const set = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    let x = ((e.clientX - r.left) / r.width) * 2 - 1;
    let y = ((e.clientY - r.top) / r.height) * 2 - 1;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    const elevation = Math.asin(Math.max(-0.35, Math.min(1, -y)));
    const c = Math.cos(elevation);
    const azimuth = c < 1e-3 ? 0 : Math.asin(Math.max(-1, Math.min(1, x / c)));
    setP3({ sunAzimuth: Math.round((azimuth * 180) / Math.PI), sunElevation: Math.round((elevation * 180) / Math.PI) });
  };
  const key = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
    if (!d) return;
    e.preventDefault();
    setP3({ sunAzimuth: Math.max(-89, Math.min(89, s.sunAzimuth + d[0])), sunElevation: Math.max(-20, Math.min(90, s.sunElevation + d[1])) });
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="Sol"
      aria-valuetext={`Desde ${s.sunAzimuth}° a los lados y ${s.sunElevation}° de altura`}
      aria-valuenow={s.sunElevation}
      aria-valuemin={-20}
      aria-valuemax={90}
      data-testid="p3-sun"
      className="relative shrink-0 cursor-pointer touch-none rounded-pill bg-bg ring-1 ring-border-input outline-offset-2 focus-visible:outline-2 focus-visible:outline-(--px-focus)"
      style={{ width: size, height: size }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); set(e); }}
      onPointerMove={(e) => e.buttons === 1 && set(e)}
      onKeyDown={key}
    >
      <span aria-hidden className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-pill bg-accent ring-2 ring-surface" style={{ left: `${(px * 0.5 + 0.5) * 100}%`, top: `${(py * 0.5 + 0.5) * 100}%` }} />
    </div>
  );
}

export type { Voxel };
