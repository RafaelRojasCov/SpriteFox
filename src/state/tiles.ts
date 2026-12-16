/**
 * Capas de tiles (ver docs/tilemaps.md): acciones para los botones y lo que
 * el trazo necesita saber. El motor hace el trabajo; aquí solo se le llama
 * sobre el documento activo y se refresca.
 */
import { TILE_FLIP_D, TILE_FLIP_X, TILE_FLIP_Y, TILE_INDEX, tileIndex, type TileRef, type TilesetMeta } from "../engine/engine";
import { activeDoc, patchDoc, run, useApp, type Doc } from "./store";

/** Lo que el motor quiere en los ajustes del trazo y del bote. */
export function tileSettings() {
  const { tileMode, tilePixelMode, tile } = useApp.getState();
  return { tile_mode: tileMode, tile_pixel_mode: tilePixelMode, tile: tile >>> 0 };
}

/** El tileset de la capa activa, si es de tiles. */
export function activeTileset(d: Doc | null = activeDoc()): TilesetMeta | null {
  const id = d?.meta.layers.find((l) => l.id === d.layer)?.tileset;
  return d?.meta.tilesets.find((t) => t.id === id) ?? null;
}

export const setTileMode = (tileMode: "pixels" | "tiles") => useApp.setState({ tileMode });
export const setTilePixelMode = (tilePixelMode: "auto" | "manual" | "stack") => useApp.setState({ tilePixelMode });
/** Elige el tile del lápiz (con sus volteos). */
export const chooseTile = (tile: TileRef) => useApp.setState({ tile: tile >>> 0 });

/**
 * Capa de tiles nueva encima de la activa, con un tileset nuevo de tiles de
 * w×h píxeles o con `tileset`. Con un tileset nuevo se le añade un tile vacío
 * y se elige: así el lápiz ya tiene un tile que poner y que pintar (en modo
 * manual, lo pintado sobre el tile 0 se descarta).
 */
export function addTilemapLayer(w: number, h: number, tileset?: number) {
  const d = activeDoc();
  if (!d) return;
  const id = run((x) => x.engine.layer_add_tilemap(x.layer, tileset, w, h));
  if (id === undefined) return;
  patchDoc(d.id, { layer: id });
  if (tileset !== undefined) return;
  const ts = activeTileset();
  const i = ts && run((x) => x.engine.tile_add(ts.id, 0));
  if (i) chooseTile(i);
}

export type PatternMirror = "none" | "x" | "y" | "xy";

/**
 * Cómo se puede partir un lienzo de w×h px en cols×rows celdas iguales
 * (cols y rows entre 1, 2, 3, 4, 6 y 8; no 1×1; ninguna más del doble que
 * la otra, para no ofrecer tiras). La recomendada, 2×2 si cabe, va primero;
 * el resto, de menos a más partes, hasta 6 en total: lo demás, con «Otra».
 */
export function patternDivisions(w: number, h: number): { cols: number; rows: number }[] {
  const steps = [1, 2, 3, 4, 6, 8];
  const out: { cols: number; rows: number }[] = [];
  for (const cols of steps) for (const rows of steps) {
    const even = Math.max(cols, rows) <= 2 * Math.min(cols, rows);
    if (cols * rows > 1 && even && w % cols === 0 && h % rows === 0) out.push({ cols, rows });
  }
  const rank = (d: { cols: number; rows: number }) => (d.cols === 2 && d.rows === 2 ? -1 : d.cols * d.rows);
  return out.sort((a, b) => rank(a) - rank(b) || b.cols - a.cols).slice(0, 6);
}

/**
 * Capa de tiles con un tileset nuevo de un solo tile vacío, repetido en
 * cols×rows celdas (con espejos si se piden). El tile 1 queda elegido en modo
 * píxeles manual: lo que se dibuje en una celda aparece en todas.
 */
