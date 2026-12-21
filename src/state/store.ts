/**
 * Estado de la interfaz (Zustand). El documento vive en el motor; aquí solo
 * se guarda un reflejo de sus metadatos (`meta`) que se relee tras cada comando.
 */
import type { BrushImage, SavedBrush } from "./brushes";
import type { SavedPalette } from "./palettes";
import { create } from "zustand";
import { Engine, framePixels, newSeed, normColor, readMeta, shownSize, withAlpha, type Meta } from "../engine/engine";
import { resetPan } from "./view";
import { keepThumb, keepThumbsOf, overThumbs } from "./recentThumbs";
import type { TimelineClip } from "./clip";
import { baseName, platform, stripExt, type Backup, type OpenedFile, type SaveTarget } from "../platform";

export type ToolId = "pencil" | "eraser" | "line" | "curve" | "rectangle" | "ellipse" | "contour" | "polygon" | "bucket" | "gradient" | "light" | "bones" | "pipette" | "marquee" | "lasso" | "wand" | "move" | "hand" | "zoom";
/** Las que eligen un área (y mueven lo elegido). */
export const isSelectTool = (t: ToolId) => t === "marquee" || t === "lasso" || t === "wand";
export type SelectMode = "replace" | "add" | "subtract" | "intersect";

/** Lo último copiado o cortado: píxeles finos RGBA, de qué subdivisión y de dónde. */
export interface Clip {
  w: number;
  h: number;
  /** Los píxeles de cada capa, seguidos, de abajo arriba. */
  data: Uint8Array;
  /** Lo mismo del mapa de normales de cada capa (vacío donde no tiene); sin esto, solo el dibujo. */
  maps?: Uint8Array;
  /** De qué capas salió. */
  layers: { id: number; name: string }[];
  /** De qué documento. */
  doc: string;
  sub: number;
  x: number;
  y: number;
}
/** Atajos cambiados: { id del comando: atajo, o «» si se le ha quitado }. */
export type Keymap = Record<string, string>;

export type Unit = "pixel" | "subpixel";
export type Theme = "dark" | "light";

export interface Doc {
  id: string;
  engine: Engine;
  meta: Meta;
  name: string;
  path: string | null;
  target: SaveTarget | null;
  frame: number;
  /** Capa activa (id del motor). */
  layer: number;
  /** Píxeles de pantalla (CSS) por píxel del sprite. */
  zoom: number;
  /** Frames seleccionados en la timeline (⇧ + clic), ambos incluidos; null = solo el actual. */
  range?: [number, number] | null;
  /** Capas elegidas en la timeline (⇧ + clic en el nombre); null = solo la activa. */
  layers?: number[] | null;
  /** Vista en espejo, para revisar el dibujo: los píxeles no cambian. */
  flipped?: boolean;
  /** Grupos de la paleta plegados. */
  folded?: number[];
  /** Colores de la paleta elegidos para sombrear. */
  ramp?: string[];
}

export type DialogState =
  | { kind: "new" }
  | { kind: "resolution" }
  | { kind: "spriteSize" }
  | { kind: "canvasSize" }
  | { kind: "export" }
  | { kind: "sheet" }
  | { kind: "tileset" }
  | { kind: "importSheet"; name: string; sheet: Engine }
  /** `apart`: también se pueden abrir por separado. */
  | { kind: "sequence"; name: string; files: OpenedFile[]; sprite: Engine; mixed: boolean; apart: boolean }
  | { kind: "unsaved"; docId: string; then: "close" | "quit"; discard?: string[] }
  | { kind: "saveError"; docId: string; message: string }
  | { kind: "layer"; layerId: number }
  | { kind: "tilemap"; convert?: boolean }
  | { kind: "pattern" }
  | { kind: "tilesetProps" }
  | { kind: "motion" }
  | { kind: "frame" }
  | { kind: "cel" }
  | { kind: "tag"; index?: number }
  | { kind: "spriteInfo" }
  | { kind: "prefs" }
  | { kind: "shortcuts" }
  | { kind: "claudeHelp" }
  | { kind: "palette" }
  | { kind: "colorMode" }
  | { kind: "rotateHq" }
  | { kind: "history" }
  | { kind: "recovery" }
  | { kind: "normals" }
  | { kind: "rigCreate" }
  | { kind: "rigGenerate" };

export interface ToastState {
  id: number;
  title: string;
  kind?: "info" | "success" | "error";
  action?: { label: string; onClick: () => void };
}

