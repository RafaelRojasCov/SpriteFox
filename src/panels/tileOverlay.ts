/**
 * Lo que el lienzo enseña de una capa de tiles (docs/tilemaps.md → Interfaz →
 * Lienzo): su cuadrícula, la celda bajo el puntero y el tile que el lápiz va a
 * poner. Todo se pinta en píxeles de dispositivo, encima del dibujo y de las
 * rejillas, que no se tocan. Aquí no hay estado de React: solo funciones.
 */
import { TILE_FLIP_D, TILE_FLIP_X, TILE_FLIP_Y, tileIndex, type TileRef } from "../engine/engine";
import type { Doc, ToolId } from "../state/store";
import { activeTileset, tileImage } from "../state/tiles";

type P = { x: number; y: number };

/** Herramientas que sirven en modo tiles; las demás no hacen nada ahí. */
export const TILE_TOOLS: ToolId[] = ["pencil", "eraser", "bucket", "pipette", "hand", "zoom"];

export const TILE_BLOCKED = "En modo tiles solo sirven el lápiz, el borrador, el bote y el cuentagotas. Pasa al modo píxeles para usar esta herramienta";

/** ¿Se trabaja por celdas? Modo tiles sobre una capa de tiles. */
export const cellMode = (tileMode: "pixels" | "tiles", d: Doc) => tileMode === "tiles" && !!activeTileset(d);

/** ¿Esta herramienta no hace nada ahora mismo (modo tiles sobre una capa de tiles)? */
export const tileBlocked = (tileMode: "pixels" | "tiles", d: Doc, tool: ToolId) => cellMode(tileMode, d) && !TILE_TOOLS.includes(tool);

/** Los píxeles de un tile con sus volteos, listos para pintar: primero la diagonal, luego H y luego V. */
const shown = new Map<string, HTMLCanvasElement | null>();
let shownFor = "";

export function flippedTile(d: Doc, tileset: number, ref: TileRef): HTMLCanvasElement | null {
  const key = `${d.id}:${d.meta.revision}`;
  if (shownFor !== key) {
    shown.clear();
    shownFor = key;
  }
  const k = `${tileset}:${ref >>> 0}`;
  if (shown.has(k)) return shown.get(k)!;
  const src = tileIndex(ref) > 0 ? tileImage(d, tileset, tileIndex(ref)) : null;
  let out: HTMLCanvasElement | null = null;
  if (src) {
    const { width: w, height: h } = src;
    const f = ref >>> 0;
    // Un tile que no es cuadrado no se voltea por la diagonal (el motor tampoco).
    const diag = (f & TILE_FLIP_D) !== 0 && w === h;
    const dst = new ImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sx = f & TILE_FLIP_X ? w - 1 - x : x;
        let sy = f & TILE_FLIP_Y ? h - 1 - y : y;
        if (diag) [sx, sy] = [sy, sx];
        const a = (sy * w + sx) * 4;
        dst.data.set(src.data.subarray(a, a + 4), (y * w + x) * 4);
      }
    }
    out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    out.getContext("2d")!.putImageData(dst, 0, 0);
  }
  shown.set(k, out);
  return out;
}

/** La celda (columna, fila) bajo un punto en píxeles finos del sprite. */
export function cellOf(d: Doc, q: P): { col: number; row: number } | null {
  const ts = activeTileset(d);
  if (!ts) return null;
  const sub = d.meta.subdivision;
  return { col: Math.floor(q.x / (ts.tile_w * sub)), row: Math.floor(q.y / (ts.tile_h * sub)) };
}

/** Lo que dice la barra de estado de la celda bajo el puntero. */
export function cellInfo(d: Doc, q: P): { col: number; row: number; tile: number | null; flips: string[] } | null {
  const ts = activeTileset(d);
  const c = cellOf(d, q);
  if (!ts || !c) return null;
  const ref = d.engine.tile_at(d.layer, d.frame, q.x, q.y);
  if (ref === undefined || ref === null) return null;
  const i = tileIndex(ref);
  const flips = [ref & TILE_FLIP_X && "H", ref & TILE_FLIP_Y && "V", ref & TILE_FLIP_D && "diagonal"].filter((s): s is string => !!s);
  // Con `base_index`, el primer tile que no es vacío lleva ese número.
  return { col: c.col, row: c.row, tile: i === 0 ? null : ts.base_index + i - 1, flips };
}

export interface TileGeom {
  /** Esquina del sprite (el del centro) y su tamaño en píxeles de dispositivo. */
  x0: number;
  y0: number;
  W: number;
  H: number;
  dpr: number;
  /** Tamaño del canvas, para no pintar fuera. */
  cvW: number;
  cvH: number;
  /** Esquina de cada copia del modo mosaico (la del centro incluida). */
  copies: readonly (readonly [number, number])[];
}

