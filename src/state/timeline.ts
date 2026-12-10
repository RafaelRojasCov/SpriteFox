/** Acciones de la timeline: elegir varios frames, moverlos, borrarlos y reordenar capas. */
import { Engine, type LayerMeta, type Meta } from "../engine/engine";
import { activeDoc, chosenLayers, frameSpan, patchDoc, run, say, setFrame, setLayer, type Doc } from "./store";

/** La sección de loop es una etiqueta con este nombre. */
const LOOP = "Loop";
const isLoop = (t: { name: string }) => t.name.toLowerCase() === LOOP.toLowerCase();
export const loopTag = (d: Doc) => d.meta.tags.find(isLoop);

/** La etiqueta que se reproduce: la sección de loop o, si no, la del frame actual. */
export const playedTag = (d: Doc) => {
  const here = d.meta.tags.filter((t) => d.frame >= t.from && d.frame <= t.to);
  return here.find(isLoop) ?? here[0];
};

/** Pone la sección de loop en los frames elegidos; si ya está ahí, o no hay varios elegidos, la quita. */
export function toggleLoop() {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  const i = d.meta.tags.findIndex(isLoop);
  const now = d.meta.tags[i];
  if (b > a && !(now?.from === a && now.to === b)) {
    run((x) => (now ? x.engine.tag_set(i, JSON.stringify({ from: a, to: b })) : x.engine.tag_add(a, b, LOOP)));
    if (d.frame < a || d.frame > b) setFrame(a, true);
    say(`Sección de loop: frames ${a + 1} a ${b + 1}`);
  } else if (now) {
    run((x) => x.engine.tag_remove(i));
    say("Sin sección de loop");
  } else {
    say("Para marcar el loop, elige antes varios frames con ⇧ + clic");
  }
}

/** Los frames de una vuelta de la animación: los de la etiqueta, en su dirección, o todos. */
export function playOrder(d: Doc): number[] {
  const tag = playedTag(d);
  return tag ? Array.from(Engine.play_order(tag.from, tag.to, tag.direction)) : d.meta.frames.map((_, i) => i);
}

/** Clic en el número de un frame. Con ⇧, la selección va del frame actual al pulsado. */
export function clickFrame(f: number, extend: boolean) {
  const d = activeDoc();
  if (!d) return;
  if (!extend) {
    setFrame(f);
    return;
  }
  const anchor = d.frame;
  patchDoc(d.id, { range: f === anchor ? null : [Math.min(anchor, f), Math.max(anchor, f)] });
}

/** Mueve `from..=to` delante de `before`; el frame actual y la selección viajan con el tramo. */
export function moveFrames(from: number, to: number, before: number) {
  const d = activeDoc();
  if (!d) return;
  const start = run((x) => x.engine.frame_move(from, to, before));
  if (start === undefined || start === from) return;
  const inside = d.frame >= from && d.frame <= to;
  const frame = inside ? start + (d.frame - from) : start;
  patchDoc(d.id, { frame, range: to > from ? [start, start + (to - from)] : null });
}

/** Mueve la selección de frames (o el actual) un puesto a la izquierda (−1) o a la derecha (+1). */
export function nudgeFrames(dir: -1 | 1) {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  const before = dir < 0 ? a - 1 : b + 2;
  if (before < 0 || before > d.meta.frames.length) return;
  moveFrames(a, b, before);
}

export function deleteFrames() {
  const d = activeDoc();
  if (!d) return;
  const [a, b] = frameSpan(d);
  run((x) => x.engine.frame_remove_range(a, b));
  const now = activeDoc();
  if (now) patchDoc(now.id, { range: null, frame: Math.min(a, now.meta.frames.length - 1) });
}

/** Capas en el orden de la lista (arriba primero), sin las de grupos plegados. */
export function visibleRows(m: Meta): LayerMeta[] {
  const by = new Map(m.layers.map((l) => [l.id, l]));
  const hidden = (l: LayerMeta): boolean => {
    const p = l.parent === null ? undefined : by.get(l.parent);
    return !!p && (p.collapsed || hidden(p));
  };
  return [...m.layers].reverse().filter((l) => !hidden(l));
}

