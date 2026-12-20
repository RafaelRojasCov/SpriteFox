/**
 * Lo que la interfaz necesita del sistema. Dos implementaciones: Tauri (la app
 * de escritorio) y web (la build del navegador, para la demo y los tests).
 */
import { tauriPlatform } from "./tauri";
import { webPlatform } from "./web";
import { tauriBackups, webBackups, type BackupStore } from "./recovery";
import type { Folders } from "./folders";

export type { Backup } from "./recovery";

export type FileKind = "spritefox" | "png" | "gif" | "ase" | "json" | "tres" | "anim" | "palette" | "glb" | "spritefox3d";

/** Lo que se puede abrir: sprites (y lo que se abre como uno), imágenes sueltas o paletas. */
export type OpenKind = "sprite" | "image" | "palette" | "model3d";
export const OPEN_KINDS: Record<OpenKind, { name: string; extensions: string[] }> = {
  sprite: { name: "Sprites", extensions: ["spritefox", "pxed", "png", "gif", "ase"] },
  image: { name: "Imágenes", extensions: ["png"] },
  palette: { name: "Paletas", extensions: ["gpl", "pal", "hex", "png"] },
  model3d: { name: "Modelos 3D", extensions: ["spritefox3d"] },
};

/** ¿Se abre como sprite? (lo que se suelta en la ventana) */
export const isSprite = (name: string) => /\.(spritefox|pxed|png|gif|ase\w*)$/i.test(name);

export interface OpenedFile {
  name: string;
  /** Ruta absoluta en la app nativa; null en el navegador. */
  path: string | null;
  bytes: Uint8Array;
  handle?: unknown;
}

export interface SaveTarget {
  name: string;
  path: string | null;
  handle?: unknown;
}

export interface Platform {
  native: boolean;
  /** Pide archivos de una clase («sprite» si no se dice); uno o varios. */
  openFiles(kind?: OpenKind, multiple?: boolean): Promise<OpenedFile[]>;
  /** Con `max`, solo si no ocupa más (en bytes). */
  readPath(path: string, max?: number): Promise<OpenedFile>;
  /** Las imágenes numeradas seguidas de esta, en su carpeta, con ella; vacío si está sola (o en el navegador). */
  sequence(path: string): Promise<string[]>;
  /** La imagen (PNG) copiada en otra app después de lo último que se copió en SpriteFox. */
  copiedImage(): Promise<Uint8Array | null>;
  /** Se ha copiado algo en SpriteFox; con una PNG, queda también para las demás apps. */
  copied(png: Uint8Array | null): Promise<void>;
  /** `files`: los archivos que se escribirán con ese nombre, si no es solo ese. */
  pickSave(suggested: string, kind: FileKind, files?: (name: string) => string[]): Promise<SaveTarget | null>;
  /** Las carpetas del Mac; null en el navegador. */
  folders: Folders | null;
  write(target: SaveTarget, bytes: Uint8Array): Promise<void>;
  /** Destino junto a otro (mismo directorio, otro nombre), sin preguntar. */
  sibling(target: SaveTarget, name: string): SaveTarget;
  reveal(path: string): Promise<void>;
  onMenu(cb: (id: string) => void): () => void;
  /** cb devuelve true si se puede cerrar ya. */
  onCloseRequested(cb: () => boolean): void;
  quit(): Promise<void>;
  /** Archivos soltados sobre la ventana. */
  onFileDrop(cb: (files: OpenedFile[]) => void): () => void;
  /** El sistema pide abrir estas rutas (doble clic en el Finder, «Abrir con»…). */
  onOpenRequest(cb: (paths: string[]) => void): () => void;
  setTitle(title: string): void;
  setMenuState(state: Record<string, boolean>): void;
  /** Atajos del menú de macOS: { id: atajo, o null si ya no tiene }. */
  setMenuKeys(keys: Record<string, string | null>): void;
  /** Escucha la presión del lápiz de una tableta (dónde está, en puntos de la ventana, y cuánto aprieta, 0–1) hasta que se llame a lo que devuelve. */
  onPen(cb: (x: number, y: number, pressure: number) => void): () => void;
  /** Escala de toda la interfaz (1 = 100 %). */
  setScale(scale: number): void;
}

export const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const platform: Platform = isTauri ? tauriPlatform : webPlatform;
export const backups: BackupStore = isTauri ? tauriBackups : webBackups;

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const stripExt = (n: string) => n.replace(/\.[^.]+$/, "");