export interface Recent { name: string; path: string; missing?: boolean }

export interface Checker {
  /** Pequeño 4, mediano 8 o grande 16 px de pantalla; «pixel»: un cuadro por píxel del sprite. */
  size: "small" | "medium" | "large" | "pixel";
  colors: "theme" | "dark" | "light" | "custom";
  /** Colores propios (solo con «custom»). */
  a: string;
  b: string;
}

export interface AppState {
  docs: Doc[];
  /** null = Inicio. */
  activeId: string | null;
  tool: ToolId;
  fg: string;
  bg: string;
  brushSize: number;
  brushShape: "square" | "circle" | "line";
  /** Pincel de línea: grados, 0 horizontal, 90 vertical. */
  brushAngle: number;
  /** Pincel con dibujo propio (lápiz y borrador), y si el dibujo está fijo en el lienzo. */
  brushImage: BrushImage | null;
  brushPattern: boolean;
  brushes: SavedBrush[];
  /** Bote: 0 = solo el mismo color; hasta 255. */
  tolerance: number;
  unit: Unit;
  pixelPerfect: boolean;
  filled: boolean;
  /** Rectángulo: radio de las esquinas, en unidades del pincel. */
  cornerRadius: number;
  /** Relleno del contorno y del polígono. */
  closedFilled: boolean;
  contiguous: boolean;
  /** Bote: 8 vecinos, decidir por todas las capas visibles, no salir de la celda. */
  fillDiagonal: boolean;
  fillAllLayers: boolean;
  fillStopAtGrid: boolean;
  /** Varita: las mismas opciones que el bote, pero suyas. */
  wand: { tolerance: number; contiguous: boolean; diagonal: boolean; allLayers: boolean; stopAtGrid: boolean };
  /** Degradado: forma, lado de la matriz de tramado (0 = mezclar) y si acaba en transparente. */
  gradient: { radial: boolean; dither: 0 | 2 | 4 | 8; toTransparent: boolean };
  /** Opacidad de la herramienta, 0–255 (lápiz, borrador, formas y bote). */
  toolOpacity: number;
  ink: "compose" | "replace" | "lock_alpha" | "shade";
  /** Qué cambia la presión del lápiz de una tableta, y desde dónde: tamaño en
   * unidades del pincel y opacidad en %, sin apretar. */
  pressure: { size: boolean; opacity: boolean; minSize: number; minOpacity: number };
  /** Simetría: h refleja de izquierda a derecha (eje vertical), v de arriba abajo.
   * down y up: en diagonal (↘ y ↗), por donde se cruzan los otros dos ejes.
   * x e y: posición del eje en medios píxeles; null = en el centro. */
  symmetry: { h: boolean; v: boolean; down: boolean; up: boolean; x: number | null; y: number | null };
  /** Modo mosaico: el sprite se repite alrededor y se pinta de un borde al otro. */
  tiled: "off" | "x" | "y" | "both";
  /** Escala de la interfaz (1 = 100 %). */
  uiScale: number;
  /** Modelo del selector de color: HSL (por defecto) o RGB. */
  pickerMode: "hsl" | "rgb";
  /** «Nuevo sprite»: ancho y alto guardan la proporción. */
  linkSize: boolean;
  /** Cuál de los dos colores edita el selector. */
  colorTarget: "fg" | "bg";
  /** Mis paletas, y si el gestor está abierto (y por dónde). */
  palettes: SavedPalette[];
  paletteManager: "list" | "ramp" | null;
  /** Claude puede usar la app abierta (puente local). */
  claudeLive: boolean;
  /** Qué conexión enseña Ajustes: con la app abierta (por defecto) o con archivos. */
  claudeMode: "live" | "files";
  selectMode: SelectMode;
  /** El marco se ciñe a los objetos de dentro (selección mágica). */
  magicSelect: boolean;
  clipboard: Clip | null;
  /** Frames, capas o cels copiados, si es lo último que se copió. */
  timelineClip: TimelineClip | null;
  /** `snap`: lo que se arrastra se ajusta a las celdas. */
  grid: { show: boolean; size: number; pixel: boolean; sub: boolean; snap: boolean };
  onion: boolean;
  /** Papel cebolla (S18): cuántos frames a cada lado, opacidad del más cercano (%) y tinte rojo / azul. */
  onionPrev: number;
  onionNext: number;
  onionOpacity: number;
  onionTint: boolean;
  /** Tinte al revés: azul los anteriores y rojo los siguientes. */
  onionSwap: boolean;
  /** Celdas de la timeline: un punto, o una miniatura de lo dibujado. */
  cells: "dots" | "small" | "large";
  /** Damero de transparencia: tamaño del cuadro y colores. */
  checker: Checker;
  /** Girar lo seleccionado con RotSprite (más limpio) o rápido (píxel más cercano). */
  rotsprite: boolean;
  playing: boolean;
  /** Silueta: lo dibujado se ve en negro (el dibujo no cambia), todo o solo la capa activa. */
  silhouette: boolean;
  silhouetteLayer: boolean;
  /** Vista previa (S31): a cuánto está de la esquina de abajo a la derecha (px) y
   * cuánto mide en pantalla un píxel del sprite (`scale`; 0 = que quepa). `w` y `h`
   * son lo que mide flotando y `dockH`, su alto anclada a la derecha. */
  preview: { open: boolean; x: number; y: number; w: number; h: number; scale: number; docked: boolean; dockH: number; silhouette: boolean };
  previewPlaying: boolean;
  /** Ancho elegido para el panel derecho (px); si la ventana no da para tanto, cede. */
  panelWidth: number;
  theme: Theme;
  wheelZooms: boolean;
  keymap: Keymap;
  dialog: DialogState | null;
  palette: boolean;
  /** Paso de la guía de primeros pasos (null = cerrada) y si ya se vio. */
  guide: number | null;
  guideSeen: boolean;
  status: string | null;
  toast: ToastState | null;
  recent: Recent[];
  /** Copias sin guardar de una sesión anterior. */
  recovery: Backup[];
  hover: { x: number; y: number } | null;
  /** Capas de tiles (ver state/tiles.ts): las herramientas ponen tiles enteros o pintan píxeles… */
  tileMode: "pixels" | "tiles";
  /** …y lo pintado pasa a los tiles buscando el igual, cambiando el tile de la celda o creando uno siempre. */
  tilePixelMode: "auto" | "manual" | "stack";
  /** El tile del lápiz en modo tiles: TileRef, con sus volteos. */
  tile: number;
}

