/**
 * Guardar el documento. Solo el `.spritefox` lo deja guardado (destino, nombre
 * y sin cambios); los demás tipos son copias, y con ellas se puede guardar
 * también el proyecto.
 */
import type { Check, Each } from "../dialogs/exporting";
import { platform, stripExt, type SaveTarget } from "../platform";
import { parent } from "../platform/folders";
import { askWhere, type FileType } from "./saveRequest";
import { patchDoc, refresh, remember, say, toast, useApp, type Doc } from "./store";

export const DOC_TYPES = [
  { id: "spritefox", label: "Proyecto de SpriteFox", ext: "spritefox" },
  { id: "godot", label: "Sprite para Godot", ext: "tres", also: ["png"] },
  { id: "sheet", label: "Sprite sheet", ext: "png", also: ["json"] },
  { id: "png", label: "Imagen PNG del frame actual", ext: "png" },
  { id: "gif", label: "GIF animado", ext: "gif" },
  { id: "ase", label: "Sprite con sus capas", ext: "ase" },
] as const satisfies readonly FileType[];
export type DocType = (typeof DOC_TYPES)[number]["id"];

/** La escala con la que sale cada tipo de imagen si no se cambia. */
export const SCALES: Partial<Record<string, number>> = { godot: 1, sheet: 1, png: 4, gif: 4 };

export interface CopyOptions {
  scale: number;
  /** A resolución de píxel, sin los sub-píxeles. */
  pixel: boolean;
  /** Con la relación de aspecto del píxel. */
  ratio: boolean;
}

/** El último tipo elegido para cada documento, en esta sesión. */
const lastType = new Map<string, string>();

const find = (id: string) => useApp.getState().docs.find((d) => d.id === id);

function need(id: string): Doc {
  const d = find(id);
  if (!d) throw new Error("Ese sprite ya no está abierto.");
  return d;
}

/** Guarda. Devuelve true si el proyecto quedó guardado. Con `as`, pregunta siempre dónde. */
export async function saveDoc(id: string, as = false): Promise<boolean> {
  const d = find(id);
  if (!d) return false;
  if (!d.target || as) {
    const a = await askWhere({
      title: `Guardar ${d.name}`,
      name: stripExt(d.target?.name ?? d.name),
      types: [...DOC_TYPES],
      type: lastType.get(id) ?? "spritefox",
      dir: (d.target?.path && parent(d.target.path)) || undefined,
      docId: id,
    });
    return a?.project ?? false;
  }
  try {
    await writeProject(id, d.target);
    return true;
  } catch (err) {
    useApp.setState({ dialog: { kind: "saveError", docId: id, message: String((err as Error).message ?? err) } });
    return false;
  }
}

async function writeProject(id: string, target: SaveTarget) {
  const d = need(id);
  const dirty = d.engine.is_dirty();
  const bytes = d.engine.save();
  try {
    await platform.write(target, bytes);
  } catch (err) {
    // El motor ya lo daba por guardado.
    if (dirty && find(id)) {
      d.engine.mark_unsaved();
      refresh(id);
    }
    throw err;
  }
  patchDoc(id, { target, path: target.path, name: target.name });
  if (target.path) remember(target.path, d.engine);
  refresh(id);
  say(`Guardado: ${target.name}`);
}

/** Lo que hay escrito en un archivo; nada si no está (o en el navegador). */
export async function readText(t: SaveTarget): Promise<string | undefined> {
  try {
    return t.path ? new TextDecoder().decode((await platform.readPath(t.path)).bytes) : undefined;
  } catch {
    return undefined;
  }
}

/** Los archivos de una copia del documento; el primero es el que da nombre a los demás. */
async function copyFiles(d: Doc, type: DocType, target: SaveTarget, o: CopyOptions, each: Each): Promise<{ name: string; bytes: Uint8Array }[]> {
  const file = (ext: string, data: Uint8Array | string) => ({ name: `${stripExt(target.name)}.${ext}`, bytes: typeof data === "string" ? new TextEncoder().encode(data) : data });
  const main = (bytes: Uint8Array) => [{ name: target.name, bytes }];
  if (type === "png") return main(d.engine.export_png(d.frame, o.scale, o.pixel, o.ratio));
  if (type === "ase") return main(d.engine.export_ase(o.pixel));
  const frames = d.meta.frames.map((_, i) => i);
  const out = type === "gif" ? d.engine.start_gif(o.scale, o.pixel, o.ratio) : d.engine.start_sheet(frames.length, "grid", 0, false, o.scale, o.pixel, o.ratio);
  try {
    await each(frames, (f) => out.add(d.engine, f));
    if (type === "gif") return main(out.finish(d.engine, target.name));
    const image = `${stripExt(target.name)}.png`;
    const tres = type === "godot" ? out.godot(d.engine, image, await readText(target)) : "";
    const png = out.finish(d.engine, image);
    return type === "godot" ? [file("tres", tres), file("png", png)] : [...main(png), file("json", out.json())];
  } finally {
    out.free();
  }
}

const list = (names: string[]) => new Intl.ListFormat("es", { type: "conjunction" }).format(names);

/**
 * Escribe lo elegido en el diálogo. `project`: con una copia, guardar también el
 * proyecto (en su archivo o, si no tiene, al lado). Devuelve si quedó guardado.
 */
export async function saveAs(id: string, type: DocType, target: SaveTarget, o: CopyOptions, project: boolean, each: Each, check: Check): Promise<boolean> {
  lastType.set(id, type);
  if (type === "spritefox") {
    await writeProject(id, target);
    return true;
  }
  const d = need(id);
  const files = await copyFiles(d, type, target, o, each);
  await check();
  const names = files.map((f) => f.name);
  // El proyecto, lo primero: es lo que no se puede volver a sacar.
  if (project) {
    const t = need(id).target ?? platform.sibling(target, `${stripExt(target.name)}.spritefox`);
    await writeProject(id, t);
    names.push(t.name);
  }
  for (const f of files) await platform.write(f.name === target.name ? target : platform.sibling(target, f.name), f.bytes);
  const path = target.path;
  toast({
    kind: "success",
    title: `${names.length > 1 ? "Guardados" : "Guardado"} ${list(names)}.${!project && find(id)?.meta.dirty ? " El proyecto sigue con cambios sin guardar." : ""}`,
    action: path ? { label: "Mostrar en Finder", onClick: () => void platform.reveal(path) } : undefined,
  });
  return project;
}
