/**
 * Selección y portapapeles desde la interfaz: lo usan los comandos, el menú
 * nativo, los eventos de copiar y pegar del sistema y el lienzo.
 */
import { floatTurn } from "./floatTurn";
import { copyFrames, cutFrames, pasteTimeline, tellSystem } from "./clip";
import { activeDoc, addDoc, chosenLayers, frameSpan, isSelectTool, newName, refresh, run, say, toast, useApp, type Clip, type Doc, type SelectMode, type ToolId } from "./store";
import { activeReference, nudgeReference, placeReference } from "./reference";
import { Engine, framePixels, newSeed, readMeta, type Meta, type Transform } from "../engine/engine";
import { mirrored } from "../panels/selectionGeometry";
import { platform } from "../platform";
import { afterOverlay } from "../ui/afterOverlay";

const get = useApp.getState;

/** Paso de movimiento en píxeles finos: un píxel o un sub-píxel. */
export const step = (d: Doc) => (d.meta.subdivision > 1 && get().unit === "subpixel" ? 1 : d.meta.subdivision);

/** Suelta lo que esté flotando en `d` (o en el documento activo). */
export function commitFloating(d: Doc | null = activeDoc()) {
  if (!d?.meta.floating) return;
  d.engine.float_drop();
  refresh(d.id);
}

export function cancelFloating() {
  const d = activeDoc();
  if (!d?.meta.floating) return false;
  d.engine.float_cancel();
  refresh(d.id);
  say("Transformación cancelada");
  return true;
}

export function setFloating(d: Doc, t: Transform) {
  try {
    d.engine.float_set(JSON.stringify({ ...t, rotsprite: get().rotsprite, hq: floatTurn() }));
  } catch (e) {
    say(String((e as Error).message ?? e));
  }
}

/** Las capas elegidas, para el motor (un grupo vale por las que contiene). */
export const targets = (d: Doc) => new Uint32Array(chosenLayers(d));

/** Frames en los que se mueve, transforma o borra: los elegidos en la timeline, si el que se ve es uno de ellos. */
export function editFrames(d: Doc): [number, number] {
  const [a, b] = frameSpan(d);
  return d.frame >= a && d.frame <= b ? [a, b] : [d.frame, d.frame];
}

/** « en los frames 2–5», si son varios. */
export function inFrames(d: Doc): string {
  const [a, b] = editFrames(d);
  return b > a ? ` en los frames ${a + 1}–${b + 1}` : "";
}

/** Avisa si alguna de las capas elegidas no se puede tocar. */
export function tellSkipped(d: Doc) {
  const n = d.meta.layers.filter((l) => d.layers?.includes(l.id) && l.kind === "image" && (l.locked || !l.visible)).length;
  if (n) say(n === 1 ? "Una capa bloqueada u oculta se queda donde está" : `${n} capas bloqueadas u ocultas se quedan donde están`);
}

/** Levanta lo seleccionado para transformarlo. Devuelve false si no se pudo. */
export function liftSelection(d: Doc, copy: boolean): boolean {
  if (d.meta.floating) return true;
  try {
    d.engine.float_begin(targets(d), d.frame, ...editFrames(d), copy);
    tellSkipped(d);
    return true;
  } catch (e) {
    say(String((e as Error).message ?? e));
    return false;
  }
}

const focusedField = () => {
  const el = document.activeElement;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : null;
};

export function selectAll() {
  // ⌘A desde el menú nativo con un campo de texto enfocado: selecciona su texto.
  const f = focusedField();
  if (f) {
    f.select();
    return;
  }
  run((d) => d.engine.select_all());
}

export const deselect = () => run((d) => d.engine.deselect());
export const invertSelection = () => run((d) => d.engine.invert_selection());

/** Deja puesta (o quita) la selección mágica, con su herramienta. */
export function toggleMagicSelect() {
  const on = !(get().magicSelect && get().tool === "marquee");
  useApp.setState(on ? { magicSelect: true, tool: "marquee" } : { magicSelect: false });
  say(on ? "Selección mágica: arrastra un marco alrededor de lo que quieras" : "Selección mágica quitada");
}

/** Elige los objetos de un rectángulo (en píxeles finos); si no hay ninguno, lo dice. */
export function selectObjects(d: Doc, x: number, y: number, w: number, h: number, mode: SelectMode) {
  if (!d.engine.select_objects(d.frame, x, y, w, h, mode)) say("Ahí no hay ningún objeto");
}