/** ¿`id` está dentro del grupo `group`, a cualquier profundidad? */
export function inside(m: Meta, id: number, group: number): boolean {
  const p = m.layers.find((l) => l.id === id)?.parent;
  return p != null && (p === group || inside(m, p, group));
}

/** Dónde caería una capa arrastrada: dentro de un grupo (el de la fila `row`) o en un hueco. */
export type LayerDrop = { into: number; row: number } | { gap: number; parent: number | null; depth: number; index: number };

/**
 * Sitio para la capa `id` con el puntero a `y` filas del principio de la lista
 * (2.5 = mitad de la tercera) y movido `indent` niveles a un lado. En el tercio
 * central de un grupo, dentro de él; si no, en el hueco más cercano. Al final
 * de un grupo hay dos sitios posibles, dentro o fuera: decide `indent`.
 */
export function layerDrop(m: Meta, id: number, y: number, indent: number): LayerDrop | null {
  const all = visibleRows(m);
  const me = m.layers.find((l) => l.id === id);
  if (!me) return null;
  const mine = (l: LayerMeta) => l.id === id || inside(m, l.id, id);
  const at = Math.floor(y);
  const over = all[at];
  if (over && over.kind === "group" && !mine(over) && y - at > 0.3 && y - at < 0.7) return { into: over.id, row: at };
  const gap = Math.max(0, Math.min(all.length, Math.round(y)));
  const rest = all.filter((l) => !mine(l));
  const g = all.slice(0, gap).filter((l) => !mine(l)).length;
  const above = rest[g - 1];
  const max = above ? above.depth + (above.kind === "group" && !above.collapsed ? 1 : 0) : 0;
  const min = rest[g]?.depth ?? 0;
  const depth = Math.max(min, Math.min(max, me.depth + indent));
  // El grupo de ese nivel: la fila de arriba o uno de los que la contienen.
  let up: LayerMeta | undefined = above;
  while (up && up.depth >= depth) up = m.layers.find((l) => l.id === up!.parent);
  const parent = up?.id ?? null;
  return { gap, parent, depth, index: rest.slice(g).filter((l) => l.parent === parent).length };
}

export function dropLayer(id: number, drop: LayerDrop | null) {
  if (!drop) return;
  run((d) =>
    "into" in drop
      ? d.engine.layer_place(id, drop.into, d.meta.layers.length)
      : d.engine.layer_place(id, drop.parent ?? undefined, drop.index));
}

/** Pliega o despliega un grupo. Si la capa activa queda dentro, se pasa al grupo. */
export function foldGroup(id: number, folded: boolean) {
  const d = activeDoc();
  if (!d) return;
  run((x) => x.engine.layer_fold(id, folded));
  if (folded && inside(d.meta, d.layer, id)) setLayer(id);
}

/** Mete en un grupo las capas elegidas (o la activa) y lo elige. */
export function groupLayers() {
  const d = activeDoc();
  if (!d) return;
  const id = run((x) => x.engine.layers_group(JSON.stringify(chosenLayers(x))));
  if (id !== undefined) setLayer(id);
}

/** Deshace el grupo activo, o el que contiene la capa activa. */
export function ungroupLayers(id?: number) {
  const d = activeDoc();
  if (!d) return;
  const l = d.meta.layers.find((x) => x.id === (id ?? d.layer));
  const g = l?.kind === "group" ? l.id : l?.parent;
  if (g == null) return say("Elige un grupo, o una capa que esté en uno.");
  const kids = d.meta.layers.filter((x) => x.parent === g).map((x) => x.id);
  run((x) => x.engine.layer_ungroup(g));
  if (d.layer === g && kids.length) setLayer(kids[kids.length - 1]);
}
