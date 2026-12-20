/** Las salidas del espacio: capa, sprite nuevo, giros, GLB y archivo del modelo. */
import { create } from "zustand";
import { Engine, newSeed } from "../engine/engine";
import { Voxel } from "../engine/pkg/spritefox_wasm";
import { platform } from "../platform";
import { activeDoc, addDoc, patchDoc, refresh, say, toast } from "../state/store";
import { isLocked } from "../state/reference";
import { closePixel3D, replaceVoxel, session } from "./model";
import { render, renderOptions } from "./Viewport";

const fail = (e: unknown) => toast({ kind: "error", title: String((e as Error).message ?? e) });

const images = (name: string, size: number, data: Uint8Array) => [JSON.stringify([name]), new Uint32Array([size, size]), data] as const;

/** Salida pendiente porque la imagen es más grande que el lienzo: se pregunta antes de recortar. */
export const useFit = create<{ pending: { go: () => void; w: number; h: number; curW: number; curH: number } | null }>(() => ({ pending: null }));

/** Si la imagen cabe, sigue; si no, ofrece agrandar el lienzo o cancelar. Nunca recorta en silencio. */
function whenFits(size: number, go: () => void) {
  const d = activeDoc();
  if (!d) return;
  const curW = d.meta.width / d.meta.subdivision;
  const curH = d.meta.height / d.meta.subdivision;
  if (size <= curW && size <= curH) return go();
  useFit.setState({ pending: { go, w: Math.max(size, curW), h: Math.max(size, curH), curW, curH } });
}

/** Agranda el lienzo (centrado) y sigue con la salida. */
export function growCanvasAndGo() {
  const p = useFit.getState().pending;
  const d = activeDoc();
  useFit.setState({ pending: null });
  if (!p || !d) return;
  try {
    const dw = p.w - p.curW;
    const dh = p.h - p.curH;
    const left = Math.floor(dw / 2);
    const top = Math.floor(dh / 2);
    d.engine.resize_canvas(left, top, dw - left, dh - top);
    refresh(d.id);
    p.go();
  } catch (e) {
    fail(e);
  }
}

/** La imagen que se ve, como capa nueva sobre la activa, en el frame actual. */
export function addAsLayer() {
  const s = session();
  if (!s) return;
  whenFits(s.size, doAddAsLayer);
}

function doAddAsLayer() {
  const s = session();
  const d = activeDoc();
  if (!s || !d) return;
  try {
    const [names, sizes, data] = images("Modelo 3D", s.size, render(s, true));
    const ids = d.engine.add_images(d.layer, d.frame, names, sizes, data);
    refresh(d.id);
    patchDoc(d.id, { layer: ids[ids.length - 1], layers: null });
    closePixel3D();
    say("Capa «Modelo 3D» añadida");
  } catch (e) {
    fail(e);
  }
}

/** Un sprite nuevo con la imagen. */
export function newSprite() {
  const s = session();
  if (!s) return;
  try {
    const [names, sizes, data] = images("Modelo 3D", s.size, render(s, true));
    closePixel3D();
    addDoc(Engine.from_images(names, sizes, data, newSeed()), "Modelo 3D");
  } catch (e) {
    fail(e);
  }
}

/** Giros completos como frames al final, con su etiqueta. Un solo paso de deshacer. */
export function makeTurns() {
  const s = session();
  const d = activeDoc();
  if (!s || !d) return;
  const layer = d.meta.layers.find((l) => l.id === d.layer);
  if (layer && isLocked(d, layer)) {
    return toast({ kind: "error", title: "La capa activa está bloqueada: desbloquéala o elige otra para crear los giros." });
  }
  whenFits(s.size, doMakeTurns);
}

function doMakeTurns() {
  const s = session();
  const d = activeDoc();
  if (!s || !d) return;
  try {
    const data = s.voxel.render_turns(renderOptions(s, true), s.turns);
    const first = d.engine.add_turns(d.layer, `Giro ${s.turns}`, s.size, s.size, s.turns, data);
    refresh(d.id);
    patchDoc(d.id, { frame: first, range: null });
    closePixel3D();
    say(`${s.turns} giros añadidos como frames con la etiqueta «Giro ${s.turns}»`);
  } catch (e) {
    fail(e);
  }
}

async function saveBytes(name: string, kind: "glb" | "spritefox3d", bytes: Uint8Array) {
  const target = await platform.pickSave(name, kind);
  if (!target) return false;
  await platform.write(target, bytes);
  return true;
}

export async function saveGlb() {
  const s = session();
  if (!s) return;
  try {
    if (await saveBytes("modelo.glb", "glb", s.voxel.glb())) say("Modelo 3D guardado como GLB");
  } catch (e) {
    fail(e);
  }
}

export async function saveModel() {
  const s = session();
  if (!s) return;
  try {
    if (await saveBytes("modelo.spritefox3d", "spritefox3d", s.voxel.save())) say("Modelo guardado");
  } catch (e) {
    fail(e);
  }
}

export async function openModel() {
  try {
    const [f] = await platform.openFiles("model3d", false);
    if (!f) return;
    replaceVoxel(Voxel.open(f.bytes));
    say(`Modelo ${f.name} abierto`);
  } catch (e) {
    fail(e);
  }
}
