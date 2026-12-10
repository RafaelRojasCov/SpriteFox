import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";

/**
 * Lienzo de demostración con los tres niveles de rejilla y el pincel
 * píxel / sub-píxel. En la app real esto lo hace el renderer WebGL2 con el
 * motor wasm; aquí es Canvas2D para probar el diseño y la interacción.
 *
 * Modelo: el documento guarda la resolución fina (sub-píxeles). Un "píxel"
 * agrupa `sub`×`sub` sub-píxeles. Con sub = 1 no hay subdivisión.
 *
 *   cuadrícula       cada `grid` píxeles, línea continua             (--px-grid)
 *   rejilla de píxel cada píxel, línea continua suave                (--px-pixel-grid)
 *   subcuadrícula    cada sub-píxel, punteada y semitransparente     (--px-subpixel-grid)
 *
 * Cambiar `sub` remuestrea el dibujo (no lo borra): subir a un múltiplo es
 * exacto; bajar toma el color más frecuente de cada bloque (empate: el de
 * arriba a la izquierda), como describe architecture.md.
 */
export interface GridSettings {
  grid: number;           // tamaño de celda en píxeles (8, 16, 32…)
  showGrid: boolean;
  showPixelGrid: boolean;
  sub: 1 | 2 | 3 | 4;     // sub-píxeles por lado de cada píxel
  showSubGrid: boolean;
}

export type BrushUnit = "pixel" | "subpixel";

/** Sub-píxel mínimo en pantalla para dibujar la subcuadrícula. */
export const SUBGRID_MIN_CELL = 6;
export const LOGICAL = 16;

export interface Snapshot { img: ImageData; sub: number }
export interface PixelCanvasHandle {
  /** Píxeles cuyo bloque de sub-píxeles no es de un solo color. */
  detailCount: () => number;
  snapshot: () => Snapshot;
  /** Vuelve a un estado guardado; el padre debe poner `sub` = snapshot.sub. */
  restore: (s: Snapshot) => void;
}

/** Sprite propio de 16×16: una maceta con un brote. */
const SPRITE = [
  "................",
  ".......gg.......",
  "......gGGg......",
  ".....gGggG......",
  "......gGg..gg...",
  ".......g..gGGg..",
  ".......g.gGggg..",
  ".......gg.ggg...",
  "........g.......",
  "....rrrrrrrr....",
  "....RRRRRRRR....",
  ".....rrrrrr.....",
  ".....rRRRRr.....",
  ".....rRRRRr.....",
  "......rrrr......",
  "................",
];
const COLORS: Record<string, string> = { g: "#2f7d46", G: "#6fcf6a", r: "#7a3b22", R: "#c4693a" };
/** Sub-píxeles con detalle fino (a 2×2), para que se vea qué permite la subcuadrícula. */
const FINE: [number, number, string][] = [
  [15, 4, "#d9f7c8"], [21, 11, "#d9f7c8"], [10, 21, "#e89a6a"], [11, 21, "#e89a6a"], [10, 24, "#e89a6a"],
];

function cssVar(el: Element, name: string) {
  return getComputedStyle(el).getPropertyValue(name).trim();
}

function initialImage(sub: number): ImageData {
  const res = LOGICAL * sub;
  const cv = document.createElement("canvas");
  cv.width = cv.height = res;
  const ctx = cv.getContext("2d")!;
  SPRITE.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (!COLORS[ch]) return;
      ctx.fillStyle = COLORS[ch];
      ctx.fillRect(x * sub, y * sub, sub, sub);
    }),
  );
  if (sub === 2) FINE.forEach(([x, y, c]) => { ctx.fillStyle = c; ctx.fillRect(x, y, 1, 1); });
  return ctx.getImageData(0, 0, res, res);
}