const prefs = (() => {
  try {
    return JSON.parse(localStorage.getItem("spritefox.prefs") ?? "{}") as Partial<AppState>;
  } catch {
    return {};
  }
})();

export const useApp = create<AppState>(() => ({
  docs: [],
  activeId: null,
  tool: "pencil",
  fg: "#6fcf6a",
  bg: "#000000",
  brushSize: 1,
  brushShape: "square",
  brushAngle: 45,
  brushImage: null,
  brushPattern: false,
  brushes: [],
  tolerance: 0,
  unit: "pixel",
  // Apagado por defecto: encendido, las esquinas desaparecen mientras se dibuja.
  pixelPerfect: prefs.pixelPerfect ?? false,
  filled: false,
  cornerRadius: 0,
  closedFilled: true,
  contiguous: true,
  fillDiagonal: false,
  fillAllLayers: false,
  fillStopAtGrid: false,
  wand: { tolerance: 0, contiguous: true, diagonal: false, allLayers: false, stopAtGrid: false },
  gradient: { radial: false, dither: 0, toTransparent: false },
  toolOpacity: 255,
  ink: "compose",
  pressure: { size: false, opacity: false, minSize: 1, minOpacity: 10, ...prefs.pressure },
  symmetry: { h: false, v: false, down: false, up: false, x: null, y: null },
  tiled: "off",
  uiScale: prefs.uiScale ?? 1,
  pickerMode: prefs.pickerMode ?? "hsl",
  linkSize: prefs.linkSize ?? false,
  colorTarget: "fg",
  palettes: [],
  paletteManager: null,
  claudeLive: prefs.claudeLive ?? true,
  claudeMode: prefs.claudeMode ?? "live",
  selectMode: "replace",
  magicSelect: false,
  clipboard: null,
  timelineClip: null,
  grid: { show: true, size: 8, pixel: true, sub: true, snap: false, ...prefs.grid },
  onion: false,
  onionPrev: prefs.onionPrev ?? 1,
  onionNext: prefs.onionNext ?? 1,
  onionOpacity: prefs.onionOpacity ?? 30,
  onionTint: prefs.onionTint ?? false,
  onionSwap: prefs.onionSwap ?? false,
  cells: prefs.cells ?? "dots",
  checker: { size: "medium", colors: "theme", a: "#404044", b: "#535357", ...prefs.checker },
  rotsprite: prefs.rotsprite ?? false,
  playing: false,
  silhouette: false,
  silhouetteLayer: false,
  preview: { open: false, x: 16, y: 16, w: 200, h: 136, scale: 1, docked: false, dockH: 160, silhouette: false, ...prefs.preview },
  previewPlaying: true,
  panelWidth: prefs.panelWidth ?? 240,
  theme: prefs.theme ?? "dark",
  wheelZooms: prefs.wheelZooms ?? false,
  keymap: prefs.keymap ?? {},
  dialog: null,
  palette: false,
  guide: null,
  // Quien ya usaba SpriteFox no la ve: la tiene en Ayuda.
  guideSeen: prefs.guideSeen ?? Object.keys(prefs).length > 0,
  status: null,
  toast: null,
  recent: prefs.recent ?? [],
  recovery: [],
  hover: null,
  tileMode: "pixels",
  tilePixelMode: "auto",
  tile: 1,
}));