/** Invierte los colores de lo seleccionado o, sin selección, de los cels elegidos. */
export function invertColors() {
  let where = "";
  const r = run((d) => {
    where = inFrames(d);
    return d.engine.invert_colors(targets(d), ...editFrames(d));
  });
  if (r === false) say(activeDoc()?.meta.color_mode === "indexed" ? "Nada cambia: no hay nada ahí, o la paleta no tiene otro color más parecido" : "No hay nada que invertir ahí");
  else if (r && where) say(`Colores invertidos${where}`);
}
export function reselect() {
  if (run((d) => d.engine.reselect()) === false) say("No hay una selección anterior");
}

/** Levanta lo seleccionado para transformarlo; sin selección, todo lo dibujado en los cels elegidos. */
export function transform() {
  const d = activeDoc();
  if (!d || d.meta.floating) return;
  const guide = activeReference(d);
  if (guide) return placeReference(d.id, guide.id);
  if (!d.meta.selection) {
    const r = d.engine.content_rect(targets(d), ...editFrames(d));
    const x = Math.max(0, r[0]);
    const y = Math.max(0, r[1]);
    const w = Math.min(d.meta.width, r[0] + r[2]) - x;
    const h = Math.min(d.meta.height, r[1] + r[3]) - y;
    if (!r.length || w <= 0 || h <= 0) return say("Aquí no hay nada dibujado que transformar");
    d.engine.select_rect(x, y, w, h, "replace");
  }
  const t = get().tool;
  if (!isSelectTool(t) && t !== "move") useApp.setState({ tool: "marquee" });
  liftSelection(d, false);
  refresh(d.id);
  // Con el teclado en la timeline, las flechas cambiarían de frame.
  afterOverlay(() => document.querySelector<HTMLElement>("[data-canvas]")?.focus({ preventScroll: true }));
}

export function flipCels(horizontal: boolean) {
  run((d) => {
    const where = inFrames(d);
    // Lo que flota sigue flotando: soltarlo recortaría lo que se sale del lienzo.
    if (d.meta.floating) setFloating(d, mirrored(d.meta.floating, horizontal));
    else d.engine.flip(horizontal, targets(d), d.frame, ...editFrames(d));
    if (where) say(`Volteado${where}`);
  });
}

/** Copia los píxeles; con varios frames elegidos y sin selección, esos frames enteros. */
export function copy(cut = false) {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  if (b > a && !d.meta.selection && !d.meta.floating) return cut ? cutFrames() : copyFrames();
  const chosen = chosenLayers(d);
  // Con un mapa de normales activo se copia su capa: el mapa va con ella.
  const inside = (l: Meta["layers"][number]): boolean =>
    chosen.includes(l.id) || d.meta.layers.some((m) => m.normal_of === l.id && chosen.includes(m.id)) || d.meta.layers.some((p) => p.id === l.parent && inside(p));
  const layers = d.meta.layers.filter((l) => l.kind === "image" && l.normal_of == null && inside(l)).map(({ id, name }) => ({ id, name }));
  if (!layers.length) return;
  const parts = layers.map((l) => d.engine.copy_selection(l.id, d.frame));
  const [x, y, w, h] = d.engine.copied_rect();
  const data = new Uint8Array(parts.length * parts[0].length);
  parts.forEach((p, i) => data.set(p, i * p.length));
  // Los trozos de mapa, en el mismo orden (a cero donde la capa no tiene).
  const found = layers.map((l) => d.engine.copy_selection_map(l.id, d.frame));
  let maps: Uint8Array | undefined;
  if (found.some((m) => m.length === parts[0].length)) {
    maps = new Uint8Array(data.length);
    found.forEach((m, i) => m.length === parts[0].length && maps!.set(m, i * m.length));
  }
  get().timelineClip?.clip.free();
  useApp.setState({ clipboard: { w, h, data, maps, layers, doc: d.id, sub: d.meta.subdivision, x, y }, timelineClip: null });
  tellSystem(asPng(layers.map((l) => l.name), w, h, data));
  const from = layers.length > 1 ? ` de ${layers.length} capas` : "";
  const sub = d.meta.subdivision;
  const size = `${Math.max(1, Math.round(w / sub))}×${Math.max(1, Math.round(h / sub))}`;
  if (cut) {
    run((x) => x.engine.clear_selection(targets(x), x.frame, x.frame, "cortar"));
    say(`Cortado: ${size} px${from}`);
  } else {
    refresh(d.id);
    say(`Copiado: ${size} px${from}`);
  }
}

