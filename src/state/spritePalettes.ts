/** Las paletas de un sprite: la suya y las que lleva al lado. */
import { normColor, palette_colors, SPRITE_PALETTE, withAlpha, type Meta } from "../engine/engine";
import { platform, stripExt } from "../platform";
import { colorCount, knownName } from "./palettes";
import { activeDoc, refresh, say, toast, useApp, type Doc } from "./store";

export const MAX_PALETTES = 16;
export const MAX_COLORS = 256;

const message = (err: unknown) => String((err as Error).message ?? err);

/** Cambia algo del sprite; si no se puede, dice por qué y devuelve undefined. */
function attempt<T>(fn: (d: Doc) => T): T | undefined {
  const d = activeDoc();
  if (!d) return;
  try {
    return fn(d);
  } catch (err) {
    toast({ kind: "error", title: message(err) });
  } finally {
    refresh(d.id);
  }
}

/** Avisa de un cambio que se puede deshacer desde el propio aviso. */
function undoable(title: string) {
  const d = activeDoc();
  if (!d) return;
  const after = d.engine.revision();
  toast({
    kind: "success", title,
    action: {
      label: "Deshacer",
      onClick: () => {
        if (!useApp.getState().docs.some((x) => x.id === d.id)) return;
        // Deshacer aquí no puede llevarse otra cosa hecha después. (El aviso, cuando se haya quitado este.)
        if (d.engine.revision() !== after) return void setTimeout(() => toast({ title: "Después has cambiado algo más: deshazlo con ⌘Z." }));
        d.engine.undo();
        refresh(d.id);
      },
    },
  });
}

/** Los colores de una de las paletas. */
export const colorsOf = (m: Meta, id: number): string[] =>
  (id === SPRITE_PALETTE ? m.palette : (m.palettes.find((p) => p.id === id)?.colors ?? [])).map(normColor);

const nameOf = (m: Meta, id: number) => m.palettes.find((p) => p.id === id)?.name ?? "la paleta";

/** Un nombre que no tenga ninguna de las de al lado. */
function freeName(m: Meta, name: string) {
  const taken = new Set(m.palettes.map((p) => p.name.toLowerCase()));
  let out = name;
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${name} ${i}`;
  return out;
}

/** Añade una paleta al final y devuelve su id. */
export function addPalette(name: string, colors: string[]): number | undefined {
  const id = attempt((d) => d.engine.palettes_add(freeName(d.meta, name), colors.map(withAlpha).join("\n")));
  if (id !== undefined) say(`Paleta ${name} añadida, ${colorCount(colors.length)}`);
  return id;
}

export function addCopy(): number | undefined {
  const d = activeDoc();
  if (!d) return;
  const colors = colorsOf(d.meta, SPRITE_PALETTE);
  const known = knownName(colors, useApp.getState().palettes);
  return addPalette(known ? `Copia de ${known}` : "Copia de la paleta", colors);
}

/** De un archivo .gpl, .pal o .hex, o los colores de una PNG. */
export async function addFromFile(): Promise<number | undefined> {
  const doc = activeDoc()?.id;
  let name = "";
  try {
    const [f] = await platform.openFiles("palette", false);
    // Mientras se elegía el archivo se ha podido cambiar de pestaña.
    if (!f || activeDoc()?.id !== doc) return;
    name = f.name;
    return addPalette(stripExt(name).slice(0, 60) || "Paleta", palette_colors(f.bytes).split("\n").filter(Boolean).map((c) => `#${c}`));
  } catch (err) {
    toast({ kind: "error", title: name ? `No se pudo cargar ${name}. ${message(err)}` : message(err) });
  }
}

export function removePalette(id: number) {
  const name = nameOf(activeDoc()!.meta, id);
  if (attempt((d) => (d.engine.palettes_remove(id), true))) undoable(`Paleta ${name} quitada`);
}

export const renamePalette = (id: number, name: string) => attempt((d) => (d.engine.palettes_rename(id, name), true));

/** Lleva una paleta al puesto `to` de la fila, contado sin ella. */
export const movePalette = (id: number, to: number) => attempt((d) => (d.engine.palettes_move(id, to), true));

/** Pasa a ser la del sprite; la que tenía se queda donde estaba, con las demás. */
export function putInSprite(id: number) {
  const { meta } = activeDoc()!;
  const name = nameOf(meta, id);
  const old = knownName(colorsOf(meta, SPRITE_PALETTE), useApp.getState().palettes) ?? "Paleta";
  if (attempt((d) => (d.engine.palettes_use(id, freeName(meta, old)), true))) undoable(`El sprite usa ahora la paleta ${name}`);
}

export const addColor = (id: number, hex: string) => attempt((d) => (d.engine.palettes_color_add(id, withAlpha(hex)), true));

/** Quita el color `i` de una paleta. */
export function removeColor(id: number, i: number): boolean {
  const { meta } = activeDoc()!;
  const color = colorsOf(meta, id)[i];
  const ok = attempt((d) => (d.engine.palettes_color_remove(id, i), true)) ?? false;
  if (ok) undoable(`Color ${color} quitado de ${nameOf(meta, id)}`);
  return ok;
}

/** Lleva un color a otra paleta, o a otro sitio de la suya. */
export function moveColor(from: number, i: number, to: number, section: number, pos: number) {
  const { meta } = activeDoc()!;
  if (attempt((d) => (d.engine.palettes_color_move(from, i, to, section, pos), true)) && from !== to) say(`Color ${colorsOf(meta, from)[i]} movido a ${nameOf(meta, to)}`);
}

/** La del sprite vuelve a ser la de uno nuevo. */
export function resetPalette() {
  const d = activeDoc();
  if (!d) return;
  const before = d.engine.revision();
  if (!attempt((x) => (x.engine.palette_reset(), true))) return;
  if (d.engine.revision() === before) say("La paleta ya es la de por defecto");
  else undoable(`Paleta por defecto, ${colorCount(activeDoc()!.meta.palette.length)}`);
}