useApp.subscribe((s, p) => {
  const keys = ["theme", "grid", "recent", "wheelZooms", "pixelPerfect", "onionPrev", "onionNext", "onionOpacity", "onionTint", "onionSwap", "checker", "uiScale", "pickerMode", "linkSize", "claudeLive", "claudeMode", "guideSeen", "preview", "keymap", "rotsprite", "cells", "pressure", "panelWidth"] as const;
  if (keys.some((k) => s[k] !== p[k])) {
    overThumbs(() => localStorage.setItem("spritefox.prefs", JSON.stringify(Object.fromEntries(keys.map((k) => [k, s[k]])))));
  }
  if (s.recent !== p.recent) keepThumbsOf(s.recent);
});

const set = useApp.setState;
const get = useApp.getState;

export const activeDoc = (s: AppState = get()) => s.docs.find((d) => d.id === s.activeId) ?? null;
export const useDoc = () => useApp((s) => s.docs.find((d) => d.id === s.activeId) ?? null);

export function patchDoc(id: string, patch: Partial<Doc>) {
  set((s) => ({ docs: s.docs.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));
}

/** Relee los metadatos del motor y corrige frame y capa si ya no existen. */
export function refresh(id: string) {
  const d = get().docs.find((x) => x.id === id);
  if (!d) return;
  const meta = readMeta(d.engine);
  const frame = Math.min(d.frame, meta.frames.length - 1);
  const layer = meta.layers.some((l) => l.id === d.layer) ? d.layer : topImageLayer(meta);
  const last = meta.frames.length - 1;
  const range = d.range && d.range[0] <= last ? ([d.range[0], Math.min(d.range[1], last)] as [number, number]) : null;
  // Capas elegidas que ya no existen (deshacer, borrar…).
  const alive = d.layers?.filter((x) => meta.layers.some((l) => l.id === x)) ?? [];
  const layers = alive.length === d.layers?.length ? d.layers : alive.length > 1 ? alive : null;
  patchDoc(id, { meta, frame, layer: layers && !layers.includes(layer) ? layers[layers.length - 1] : layer, layers, range: range && range[0] < range[1] ? range : null });
}

const topImageLayer = (m: Meta) => [...m.layers].reverse().find((l) => l.kind === "image")?.id ?? m.layers[0].id;

export function say(msg: string) {
  set({ status: msg });
}

let toastId = 0;
export function toast(t: Omit<ToastState, "id">) {
  set({ toast: { ...t, id: ++toastId } });
}

/** Ejecuta un comando del motor sobre el documento activo y refresca. Los errores van a la barra de estado. */
export function run<T>(fn: (d: Doc) => T): T | undefined {
  const d = activeDoc();
  if (!d) return;
  try {
    const r = fn(d);
    refresh(d.id);
    return r;
  } catch (e) {
    say(String((e as Error).message ?? e));
    refresh(d.id);
    return;
  }
}

/* ───────────── Documentos ───────────── */

let docCounter = 0;
let untitled = 0;

function fitZoom(m: Meta) {
  const [pw, ph] = shownSize(m);
  // Hueco del lienzo: la ventana menos barras laterales, timeline y márgenes.
  const vw = Math.max(320, window.innerWidth - 44 - (get().panelWidth - 32) - 64);
  const vh = Math.max(240, window.innerHeight - 38 - 36 - 36 - 176 - 24 - 64);
  const steps = ZOOM_STEPS.filter((z) => pw * z <= vw && ph * z <= vh);
  return steps.length ? steps[steps.length - 1] : ZOOM_STEPS[0];
}

export const ZOOM_STEPS = [1, 2, 3, 4, 6, 8, 12, 16, 20, 24, 32, 48, 64];

export const newName = () => `Sin título ${++untitled}`;

export function addDoc(engine: Engine, name: string, file?: { path: string | null; target: SaveTarget | null }) {
  const meta = readMeta(engine);
  const doc: Doc = {
    id: `doc-${++docCounter}`,
    engine,
    meta,
    name,
    path: file?.path ?? null,
    target: file?.target ?? null,
    frame: 0,
    layer: topImageLayer(meta),
    zoom: fitZoom(meta),
  };
  set((s) => ({ docs: [...s.docs, doc], activeId: doc.id, playing: false }));
  if (meta.subdivision === 1 && get().unit === "subpixel") set({ unit: "pixel" });
  return doc;
}

export function newSprite(w: number, h: number, bg: string, sub: number, mode: "rgba" | "grayscale" | "indexed" = "rgba") {
  const e = new Engine(w, h, bg, sub, newSeed(), mode);
  addDoc(e, newName());
}

export function openSample() {
  addDoc(Engine.sample(newSeed()), "maceta (ejemplo)");
}

export function openFromFile(f: OpenedFile) {
  const existing = f.path ? get().docs.find((d) => d.path === f.path) : null;
  if (existing) {
    set({ activeId: existing.id });
    return;
  }
  try {
    const e = Engine.open(f.bytes, newSeed());
    const isProject = !/\.(png|gif|ase\w*)$/i.test(f.name);
    addDoc(e, f.name, { path: isProject ? f.path : null, target: isProject && (f.path || f.handle) ? { name: f.name, path: f.path, handle: f.handle } : null });
    if (f.path) remember(f.path, e);
    const lost = e.lost();
    if (lost.length) toast({ kind: "info", title: `${f.name} se ha abierto sin ${new Intl.ListFormat("es", { type: "disjunction" }).format(lost)}.` });
  } catch (err) {
    toast({ kind: "error", title: `No se pudo abrir ${f.name}. ${String((err as Error).message ?? err)}` });
  }
}

export async function openDialog() {
  try {
    const files = await platform.openFiles();
    openAll(files);
    if (files.length === 1 && isImage(files[0])) void offerSequence(files[0]);
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

const isImage = (f: OpenedFile) => /\.png$/i.test(f.name);
const byName = (files: OpenedFile[]) => [...files].sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));

/* Secuencias: nave-01.png, nave-02.png… */

/** Lo que tienen en común los nombres si son los de una secuencia; null si no lo son. */
function sequenceName(files: OpenedFile[]): string | null {
  const m = files.map((f) => (isImage(f) ? /^(.*?)(\d+)$/.exec(stripExt(f.name)) : null));
  const prefix = m[0]?.[1];
  const numbers = new Set(m.map((x) => Number(x?.[2])));
  if (files.length < 2 || prefix === undefined || numbers.size < files.length || m.some((x) => x?.[1] !== prefix)) return null;
  return prefix.replace(/[\s._(-]+$/, "");
}

/** Abre varios archivos, cada uno en su pestaña; si son una secuencia, deja elegir. */
function openAll(files: OpenedFile[]) {
  if (sequenceName(files) !== null) startSequence(files, true);
  else files.forEach(openFromFile);
}

/** La animación que saldría de estas imágenes, con cada frame a 100 ms si no se dice otra cosa. */
export function sequenceSprite(files: OpenedFile[], ms = 100): Engine {
  const bytes = new Uint8Array(files.reduce((n, f) => n + f.bytes.length, 0));
  files.reduce((at, f) => (bytes.set(f.bytes, at), at + f.bytes.length), 0);
  return Engine.open_sequence(bytes, new Uint32Array(files.map((f) => f.bytes.length)), ms, newSeed());
}

/** Pasa a decidir cómo se abre la secuencia. Van por orden de nombre. */
function startSequence(list: OpenedFile[], apart: boolean) {
  const bad: string[] = [];
  const sizes = new Set<string>();
  const files = byName(list).filter((f) => {
    try {
      const e = Engine.open(f.bytes, newSeed());
      const m = readMeta(e);
      sizes.add(`${m.width}×${m.height}`);
      e.free();
      return true;
    } catch {
      bad.push(f.name);
      return false;
    }
  });
  if (bad.length) toast({ kind: "error", title: `No se pudo abrir ${bad.join(", ")}.` });
  if (files.length < 2) {
    files.forEach(openFromFile);
    return;
  }
  try {
    const name = sequenceName(files) || newName();
    set({ dialog: { kind: "sequence", name, files, sprite: sequenceSprite(files), mixed: sizes.size > 1, apart } });
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** Si junto a la imagen abierta están las demás de su secuencia, ofrece abrirlas con ella. */
async function offerSequence(f: OpenedFile) {
  const paths = f.path ? await platform.sequence(f.path) : [];
  if (!paths.length) return;
  toast({
    kind: "info",
    title: `${f.name} es una de ${paths.length} imágenes numeradas`,
    action: { label: "Abrir como animación", onClick: () => void openPaths(paths) },
  });
}

async function openPaths(paths: string[]) {
  try {
    startSequence(await Promise.all(paths.map((p) => platform.readPath(p))), false);
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** Elige las imágenes: varias, o una de las numeradas y SpriteFox busca las demás. */
export async function openSequence() {
  try {
    const files = await platform.openFiles("image");
    if (files.length > 1) return startSequence(files, false);
    if (!files.length) return;
    const paths = files[0].path ? await platform.sequence(files[0].path) : [];
    if (paths.length) await openPaths(paths);
    else toast({ kind: "info", title: platform.native ? `No hay más imágenes numeradas junto a ${files[0].name}. Elige varias a la vez.` : "Elige varias imágenes a la vez." });
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/**
 * Cada imagen en su capa: en el sprite activo o, sin ninguno abierto, en uno
 * nuevo. Por orden de nombre, la primera debajo.
 */
export function addAsLayers(files: OpenedFile[]) {
  const imgs: { name: string; w: number; h: number; px: Uint8ClampedArray }[] = [];
  const bad: string[] = [];
  for (const f of byName(files)) {
    try {
      const e = Engine.open(f.bytes, newSeed());
      const { width: w, height: h } = readMeta(e);
      imgs.push({ name: stripExt(f.name), w, h, px: framePixels(e, 0).slice() });
      e.free();
    } catch {
      bad.push(f.name);
    }
  }
  if (bad.length) toast({ kind: "error", title: `No se pudo abrir ${bad.join(", ")}.` });
  if (!imgs.length) return;
  const names = JSON.stringify(imgs.map((i) => i.name));
  const sizes = new Uint32Array(imgs.flatMap((i) => [i.w, i.h]));
  const data = new Uint8Array(imgs.reduce((n, i) => n + i.px.length, 0));
  imgs.reduce((at, i) => (data.set(i.px, at), at + i.px.length), 0);
  const d = activeDoc();
  try {
    if (!d) {
      addDoc(Engine.from_images(names, sizes, data, newSeed()), imgs.length === 1 ? imgs[0].name : newName());
      return;
    }
    const ids = d.engine.add_images(d.layer, d.frame, names, sizes, data);
    refresh(d.id);
    patchDoc(d.id, { layer: ids[ids.length - 1], layers: null });
    if (bad.length) return;
    const one = imgs.length === 1;
    const rev = d.engine.revision();
    toast({
      kind: "info",
      title: one ? `${imgs[0].name}, añadida en una capa nueva` : `${imgs.length} imágenes, cada una en su capa`,
      action: {
        label: one ? "Abrir aparte" : sequenceName(files) !== null ? "Abrir como animación" : "Abrir por separado",
        onClick: () => {
          // Solo se quitan si desde entonces no se ha hecho nada más.
          if (d.engine.revision() === rev) d.engine.undo();
          refresh(d.id);
          openAll(files);
        },
      },
    });
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

export async function openAsLayers() {
  try {
    const files = await platform.openFiles("image");
    if (files.length) addAsLayers(files);
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** Elige la hoja y pasa a decidir cómo se corta. */
export async function importSheet() {
  try {
    const [f] = await platform.openFiles("sprite", false);
    if (f) set({ dialog: { kind: "importSheet", name: f.name, sheet: Engine.open(f.bytes, newSeed()) } });
  } catch (err) {
    toast({ kind: "error", title: `No se pudo abrir la imagen. ${String((err as Error).message ?? err)}` });
  }
}

/** Soltados en la ventana: los proyectos se abren; las imágenes, con un sprite abierto, entran como capas. */
/** El sistema pide abrir estos archivos: cada uno en su pestaña. */
export async function openRequested(paths: string[]) {
  const files: OpenedFile[] = [];
  for (const p of paths) {
    try {
      files.push(await platform.readPath(p));
    } catch (err) {
      toast({ kind: "error", title: `No se pudo abrir ${baseName(p)}. ${String((err as Error).message ?? err)}` });
    }
  }
  openAll(files);
  if (files.length === 1 && isImage(files[0])) void offerSequence(files[0]);
}

export function dropFiles(files: OpenedFile[]) {
  const layers = activeDoc() ? files.filter(isImage) : [];
  if (layers.length) addAsLayers(layers);
  openAll(files.filter((f) => !layers.includes(f)));
}

export async function openRecent(r: Recent) {
  try {
    openFromFile(await platform.readPath(r.path));
  } catch {
    set((s) => ({ recent: s.recent.map((x) => (x.path === r.path ? { ...x, missing: true } : x)) }));
  }
}

/** Pasa a ser el más reciente; `engine`, lo que hay en el archivo. */
export function remember(path: string, engine: Engine) {
  set((s) => ({ recent: [{ name: baseName(path), path }, ...s.recent.filter((r) => r.path !== path)].slice(0, 8) }));
  keepThumb(path, engine);
}

export function forgetRecent(path: string) {
  set((s) => ({ recent: s.recent.filter((r) => r.path !== path) }));
}

export { saveDoc } from "./save";

export function closeDoc(id: string, force = false) {
  const d = get().docs.find((x) => x.id === id);
  if (!d) return;
  if (!force && d.meta.dirty) {
    set({ activeId: id, dialog: { kind: "unsaved", docId: id, then: "close" } });
    return;
  }
  set((s) => {
    const i = s.docs.findIndex((x) => x.id === id);
    const docs = s.docs.filter((x) => x.id !== id);
    const activeId = s.activeId === id ? (docs[Math.min(i, docs.length - 1)]?.id ?? null) : s.activeId;
    return { docs, activeId, playing: false };
  });
  d.engine.free();
}

/**
 * ¿Se puede cerrar la app? Si hay cambios sin guardar, pregunta por el primero.
 * `discard`: los que ya se ha dicho que no se guardan. Siguen abiertos hasta el
 * final, por si se cancela.
 */
export function requestQuit(discard: string[] = []): boolean {
  const dirty = get().docs.find((d) => d.meta.dirty && !discard.includes(d.id));
  if (!dirty) return true;
  set({ activeId: dirty.id, dialog: { kind: "unsaved", docId: dirty.id, then: "quit", discard } });
  return false;
}

/* ───────────── Edición ───────────── */

export function undo() {
  const d = activeDoc();
  if (!d) return;
  const label = d.engine.undo();
  refresh(d.id);
  say(label ? `Deshecho: ${label}` : "No hay nada que deshacer");
}

export function redo() {
  const d = activeDoc();
  if (!d) return;
  const label = d.engine.redo();
  refresh(d.id);
  say(label ? `Rehecho: ${label}` : "No hay nada que rehacer");
}

/** Cambia de frame. Navegar deshace la selección de frames, salvo que se pida conservarla (reproducción). */
export function flipView() {
  const d = activeDoc();
  if (!d) return;
  patchDoc(d.id, { flipped: !d.flipped });
  say(d.flipped ? "Vista normal" : "Vista en espejo: el dibujo no cambia");
}

export function setFrame(f: number, keepRange = false) {
  const d = activeDoc();
  if (!d) return;
  const n = d.meta.frames.length;
  patchDoc(d.id, { frame: ((f % n) + n) % n, ...(keepRange ? {} : { range: null }) });
}

/** Frames sobre los que actúan duración, borrar y mover: la selección o el frame actual. */
export function frameSpan(d: Doc): [number, number] {
  return d.range ?? [d.frame, d.frame];
}

export function setLayer(id: number) {
  const d = activeDoc();
  if (d) patchDoc(d.id, { layer: id, layers: null });
}

/** Capas sobre las que actúan mover, transformar, copiar y combinar: las elegidas o la activa. */
export function chosenLayers(d: Doc): number[] {
  return d.layers ?? [d.layer];
}

/** Los cels elegidos (capas × frames) que pueden tener opacidad propia: los que hay, menos los del fondo. */
export function chosenCels(d: Doc) {
  const [a, b] = frameSpan(d);
  const layers = chosenLayers(d).filter((id) => !d.meta.layers.find((l) => l.id === id)?.is_background);
  return d.meta.cels.filter((c) => !c.empty && layers.includes(c.layer) && c.frame >= a && c.frame <= b);
}

/** ⇧ + clic en una capa: la añade a las elegidas o la quita. */
export function toggleLayerChoice(id: number) {
  const d = activeDoc();
  if (!d) return;
  const cur = chosenLayers(d);
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  if (next.length === 0) return;
  patchDoc(d.id, { layer: next.includes(d.layer) ? d.layer : next[next.length - 1], layers: next.length > 1 ? next : null });
}

/** Combina: las capas elegidas si hay varias; si no, la activa con la de abajo. */
export function mergeLayers(mode: "auto" | "down" | "visible" = "auto") {
  const d = activeDoc();
  if (!d) return;
  const chosen = chosenLayers(d);
  const group = d.meta.layers.find((l) => l.id === d.layer)?.kind === "group";
  const id = run((x) =>
    mode === "visible" ? x.engine.layers_merge_visible()
    : mode === "auto" && (chosen.length > 1 || group) ? x.engine.layers_merge(JSON.stringify(chosen))
    : x.engine.layer_merge_down(x.layer));
  if (id !== undefined) {
    patchDoc(d.id, { layer: id, layers: null });
    say(mode === "visible" ? "Capas visibles combinadas" : chosen.length > 1 && mode === "auto" ? `${chosen.length} capas combinadas` : group ? "Grupo combinado en una capa" : "Combinada con la de abajo");
  }
}

export function addFrame(copy = true) {
  const d = activeDoc();
  if (!d) return;
  const f = run((x) => x.engine.frame_add(x.frame, copy));
  if (f !== undefined) patchDoc(d.id, { frame: f });
}

export function addLayer() {
  const d = activeDoc();
  if (!d) return;
  const id = run((x) => x.engine.layer_add(x.layer, false));
  if (id !== undefined) patchDoc(d.id, { layer: id });
}

/** Color frontal o de fondo, con su alfa si no es opaco. */
export function setColor(which: "fg" | "bg", hex: string) {
  set({ [which]: normColor(hex) } as Partial<AppState>);
}

/** Cambia la paleta por la de un archivo. */
export async function loadPalette() {
  const d = activeDoc();
  if (!d) return;
  try {
    const [f] = await platform.openFiles("palette", false);
    if (f) applyPalette(d.id, f.bytes, f.name);
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** Cambia la paleta del documento; `bytes` es un archivo de paleta. */
export function applyPalette(docId: string, bytes: Uint8Array, name: string) {
  const d = get().docs.find((x) => x.id === docId);
  if (!d) return;
  try {
    const n = d.engine.palette_read(bytes);
    refresh(d.id);
    toast({ kind: "success", title: `Paleta ${stripExt(name)}, ${n} ${n === 1 ? "color" : "colores"}` });
  } catch (err) {
    toast({ kind: "error", title: `No se pudo cargar ${name}. ${String((err as Error).message ?? err)}` });
  }
}

/** Guarda la paleta en un archivo; su extensión dice el formato. */
export async function savePalette() {
  const d = activeDoc();
  if (!d) return;
  try {
    const t = await platform.pickSave(`${stripExt(d.name)}.gpl`, "palette");
    if (!t) return;
    const format = /\.(pal|hex)$/i.exec(t.name)?.[1].toLowerCase() ?? "gpl";
    await platform.write(t, new TextEncoder().encode(d.engine.palette_write(format, stripExt(t.name))));
    toast({ kind: "success", title: `Paleta guardada en ${t.name}` });
  } catch (err) {
    toast({ kind: "error", title: `No se pudo guardar la paleta. ${String((err as Error).message ?? err)}` });
  }
}

export function addToPalette() {
  const s = get();
  run((d) => d.engine.set_palette_entry(d.meta.palette.length, withAlpha(s[s.colorTarget])));
}

export function zoomTo(z: number) {
  const d = activeDoc();
  if (d) patchDoc(d.id, { zoom: Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], z)) });
}

export function zoomStep(dir: 1 | -1) {
  const d = activeDoc();
  if (!d) return;
  const i = ZOOM_STEPS.findIndex((z) => z >= d.zoom);
  const cur = i < 0 ? ZOOM_STEPS.length - 1 : i;
  zoomTo(ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, cur + dir))]);
}

export function zoomFit() {
  const d = activeDoc();
  if (!d) return;
  resetPan(d.id);
  patchDoc(d.id, { zoom: fitZoom(d.meta) });
}
