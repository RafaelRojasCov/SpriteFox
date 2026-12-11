/** Las carpetas del Mac, para abrir y guardar (`src-tauri/src/folders.rs`). */
import { invoke } from "@tauri-apps/api/core";

export interface Place {
  name: string;
  path: string;
  kind: "home" | "desktop" | "documents" | "downloads" | "cloud" | "disk";
}

export interface Contents {
  folders: string[];
  files: string[];
}

/** Los errores son mensajes para la persona. */
export interface Folders {
  places(): Promise<Place[]>;
  /** Lo que hay en la carpeta, por orden alfabético. */
  list(path: string): Promise<Contents>;
  create(path: string): Promise<void>;
  /** Comprueba que se puede escribir en ella, y dice qué hay ya con cada nombre. */
  check(path: string, names: string[]): Promise<("file" | "folder" | null)[]>;
}

const order = new Intl.Collator("es", { numeric: true }).compare;

export const tauriFolders: Folders = {
  places: () => invoke("folder_places"),
  async list(path) {
    const c = await invoke<Contents>("folder_list", { path });
    return { folders: c.folders.sort(order), files: c.files.sort(order) };
  },
  create: (path) => invoke("folder_create", { path }),
  check: (path, names) => invoke("folder_check", { path, names }),
};

export const join = (dir: string, name: string) => (dir.endsWith("/") ? dir + name : `${dir}/${name}`);

/** La carpeta de una ruta; null si es la raíz. */
export const parent = (path: string) => (path === "/" ? null : path.slice(0, path.lastIndexOf("/")) || "/");

/** Los pasos hasta una carpeta, desde la de inicio o su disco. */
export function trail(dir: string, places: Place[]): { name: string; path: string }[] {
  const holds = (p: string) => p === "/" || dir === p || dir.startsWith(`${p}/`);
  const root = places
    .filter((p) => (p.kind === "home" || p.kind === "cloud" || p.kind === "disk") && holds(p.path))
    .sort((a, b) => b.path.length - a.path.length)[0] ?? { name: "Disco", path: "/" };
  const steps = [{ name: root.name, path: root.path }];
  for (const name of dir.slice(root.path.length).split("/").filter(Boolean)) {
    const path = join(steps[steps.length - 1].path, name);
    steps.push({ name: places.find((p) => p.path === path)?.name ?? name, path });
  }
  return steps;
}

/** Qué le pasa al nombre de un archivo o carpeta nuevos; null si vale. */
export function badName(name: string): string | null {
  if (!name.trim()) return "Escribe un nombre.";
  if (name.trim().startsWith(".")) return "El nombre no puede empezar por un punto.";
  // eslint-disable-next-line no-control-regex
  const bad = /[/\\:\x00-\x1f]/.exec(name)?.[0];
  if (bad) return `El nombre no puede llevar ${bad < " " ? "saltos de línea" : `«${bad}»`}.`;
  // 255 bytes es el máximo, y al escribir se le añade algo.
  if (new TextEncoder().encode(name).length > 200) return "El nombre es demasiado largo.";
  return null;
}