export interface TileColors {
  grid: string;
  cell: string;
  accent: string;
}

export interface TileState {
  mode: "pixels" | "tiles";
  tool: ToolId;
  tile: TileRef;
  /** El puntero, en píxeles finos (puede caer en una copia del mosaico). */
  hover: P | null;
  silhouette: boolean;
}

/** Cuadrícula de la capa de tiles y, en modo tiles, la celda bajo el puntero. */
export function paintTiles(ctx: CanvasRenderingContext2D, d: Doc, g: TileGeom, c: TileColors, s: TileState) {
  const ts = activeTileset(d);
  if (!ts || s.silhouette) return;
  const m = d.meta;
  const sub = m.subdivision;
  const cw = ts.tile_w * sub; // lado de la celda en píxeles finos
  const ch = ts.tile_h * sub;
  const fx = g.W / m.width; // píxeles de dispositivo por píxel fino
  const fy = g.H / m.height;
  const sx = cw * fx;
  const sy = ch * fy;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, g.cvW, g.cvH);
  ctx.clip();

  // Cuadrícula: desde el (0, 0), en cada copia del mosaico (las de los lados, más tenues).
  if (sx >= 3 * g.dpr && sy >= 3 * g.dpr) {
    ctx.lineWidth = Math.max(1, Math.round(1.5 * g.dpr));
    ctx.strokeStyle = c.grid;
    ctx.setLineDash([]);
    const cols = Math.ceil(m.width / cw);
    const rows = Math.ceil(m.height / ch);
    for (const [cx, cy] of g.copies) {
      ctx.globalAlpha = cx === g.x0 && cy === g.y0 ? 1 : 0.5;
      ctx.beginPath();
      const top = Math.max(0, cy);
      const bottom = Math.min(g.cvH, cy + g.H);
      const left = Math.max(0, cx);
      const right = Math.min(g.cvW, cx + g.W);
      const [i0, i1] = [Math.max(0, Math.floor(-cx / sx)), Math.min(cols, Math.ceil((g.cvW - cx) / sx))];
      for (let i = i0; i <= i1; i++) {
        const x = Math.round(cx + Math.min(i * cw, m.width) * fx);
        ctx.moveTo(x, top);
        ctx.lineTo(x, bottom);
      }
      const [j0, j1] = [Math.max(0, Math.floor(-cy / sy)), Math.min(rows, Math.ceil((g.cvH - cy) / sy))];
      for (let j = j0; j <= j1; j++) {
        const y = Math.round(cy + Math.min(j * ch, m.height) * fy);
        ctx.moveTo(left, y);
        ctx.lineTo(right, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Celda bajo el puntero (en cada copia, porque el lápiz pone el tile en todas).
  if (s.mode === "tiles" && s.hover && ["pencil", "eraser", "bucket", "pipette"].includes(s.tool)) {
    const w = m.width;
    const h = m.height;
    const q = { x: ((s.hover.x % w) + w) % w, y: ((s.hover.y % h) + h) % h };
    const cell = cellOf(d, q)!;
    const px = (cx: number, cy: number) => {
      const x0 = Math.round(cx + cell.col * cw * fx);
      const y0 = Math.round(cy + cell.row * ch * fy);
      return [x0, y0, Math.round(cx + Math.min((cell.col + 1) * cw, w) * fx) - x0, Math.round(cy + Math.min((cell.row + 1) * ch, h) * fy) - y0] as const;
    };
    const image = s.tool === "pencil" ? flippedTile(d, ts.id, s.tile) : null;
    for (const [cx, cy] of g.copies) {
      const [x, y, cellW, cellH] = px(cx, cy);
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx, cy, g.W, g.H);
      ctx.clip();
      if (image) {
        // El tile entero (aunque la última celda asome solo en parte).
        ctx.imageSmoothingEnabled = false;
        ctx.globalAlpha = 0.6;
        ctx.drawImage(image, x, y, Math.round(cw * fx), Math.round(ch * fy));
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = c.cell;
      if (s.tool !== "pipette") ctx.fillRect(x, y, cellW, cellH);
      const t = Math.max(2, Math.round(2 * g.dpr));
      ctx.lineWidth = t;
      ctx.strokeStyle = s.tool === "pipette" ? c.accent : c.grid;
      ctx.strokeRect(x + t / 2, y + t / 2, cellW - t, cellH - t);
      if (s.tool === "eraser") {
        // El borrador deja la celda vacía: una cruz.
        ctx.lineWidth = Math.max(1, Math.round(g.dpr));
        ctx.beginPath();
        ctx.moveTo(x + t, y + t);
        ctx.lineTo(x + cellW - t, y + cellH - t);
        ctx.moveTo(x + cellW - t, y + t);
        ctx.lineTo(x + t, y + cellH - t);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  ctx.restore();
}
