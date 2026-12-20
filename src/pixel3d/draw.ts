/** Dibujo sobre una vista: RGBA, fila a fila. Puro, sin interfaz. */

export type Rgba = [number, number, number, number];
export type Cell = [number, number];

/** Las celdas de una recta entre dos celdas (Bresenham), extremos incluidos. */
export function lineCells(a: Cell, b: Cell): Cell[] {
  let [x, y] = a;
  const dx = Math.abs(b[0] - a[0]);
  const dy = -Math.abs(b[1] - a[1]);
  const sx = a[0] < b[0] ? 1 : -1;
  const sy = a[1] < b[1] ? 1 : -1;
  let err = dx + dy;
  const out: Cell[] = [[x, y]];
  while (x !== b[0] || y !== b[1]) {
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
    out.push([x, y]);
  }
  return out;
}

/** Las celdas del rectángulo entre dos esquinas, lleno o solo el borde. */
export function rectCells(a: Cell, b: Cell, filled: boolean): Cell[] {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const out: Cell[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (filled || x === x0 || x === x1 || y === y0 || y === y1) out.push([x, y]);
    }
  }
  return out;
}

export const hexToRgba = (hex: string): Rgba => {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
};

export const rgbaToHex = (c: ArrayLike<number>) => `#${[c[0], c[1], c[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/**
 * Pone un color en una celda. Con `colorOnly` solo cambia el color de lo que ya está
 * dibujado y deja el alfa: la forma del bloque no se toca. Devuelve si cambió algo.
 */
export function paint(buf: Uint8ClampedArray, w: number, h: number, [x, y]: Cell, c: Rgba, colorOnly: boolean): boolean {
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  const i = (y * w + x) * 4;
  if (colorOnly) {
    if (buf[i + 3] === 0) return false;
    const same = buf[i] === c[0] && buf[i + 1] === c[1] && buf[i + 2] === c[2];
    buf[i] = c[0]; buf[i + 1] = c[1]; buf[i + 2] = c[2];
    return !same;
  }
  const same = buf[i] === c[0] && buf[i + 1] === c[1] && buf[i + 2] === c[2] && buf[i + 3] === c[3];
  buf.set(c, i);
  return !same;
}

/** Borra una celda (la deja transparente). */
export function erase(buf: Uint8ClampedArray, w: number, h: number, [x, y]: Cell): boolean {
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  const i = (y * w + x) * 4;
  const had = buf[i + 3] !== 0 || buf[i] + buf[i + 1] + buf[i + 2] !== 0;
  buf.fill(0, i, i + 4);
  return had;
}

/** Lo que hay en una celda. */
export function pick(buf: Uint8ClampedArray, w: number, h: number, [x, y]: Cell): Rgba | null {
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const i = (y * w + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

/** Bote: cambia la zona del mismo color que la celda. Con `colorOnly`, solo lo ya dibujado. */
export function floodFill(buf: Uint8ClampedArray, w: number, h: number, [sx, sy]: Cell, c: Rgba, colorOnly: boolean): boolean {
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
  const at = (x: number, y: number) => (y * w + x) * 4;
  const target = buf.slice(at(sx, sy), at(sx, sy) + 4);
  if (colorOnly && target[3] === 0) return false;
  const same = (i: number) => buf[i] === target[0] && buf[i + 1] === target[1] && buf[i + 2] === target[2] && buf[i + 3] === target[3];
  const fill = colorOnly ? [c[0], c[1], c[2], target[3]] : c;
  if (fill.every((v, k) => v === target[k])) return false;
  const stack: Cell[] = [[sx, sy]];
  const seen = new Uint8Array(w * h);
  while (stack.length) {
    const [x, y] = stack.pop()!;
    if (x < 0 || y < 0 || x >= w || y >= h || seen[y * w + x]) continue;
    seen[y * w + x] = 1;
    if (!same(at(x, y))) continue;
    buf.set(fill, at(x, y));
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return true;
}