/** Lo copiado, en una imagen: sus capas una sobre otra. null si no hay nada pintado. */
function asPng(names: string[], w: number, h: number, data: Uint8Array): Uint8Array | null {
  if (!data.some((v, i) => i % 4 === 3 && v > 0)) return null;
  try {
    const e = Engine.from_images(JSON.stringify(names), new Uint32Array(names.flatMap(() => [w, h])), data, newSeed());
    const png = e.export_png(0, 1, false);
    e.free();
    return png;
  } catch {
    return null;
  }
}

/** La imagen copiada en otra app, si es lo último que se copió. */
async function outside(): Promise<Clip | null> {
  const png = await platform.copiedImage().catch(() => null);
  if (!png) return null;
  try {
    const e = Engine.open(png, newSeed());
    const { width: w, height: h } = readMeta(e);
    const data = new Uint8Array(framePixels(e, 0));
    e.free();
    return { w, h, data, layers: [{ id: -1, name: "Capa 1" }], doc: "", sub: 1, x: -1, y: -1 };
  } catch {
    return null;
  }
}

/** Pega lo último que se copió, sean píxeles, frames, capas o cels, o una imagen de otra app. */
export async function paste() {
  const img = await outside();
  const d = activeDoc();
  if (!d) return newFromCopied(img);
  if (img) return pasteImage(d, img);
  if (get().timelineClip) return pasteTimeline();
  const c = get().clipboard;
  if (c) pasteClip(d, c);
  else say("No hay nada copiado todavía");
}

/** Una imagen de otra app: un píxel suyo es uno del sprite, salvo que mida justo lo que el lienzo en sub-píxeles. */
function pasteImage(d: Doc, img: Clip) {
  const { width: W, height: H, subdivision } = d.meta;
  const fine = img.w === W && img.h === H;
  if (!pasteClip(d, fine ? { ...img, sub: subdivision } : img)) return;
  const [w, h] = [W / subdivision, H / subdivision];
  if (fine || (img.w <= w && img.h <= h)) return;
  toast({
    kind: "info",
    title: `La imagen (${img.w}×${img.h}) es mayor que el lienzo (${w}×${h})`,
    action: {
      label: "Abrir aparte",
      onClick: () => {
        if (activeDoc()?.id === d.id) cancelFloating();
        newFrom(img);
      },
    },
  });
}

/** Sprite nuevo con lo que se pegaría. */
export async function newFromClipboard() {
  newFromCopied(await outside());
}

/** Sprite nuevo con lo que se ve en lo seleccionado, en el frame de ahora o en los elegidos. */
export function newFromSelection() {
  const d = activeDoc();
  if (!d?.meta.selection) return;
  // Lo que flota se suelta, como siempre que se cambia de pestaña.
  commitFloating(d);
  try {
    const { meta: m } = addDoc(d.engine.from_selection(...editFrames(d), newSeed()), newName());
    const n = m.frames.length;
    say(`Sprite nuevo de ${m.width / m.subdivision}×${m.height / m.subdivision} px${n > 1 ? `, con ${n} frames` : ""}`);
  } catch (e) {
    say(String((e as Error).message ?? e));
  }
}

function newFromCopied(img: Clip | null) {
  const c = img ?? get().clipboard;
  if (c) newFrom(c);
  else toast({ kind: "info", title: get().timelineClip ? "Para pegar frames, capas o cels, abre antes un sprite." : "No hay ninguna imagen copiada." });
}