/** Remuestrea de `from` a `to` sub-píxeles por lado, por mayoría en cada región. */
function resample(src: ImageData, from: number, to: number): ImageData {
  const res = LOGICAL * to;
  const out = new ImageData(res, res);
  const sw = src.width;
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const px = Math.floor(x / to), sx = x % to, py = Math.floor(y / to), sy = y % to;
      const x0 = px * from + Math.floor((sx * from) / to), x1 = px * from + Math.max(Math.floor((sx * from) / to) + 1, Math.ceil(((sx + 1) * from) / to));
      const y0 = py * from + Math.floor((sy * from) / to), y1 = py * from + Math.max(Math.floor((sy * from) / to) + 1, Math.ceil(((sy + 1) * from) / to));
      const counts = new Map<number, number>();
      let best = -1, bestN = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const i = (yy * sw + xx) * 4;
        const key = ((src.data[i] << 24) | (src.data[i + 1] << 16) | (src.data[i + 2] << 8) | src.data[i + 3]) >>> 0;
        const n = (counts.get(key) ?? 0) + 1;
        counts.set(key, n);
        if (n > bestN) { bestN = n; best = (yy * sw + xx) * 4; }
      }
      out.data.set(src.data.subarray(best, best + 4), (y * res + x) * 4);
    }
  }
  return out;
}

function countDetail(src: ImageData, sub: number): number {
  if (sub === 1) return 0;
  let n = 0;
  for (let py = 0; py < LOGICAL; py++) for (let px = 0; px < LOGICAL; px++) {
    const first = ((py * sub) * src.width + px * sub) * 4;
    outer: for (let y = 0; y < sub; y++) for (let x = 0; x < sub; x++) {
      const i = ((py * sub + y) * src.width + px * sub + x) * 4;
      for (let c = 0; c < 4; c++) if (src.data[i + c] !== src.data[first + c]) { n++; break outer; }
    }
  }
  return n;
}

