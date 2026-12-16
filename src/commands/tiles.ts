/**
 * Comandos de las capas de tiles (ver docs/tilemaps.md). Van en el registro
 * con los demás; aquí solo se definen.
 */
import { tileIndex } from "../engine/engine";
import { activeDoc, say, useApp } from "../state/store";
import { activeTileset, addTile, duplicateTile, removeTile, removeUnusedTiles, setTileMode, toImageLayer, transformChosenTile } from "../state/tiles";
import type { Command } from "./registry";

const set = useApp.setState;
const hasDoc = () => !!activeDoc();
const tilemap = () => !!activeTileset();
/** Girar y voltear por la diagonal solo valen con tiles cuadrados. */
const square = () => {
  const t = activeTileset();
  return !!t && t.tile_w === t.tile_h;
};
/** Hay un tile elegido que no es el vacío. */
const realTile = () => {
  const t = activeTileset();
  const i = tileIndex(useApp.getState().tile);
  return !!t && i >= 1 && i < t.count;
};
/** La capa activa es de imagen y no es el fondo: se puede convertir en capa de tiles. */
const imageLayer = () => {
  const d = activeDoc();
  const l = d?.meta.layers.find((x) => x.id === d.layer);
  return !!l && l.kind === "image" && !l.is_background;
};

const ON_TILES = "elige antes una capa de tiles";
const ON_TILE = "elige un tile que no sea el vacío";
const ON_SQUARE = "solo con tiles cuadrados";

export function toggleTileMode() {
  const tiles = useApp.getState().tileMode !== "tiles";
  setTileMode(tiles ? "tiles" : "pixels");
  say(tiles ? "Modo tiles: el lápiz pone el tile elegido, el borrador lo quita" : "Modo píxeles: se dibuja dentro de los tiles");
}

export const tileCommands: Command[] = [
  { id: "layer.newTilemap", label: "Crear tileset…", group: "Capa", run: () => set({ dialog: { kind: "tilemap" } }), enabled: hasDoc, native: true },
  { id: "layer.newPattern", label: "Crear tileset automático…", group: "Capa", run: () => set({ dialog: { kind: "pattern" } }), enabled: hasDoc, native: true },
  { id: "layer.toTilemap", label: "Convertir en capa de tiles…", group: "Capa", run: () => set({ dialog: { kind: "tilemap", convert: true } }), enabled: imageLayer, needs: "elige una capa de imagen que no sea el fondo" },
  { id: "layer.toImage", label: "Convertir la capa de tiles en capa normal", group: "Capa", run: toImageLayer, enabled: tilemap, needs: ON_TILES },
  { id: "tiles.mode", label: "Cambiar entre píxeles y tiles", keys: "alt+t", group: "Tiles", run: toggleTileMode, enabled: tilemap, needs: ON_TILES },
  { id: "tiles.flipH", label: "Voltear el tile elegido en horizontal", keys: "alt+h", group: "Tiles", run: () => transformChosenTile("x"), enabled: realTile, needs: ON_TILE },
  { id: "tiles.flipV", label: "Voltear el tile elegido en vertical", keys: "alt+v", group: "Tiles", run: () => transformChosenTile("y"), enabled: realTile, needs: ON_TILE },
  { id: "tiles.flipD", label: "Voltear el tile elegido por la diagonal", group: "Tiles", run: () => transformChosenTile("d"), enabled: () => realTile() && square(), needs: `${ON_TILE}, ${ON_SQUARE}` },
  { id: "tiles.rotateCW", label: "Girar el tile elegido a la derecha", keys: "alt+r", group: "Tiles", run: () => transformChosenTile("cw"), enabled: () => realTile() && square(), needs: `${ON_TILE}, ${ON_SQUARE}` },
  { id: "tiles.rotateCCW", label: "Girar el tile elegido a la izquierda", keys: "alt+shift+r", group: "Tiles", run: () => transformChosenTile("ccw"), enabled: () => realTile() && square(), needs: `${ON_TILE}, ${ON_SQUARE}` },
  { id: "tiles.add", label: "Añadir tile", group: "Tiles", run: addTile, enabled: tilemap, needs: ON_TILES },
  { id: "tiles.duplicate", label: "Duplicar el tile elegido", group: "Tiles", run: duplicateTile, enabled: realTile, needs: ON_TILE },
  { id: "tiles.remove", label: "Borrar el tile elegido", group: "Tiles", run: removeTile, enabled: realTile, needs: ON_TILE },
  { id: "tiles.removeUnused", label: "Borrar los tiles que no se usan", group: "Tiles", enabled: tilemap, needs: ON_TILES, run: () => {
    const n = removeUnusedTiles();
    if (n !== undefined) say(n === 0 ? "Todos los tiles se usan en alguna celda" : n === 1 ? "Borrado 1 tile que no se usaba" : `Borrados ${n} tiles que no se usaban`);
  } },
  { id: "tiles.properties", label: "Propiedades del tileset…", group: "Tiles", run: () => set({ dialog: { kind: "tilesetProps" } }), enabled: tilemap, needs: ON_TILES },
];