function newFrom(c: Clip) {
  try {
    const e = new Engine(Math.ceil(c.w / c.sub), Math.ceil(c.h / c.sub), "transparent", c.sub, newSeed(), "rgba");
    const base = readMeta(e).layers[0].id;
    if (c.layers.length > 1) {
      e.paste_as_layers_with_maps(base, JSON.stringify(c.layers.map((l) => l.name)), 0, c.w, c.h, c.data, c.maps ?? new Uint8Array(), c.sub, 0, 0);
      e.float_drop();
      e.layer_remove(base);
    } else {
      e.paste(new Uint32Array([base]), 0, c.w, c.h, c.data, c.sub, 0, 0);
      e.float_drop();
    }
    e.deselect();
    // Sin guardar: si se cierra, pregunta.
    addDoc(e, newName());
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** Deja lo copiado flotando sobre el sprite. False si no se pudo. */
function pasteClip(d: Doc, c: Clip): boolean {
  const sub = d.meta.subdivision;
  const w = Math.max(1, Math.round((c.w * sub) / c.sub));
  const h = Math.max(1, Math.round((c.h * sub) / c.sub));
  const { width: W, height: H } = d.meta;
  // En su sitio si cabe (mismo tamaño de sub-píxel); si no, centrado y alineado al píxel.
  let x = c.x;
  let y = c.y;
  if (c.sub !== sub || x < 0 || y < 0 || x + w > W || y + h > H) {
    x = Math.max(0, Math.floor((W - w) / 2 / sub) * sub);
    y = Math.max(0, Math.floor((H - h) / 2 / sub) * sub);
  }
  // Lo pegado queda flotando: con la selección se puede mover, escalar y girar.
  const t = get().tool;
  if (!isSelectTool(t) && t !== "move") useApp.setState({ tool: "marquee" });
  // Varias capas: cada trozo vuelve a la suya; si vienen de otro sprite (o
  // falta alguna), a capas nuevas.
  const several = c.layers.length > 1;
  const own = several && c.doc === d.id && c.layers.every((l) => d.meta.layers.some((o) => o.id === l.id));
  try {
    if (several && !own) {
      const names = JSON.stringify(c.layers.map((l) => l.name));
      const ids = [...d.engine.paste_as_layers_with_maps(d.layer, names, d.frame, c.w, c.h, c.data, c.maps ?? new Uint8Array(), c.sub, x, y)];
      // Todo a la vez: cambiar de capa con algo flotando lo soltaría.
      useApp.setState((s) => ({
        docs: s.docs.map((o) => (o.id === d.id ? { ...o, meta: readMeta(o.engine), layer: ids[ids.length - 1], layers: ids } : o)),
      }));
    } else {
      d.engine.paste_with_maps(own ? new Uint32Array(c.layers.map((l) => l.id)) : new Uint32Array([d.meta.layers.find((o) => o.id === d.layer)?.normal_of ?? d.layer]), d.frame, c.w, c.h, c.data, c.maps ?? new Uint8Array(), c.sub, x, y);
      refresh(d.id);
    }
    say("Pegado. Arrástralo, usa las flechas o pulsa ↩ para dejarlo");
    return true;
  } catch (e) {
    say(String((e as Error).message ?? e));
    refresh(d.id);
    return false;
  }
}

export function clearSelection() {
  let where = "";
  const r = run((d) => {
    where = inFrames(d);
    return d.engine.clear_selection(targets(d), ...editFrames(d), d.meta.selection ? "borrar" : where ? "borrar cels" : "borrar cel");
  });
  if (r === false) say("No hay nada que borrar ahí");
  else if (r && where) say(`Borrado${where}`);
}

/** Flechas: mueve lo seleccionado un paso (levantándolo si hace falta). */
export function nudge(dx: number, dy: number) {
  const d = activeDoc();
  if (d && nudgeReference(d, dx * step(d), dy * step(d))) return;
  if (!d || (!d.meta.selection && !d.meta.floating)) return;
  if (!liftSelection(d, false)) {
    refresh(d.id);
    return;
  }
  refresh(d.id);
  const cur = activeDoc()!;
  const t = cur.meta.floating;
  if (!t) return;
  const n = step(cur);
  setFloating(cur, { ...t, x: t.x + dx * n, y: t.y + dy * n, px: t.px + dx * n, py: t.py + dy * n });
  refresh(cur.id);
}

/** Centra en el lienzo lo seleccionado o, sin selección, todo el dibujo. */
export function center(horizontal = true, vertical = true) {
  const all = !activeDoc()?.meta.selection;
  const r = run((d) => d.engine.center(targets(d), d.frame, ...editFrames(d), horizontal, vertical, step(d)));
  if (r !== undefined) say(r ? "Centrado en el lienzo" : all ? "El dibujo ya está centrado" : "Lo seleccionado ya está centrado, o no hay nada ahí");
}

export function selectLayerPixels(layer: number, mode: "replace" | "add" | "subtract" | "intersect" = "replace") {
  run((d) => d.engine.select_layer(layer, d.frame, mode));
}

/* Lo que flota se suelta al cambiar de herramienta (salvo a las de selección), de documento, de frame o de capa, o al elegir otros. */
useApp.subscribe((s, p) => {
  const keep = (t: ToolId) => isSelectTool(t) || t === "move";
  const pending = p.docs.filter((pd) => {
    if (!pd.meta.floating) return false;
    const nd = s.docs.find((x) => x.id === pd.id);
    if (!nd || !nd.meta.floating) return false;
    return s.activeId !== pd.id || !keep(s.tool) || nd.frame !== pd.frame || String(nd.range ?? "") !== String(pd.range ?? "") || nd.layer !== pd.layer || nd.layers !== pd.layers;
  });
  if (!pending.length) return;
  queueMicrotask(() => {
    for (const pd of pending) {
      const nd = useApp.getState().docs.find((x) => x.id === pd.id);
      if (nd?.meta.floating) {
        nd.engine.float_drop();
        refresh(nd.id);
      }
    }
  });
});