export const PixelCanvas = forwardRef<PixelCanvasHandle, {
  zoom: number;            // píxeles de pantalla (CSS) por píxel
  settings: GridSettings;
  unit: BrushUnit;
  color: string;           // clic izquierdo
  bgColor: string;         // clic derecho
  label?: string;
  onHover?: (p: { x: number; y: number } | null) => void; // en sub-píxeles
}>(function PixelCanvas({ zoom, settings, unit, color, bgColor, label = "Lienzo", onHover }, ref) {
  const { sub } = settings;
  const res = LOGICAL * sub;              // resolución real del documento
  const size = LOGICAL * zoom;            // tamaño en CSS px
  const docRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const data = useRef<Snapshot | null>(null);
  const pending = useRef<Snapshot | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const painting = useRef<null | "fg" | "bg">(null);
  /* Pincel en sub-píxeles sin subdivisión es lo mismo que en píxeles. */
  const n = unit === "pixel" ? sub : 1;

  useImperativeHandle(ref, () => ({
    detailCount: () => (data.current ? countDetail(data.current.img, data.current.sub) : 0),
    snapshot: () => {
      const s = data.current!;
      return { img: new ImageData(new Uint8ClampedArray(s.img.data), s.img.width, s.img.height), sub: s.sub };
    },
    restore: (s) => { pending.current = s; },
  }), []);

  /* Al cambiar la subdivisión, el <canvas> se vacía (cambia su tamaño): se repinta remuestreado. */
  useEffect(() => {
    const ctx = docRef.current?.getContext("2d");
    if (!ctx) return;
    let next: ImageData;
    if (pending.current && pending.current.sub === sub) next = pending.current.img;
    else if (!data.current) next = initialImage(sub);
    else if (data.current.sub === sub) next = data.current.img;
    else next = resample(data.current.img, data.current.sub, sub);
    pending.current = null;
    ctx.putImageData(next, 0, 0);
    data.current = { img: next, sub };
  }, [sub]);

  /* Superposiciones a resolución de pantalla: líneas nítidas en Retina. */
  const drawOverlay = useCallback(() => {
    const cv = overlayRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(size * dpr);
    cv.height = Math.round(size * dpr);
    const ctx = cv.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const half = 0.5 / dpr;               // centra la línea de 1 px físico
    const line = (pos: number, vertical: boolean) => {
      ctx.beginPath();
      if (vertical) { ctx.moveTo(pos + half, 0); ctx.lineTo(pos + half, size); }
      else { ctx.moveTo(0, pos + half); ctx.lineTo(size, pos + half); }
      ctx.stroke();
    };
    ctx.lineWidth = 1 / dpr;

    const subCell = zoom / sub;
    if (sub > 1 && settings.showSubGrid && subCell >= SUBGRID_MIN_CELL) {
      ctx.strokeStyle = cssVar(cv, "--px-subpixel-grid");
      ctx.setLineDash([2, 2]);
      for (let i = 1; i < res; i++) {
        if (i % sub === 0) continue;      // esas las dibuja la rejilla de píxel
        line(i * subCell, true);
        line(i * subCell, false);
      }
      ctx.setLineDash([]);
    }
    if (settings.showPixelGrid && zoom >= 4) {
      ctx.strokeStyle = cssVar(cv, "--px-pixel-grid");
      for (let i = 1; i < LOGICAL; i++) {
        if (settings.showGrid && i % settings.grid === 0) continue;
        line(i * zoom, true);
        line(i * zoom, false);
      }
    }
    if (settings.showGrid) {
      ctx.strokeStyle = cssVar(cv, "--px-grid");
      for (let i = settings.grid; i < LOGICAL; i += settings.grid) {
        line(i * zoom, true);
        line(i * zoom, false);
      }
    }
    /* Vista previa del pincel: contorno negro + blanco, visible sobre cualquier color. */
    if (hover) {
      const cell = n * subCell;
      const x = Math.floor(hover.x / n) * n * subCell;
      const y = Math.floor(hover.y / n) * n * subCell;
      ctx.strokeStyle = "#000";
      ctx.strokeRect(x + half, y + half, cell, cell);
      ctx.strokeStyle = "#fff";
      ctx.strokeRect(x + half + 1 / dpr, y + half + 1 / dpr, cell - 2 / dpr, cell - 2 / dpr);
    }
  }, [size, zoom, sub, res, settings, hover, n]);

  useEffect(() => {
    drawOverlay();
    const mo = new MutationObserver(drawOverlay); // el tema cambia los colores
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, [drawOverlay]);

  const toSub = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * res);
    const y = Math.floor(((e.clientY - r.top) / r.height) * res);
    return x >= 0 && y >= 0 && x < res && y < res ? { x, y } : null;
  };

  const dab = (ctx: CanvasRenderingContext2D, p: { x: number; y: number }) =>
    ctx.fillRect(Math.floor(p.x / n) * n, Math.floor(p.y / n) * n, n, n);

  /** Pinta de `from` a `to` sin huecos (Bresenham en unidades del pincel). */
  const stroke = (from: { x: number; y: number } | null, to: { x: number; y: number }) => {
    const ctx = docRef.current?.getContext("2d");
    if (!ctx || !painting.current) return;
    ctx.fillStyle = painting.current === "bg" ? bgColor : color;
    if (!from) { dab(ctx, to); }
    else {
      let x0 = Math.floor(from.x / n), y0 = Math.floor(from.y / n);
      const x1 = Math.floor(to.x / n), y1 = Math.floor(to.y / n);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (;;) {
        ctx.fillRect(x0 * n, y0 * n, n, n);
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 >= dy) { err += dy; x0 += sx; }
        if (e2 <= dx) { err += dx; y0 += sy; }
      }
    }
    data.current = { img: ctx.getImageData(0, 0, res, res), sub };
  };

  return (
    <div
      className="relative touch-none"
      style={{
        width: size,
        height: size,
        /* Damero fijo de 8 px de pantalla. Con la subcuadrícula visible se suaviza
           para que sus cuadros no compitan con las líneas punteadas. */
        background:
          (settings.showSubGrid && sub > 1 && zoom / sub >= SUBGRID_MIN_CELL
            ? "linear-gradient(color-mix(in srgb, var(--color-checker-a) 55%, transparent) 0 0), "
            : "") +
          "repeating-conic-gradient(var(--color-checker-a) 0 25%, var(--color-checker-b) 0 50%) 0 0 / 16px 16px",
        cursor: "crosshair",
      }}
      onPointerDown={(e) => {
        const p = toSub(e);
        if (!p) return;
        painting.current = e.button === 2 ? "bg" : "fg";
        e.currentTarget.setPointerCapture(e.pointerId);
        stroke(null, p);
        last.current = p;
      }}
      onPointerMove={(e) => {
        const p = toSub(e);
        setHover(p);
        onHover?.(p);
        if (painting.current && p) { stroke(last.current, p); last.current = p; }
      }}
      onPointerUp={() => { painting.current = null; last.current = null; }}
      onPointerLeave={() => { setHover(null); onHover?.(null); }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas
        ref={docRef}
        width={res}
        height={res}
        role="img"
        aria-label={`${label}: ${LOGICAL}×${LOGICAL} píxeles${sub > 1 ? `, cada uno dividido en ${sub}×${sub}` : ""}`}
        className="absolute inset-0 size-full"
        style={{ imageRendering: "pixelated" }}
      />
      <canvas ref={overlayRef} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
    </div>
  );
});