export function addPatternLayer(cols: number, rows: number, mirror: PatternMirror) {
  const d = activeDoc();
  if (!d) return;
  // Las medidas del motor van en sub-píxeles.
  const [pw, ph] = [d.meta.width / d.meta.subdivision, d.meta.height / d.meta.subdivision];
  const [tw, th] = [Math.max(1, Math.ceil(pw / cols)), Math.max(1, Math.ceil(ph / rows))];
  const id = run((x) => x.engine.layer_add_pattern(x.layer, x.frame, tw, th, mirror));
  if (id === undefined) return;
  patchDoc(d.id, { layer: id });
  chooseTile(1);
  setTileMode("pixels");
  setTilePixelMode("manual");
}

/** La capa activa pasa a ser de tiles de w×h píxeles. */
export const toTilemap = (w: number, h: number) => run((d) => d.engine.layer_to_tilemap(d.layer, w, h));
/** La capa activa (de tiles) pasa a ser de imagen. */
export const toImageLayer = () => run((d) => d.engine.layer_to_image(d.layer));

export const addTileset = (name: string, w: number, h: number) => run((d) => d.engine.tileset_add(name, w, h));
export const setTileset = (id: number, props: { name?: string; base_index?: number }) => run((d) => d.engine.tileset_set(id, JSON.stringify(props)));
export const removeTileset = (id: number) => run((d) => d.engine.tileset_remove(id));

/** Sobre el tileset de la capa activa; sin él, no hace nada. */
function onTileset<T>(fn: (d: Doc, ts: number) => T): T | undefined {
  const ts = activeTileset();
  return ts ? run((d) => fn(d, ts.id)) : undefined;
}

/** Con qué número se enseña el tile `i`: el vacío no tiene; el 1 lleva el `base_index` del tileset. */
export const tileNumber = (ts: TilesetMeta, i: number) => (i === 0 ? null : ts.base_index + i - 1);

/** El número del tile elegido (sin volteos). */
const chosen = () => tileIndex(useApp.getState().tile);

/** Tile vacío nuevo detrás del elegido; pasa a ser el elegido. */
export function addTile() {
  const i = onTileset((d, ts) => d.engine.tile_add(ts, chosen()));
  if (i !== undefined) chooseTile(i);
}

export function duplicateTile() {
  const i = onTileset((d, ts) => d.engine.tile_duplicate(ts, chosen()));
  if (i !== undefined) chooseTile(i);
}

export function removeTile() {
  const i = chosen();
  // El motor no devuelve nada: `true` dice que ha ido bien.
  if (onTileset((d, ts) => (d.engine.tile_remove(ts, i), true))) chooseTile(Math.max(1, i - 1));
}

/** Lleva el tile `from` al puesto `to` (contado sin él); el elegido sigue siendo el mismo tile, con sus volteos. */
export function moveTile(from: number, to: number) {
  if (from === to || !onTileset((d, ts) => (d.engine.tile_move(ts, from, to), true))) return;
  const r = useApp.getState().tile;
  const i = tileIndex(r);
  const rest = i > from ? i - 1 : i;
  const now = i === from ? to : rest >= to ? rest + 1 : rest;
  if (now !== i) chooseTile(((r & ~TILE_INDEX) | now) >>> 0);
}

/**
 * Que el tile elegido exista siempre en el tileset de la capa activa. Al pasar
 * a otro tileset (otra capa, otro documento) se elige el 1, o el 0 si no hay
 * más; si el elegido deja de existir (borrarlo, deshacer…), lo mismo. Pasar
 * por una capa normal y volver no lo cambia.
 */
let shownTileset = "";
useApp.subscribe((s) => {
  const d = activeDoc(s);
  const ts = activeTileset(d);
  if (!d || !ts) return;
  const key = `${d.id}:${ts.id}`;
  const fresh = key !== shownTileset;
  shownTileset = key;
  if (fresh || tileIndex(s.tile) >= ts.count) {
    const want = ts.count > 1 ? 1 : 0;
    if (s.tile !== want) chooseTile(want);
  }
});

/**
 * Borra los tiles sin usar; devuelve cuántos. Los de detrás se renumeran: el
 * elegido, si sigue, se busca por su dibujo para que siga siendo el mismo.
 */
