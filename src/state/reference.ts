/** Capas de referencia: añadir una imagen guía y colocarla. */
import { platform, stripExt } from "../platform";
import type { LayerMeta } from "../engine/engine";
import { activeDoc, patchDoc, refresh, run, toast, useApp, type Doc } from "./store";

/** Caja en el lienzo, en píxeles finos: x, y, ancho, alto. */
export type Place = [number, number, number, number];
export type ReferenceLayer = LayerMeta & { reference: NonNullable<LayerMeta["reference"]> };

/** La capa de referencia activa, si es lo único elegido y no hay nada flotando. */
export function activeReference(d: Doc): ReferenceLayer | null {
  if (d.layers || d.meta.floating) return null;
  const l = d.meta.layers.find((x) => x.id === d.layer);
  return l?.reference ? (l as ReferenceLayer) : null;
}

/** La capa y los grupos en los que está. */
function chain(d: Doc, l: LayerMeta): LayerMeta[] {
  const p = d.meta.layers.find((x) => x.id === l.parent);
  return p ? [l, ...chain(d, p)] : [l];
}
export const isVisible = (d: Doc, l: LayerMeta) => chain(d, l).every((x) => x.visible);
export const isLocked = (d: Doc, l: LayerMeta) => chain(d, l).some((x) => x.locked);
/** De 0 a 1, con la de sus grupos. */
export const opacityOf = (d: Doc, l: LayerMeta) => chain(d, l).reduce((o, x) => (o * x.opacity) / 255, 1);

export const placeOf = ({ reference: r }: ReferenceLayer): Place => [r.x, r.y, r.w, r.h];

/** La pone ahí, en un paso de deshacer. */
export const setPlace = (id: number, place: Place) => run((d) => d.engine.layer_set(id, JSON.stringify({ place })));

/** Elige una PNG y la añade como referencia. La capa en la que se dibuja sigue siendo la activa. */
export async function addReference() {
  try {
    const [f] = await platform.openFiles("image", false);
    const d = activeDoc();
    if (!f || !d) return;
    const name = stripExt(f.name);
    const id = d.engine.reference_add(d.layer, name, f.bytes);
    refresh(d.id);
    toast({ kind: "info", title: `${name}, añadida como referencia`, action: { label: "Colocar", onClick: () => placeReference(d.id, id) } });
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** La activa, con Mover: con sus manijas a la vista. */
export function placeReference(doc: string, id: number) {
  const d = useApp.getState().docs.find((x) => x.id === doc);
  if (!d?.meta.layers.some((l) => l.id === id)) return;
  patchDoc(doc, { layer: id, layers: null });
  useApp.setState({ activeId: doc, tool: "move" });
}

/** Flechas con Mover: la empuja. Devuelve si había una que empujar. */
export function nudgeReference(d: Doc, dx: number, dy: number): boolean {
  const l = useApp.getState().tool === "move" ? activeReference(d) : null;
  if (!l) return false;
  const [x, y, w, h] = placeOf(l);
  setPlace(l.id, [x + dx, y + dy, w, h]);
  return true;
}