export function removeUnusedTiles() {
  const d = activeDoc();
  const r = useApp.getState().tile;
  const ts = activeTileset(d);
  const was = d && ts && tileIndex(r) > 0 ? tileImage(d, ts.id, tileIndex(r)) : null;
  const n = onTileset((x, id) => x.engine.tiles_remove_unused(id));
  const now = activeDoc();
  const after = activeTileset(now);
  if (!n || !was || !now || !after) return n;
  const same = (img: ImageData | null) => !!img && img.data.every((v, k) => v === was.data[k]);
  for (let j = 1; j < after.count; j++) {
    if (same(tileImage(now, after.id, j))) {
      chooseTile(((r & ~TILE_INDEX) | j) >>> 0);
      break;
    }
  }
  return n;
}

/**
 * Cuentagotas en modo tiles: elige el tile (con volteos) de la celda bajo
 * (x, y) en píxeles finos. false si la capa activa no es de tiles o (x, y)
 * cae fuera de su cuadrícula.
 */
export function pickTile(x: number, y: number): boolean {
  const d = activeDoc();
  const r = d?.engine.tile_at(d.layer, d.frame, x, y);
  if (r === undefined || r === null) return false;
  chooseTile(r);
  return true;
}

/** Los píxeles RGBA de un tile, en resolución fina. */
export function tileImage(d: Doc, tileset: number, index: number): ImageData | null {
  const t = d.engine.tile_image(tileset, index);
  if (!t) return null;
  const img = new ImageData(new Uint8ClampedArray(t.data), t.width, t.height);
  t.free();
  return img;
}

/** Todos los tiles en una fila, el vacío el primero. */
export function tilesetImage(d: Doc, tileset: number): ImageData | null {
  const t = d.engine.tileset_image(tileset);
  if (!t) return null;
  const img = new ImageData(new Uint8ClampedArray(t.data), t.width, t.height);
  t.free();
  return img;
}

/* ───────────── Volteos del tile elegido ───────────── */

/** Dónde se lee en el tile el píxel (x, y) de la celda: como el motor. */
export function tileSource(f: number, x: number, y: number, w: number, h: number): [number, number] {
  if (f & TILE_FLIP_Y) y = h - 1 - y;
  if (f & TILE_FLIP_X) x = w - 1 - x;
  return f & TILE_FLIP_D ? [y, x] : [x, y];
}

const FLIPS = [0, TILE_FLIP_X, TILE_FLIP_Y, TILE_FLIP_X | TILE_FLIP_Y, TILE_FLIP_D, TILE_FLIP_D | TILE_FLIP_X, TILE_FLIP_D | TILE_FLIP_Y, TILE_FLIP_D | TILE_FLIP_X | TILE_FLIP_Y].map((f) => f >>> 0);

/**
 * El TileRef que enseña lo mismo que `r` después de voltearlo («x», «y»),
 * girarlo un cuarto («cw», «ccw») o trasponerlo («d»). Girar y trasponer solo
 * valen en tiles cuadrados: si no, `r` se queda.
 */
export function transformTile(r: TileRef, op: "x" | "y" | "d" | "cw" | "ccw", square: boolean): TileRef {
  if (!square && op !== "x" && op !== "y") return r >>> 0;
  const n = 3;
  // De dónde sale cada píxel de lo nuevo en lo que se veía antes.
  const outer = (x: number, y: number): [number, number] =>
    op === "x" ? [n - 1 - x, y] : op === "y" ? [x, n - 1 - y] : op === "d" ? [y, x] : op === "cw" ? [y, n - 1 - x] : [n - 1 - y, x];
  const flags = (r & ~TILE_INDEX) >>> 0;
  const want = (x: number, y: number) => tileSource(flags, ...outer(x, y), n, n).join();
  const f = FLIPS.find((f) => [...Array(n * n).keys()].every((i) => tileSource(f, i % n, Math.floor(i / n), n, n).join() === want(i % n, Math.floor(i / n))));
  return ((r & TILE_INDEX) | (f ?? flags)) >>> 0;
}

/** Voltea o gira el tile elegido, en un tileset cuadrado o no. */
export function transformChosenTile(op: "x" | "y" | "d" | "cw" | "ccw") {
  const ts = activeTileset();
  const square = !ts || ts.tile_w === ts.tile_h;
  chooseTile(transformTile(useApp.getState().tile, op, square));
}
