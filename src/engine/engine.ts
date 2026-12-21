/**
 * Carga del motor (spritefox-core compilado a wasm) y tipos de sus metadatos.
 * Los píxeles no se copian a JS: se leen de la memoria del wasm tras render().
 */
import init, { Clip, Engine, brush_offsets, motion_presets, palette_colors, palette_file } from "./pkg/spritefox_wasm";

export { Clip, Engine, brush_offsets, motion_presets, palette_colors, palette_file };

let memory: WebAssembly.Memory | null = null;

export async function loadEngine() {
  if (!memory) memory = (await init()).memory;
}

/** Compone el frame y devuelve una vista (sin copia) de sus píxeles RGBA. Úsala enseguida. */
export function framePixels(e: Engine, frame: number, onion = false): Uint8ClampedArray<ArrayBuffer> {
  const ptr = onion ? e.render_onion(frame) : e.render(frame);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

/** Lo dibujado en el frame, en negro; con `layer`, solo lo de esa capa o grupo. */
export function silhouettePixels(e: Engine, frame: number, layer?: number): Uint8ClampedArray<ArrayBuffer> {
  const ptr = e.silhouette(frame, layer);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

/** Las normales del frame (RGBA; transparente donde no hay mapa). */
export function normalsPixels(e: Engine, frame: number): Uint8ClampedArray<ArrayBuffer> {
  const ptr = e.render_normals(frame);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

/** El frame con una luz de prueba sobre las normales. */
export function litPixels(e: Engine, frame: number, light: string, shading: string): Uint8ClampedArray<ArrayBuffer> {
  const ptr = e.render_lit(frame, light, shading);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

/** Cómo saldría el mapa de normales de la capa con esos ajustes, sin cambiar nada. */
export function normalsPreviewPixels(e: Engine, layer: number, frame: number, params: string): Uint8ClampedArray<ArrayBuffer> {
  const ptr = e.normals_preview(layer, frame, params);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

/** El frame con la luz (`opts`, JSON) puesta en esas capas. No cambia el documento. */
export function lightPixels(e: Engine, layers: number[], frame: number, opts: string): Uint8ClampedArray<ArrayBuffer> {
  const ptr = e.light_preview(Uint32Array.from(layers), frame, opts);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

/** Lo mismo que `framePixels`, pero solo con las capas que están por encima de `layer`. */
export function layersAbove(e: Engine, frame: number, layer: number): Uint8ClampedArray<ArrayBuffer> {
  const ptr = e.render_above(frame, layer);
  return new Uint8ClampedArray(memory!.buffer as ArrayBuffer, ptr, e.frame_len());
}

export const newSeed = () => Math.floor(Math.random() * 2 ** 52);

export interface LayerMeta {
  id: number;
  parent: number | null;
  kind: "image" | "group" | "reference" | "tilemap";
  name: string;
  visible: boolean;
  locked: boolean;
  is_background: boolean;
  continuous: boolean;
  collapsed: boolean;
  opacity: number;
  /** Recortada a la capa de abajo. */
  clip: boolean;
  /** No aparece en el papel cebolla. */
  onion_ignore: boolean;
  blend: BlendMode;
  depth: number;
  /** Solo en las de referencia. La caja va en píxeles finos; `turn`, en cuartos de vuelta a la derecha (tras voltear). */
  reference?: { key: string; image_width: number; image_height: number; x: number; y: number; w: number; h: number; flip: boolean; turn: number };
  /** Solo en las de tiles: el id de su tileset (ver `Meta.tilesets`). */
  tileset?: number;
  /** Si es un mapa de normales, de qué capa: no sale en el dibujo. */
  normal_of?: number;
}

/** Un tileset (ver docs/tilemaps.md). Los tiles se cuentan desde 0, el vacío. */
export interface TilesetMeta {
  id: number;
  name: string;
  /** Tamaño del tile en píxeles (sus imágenes miden tile_w·subdivision × tile_h·subdivision). */
  tile_w: number;
  tile_h: number;
  /** Con qué número se enseña el tile 1 (el primero no vacío). */
  base_index: number;
  /** Cuántos tiles tiene, contando el vacío. */
  count: number;
}

/**
 * Lo que guarda una celda de una capa de tiles: el número del tile en los bits
 * bajos y los volteos en los tres altos. Al enseñarlo se aplica primero la
 * diagonal, luego H y luego V.
 */
export type TileRef = number;
export const TILE_INDEX = 0x1fffffff;
export const TILE_FLIP_X = 0x80000000;
export const TILE_FLIP_Y = 0x40000000;
export const TILE_FLIP_D = 0x20000000;
/** El número del tile de un TileRef (sin volteos). */
export const tileIndex = (r: TileRef) => (r & TILE_INDEX) >>> 0;

/** Modos de fusión, en el orden del menú (los mismos nombres que en el motor). */
export const BLEND_MODES = [
  ["normal", "Normal"],
  ["darken", "Oscurecer"],
  ["multiply", "Multiplicar"],
  ["color_burn", "Quemar color"],
  ["lighten", "Aclarar"],
  ["screen", "Trama"],
  ["color_dodge", "Encender color"],
  ["addition", "Sumar"],
  ["overlay", "Superponer"],
  ["soft_light", "Luz suave"],
  ["hard_light", "Luz fuerte"],
  ["difference", "Diferencia"],
  ["exclusion", "Exclusión"],
  ["subtract", "Restar"],
  ["divide", "Dividir"],
  ["hue", "Tono"],
  ["saturation", "Saturación"],
  ["color", "Color"],
  ["luminosity", "Luminosidad"],
] as const;
export type BlendMode = (typeof BLEND_MODES)[number][0];
export const blendName = (b: BlendMode) => BLEND_MODES.find(([v]) => v === b)![1];

export interface CelMeta { layer: number; frame: number; linked: boolean; empty: boolean; /** 0–255 */ opacity: number }
export type Direction = "forward" | "reverse" | "ping_pong" | "ping_pong_reverse";
export interface TagMeta { name: string; from: number; to: number; direction: Direction; repeat: number; color: string }

export interface Meta {
  /** Resolución fina (sub-píxeles). */
  width: number;
  height: number;
  subdivision: 1 | 2 | 3 | 4;
  color_mode: "rgba" | "grayscale" | "indexed";
  grid: [number, number];
  /** Ancho y alto con que se ve cada píxel: [1, 1], [2, 1] o [1, 2]. */
  pixel_ratio: [number, number];
  /** Índice 0 = abajo. */
  layers: LayerMeta[];
  frames: { duration_ms: number }[];
  cels: CelMeta[];
  tags: TagMeta[];
  /** #rrggbbaa */
  palette: string[];
  /** Grupos de la paleta, por orden: cada uno llega hasta donde empieza el siguiente. */
  palette_groups: { id: number; name: string; start: number }[];
  /** Las demás paletas, por orden, y cuántas van antes que la del sprite. */
  palettes: { id: number; name: string; /** #rrggbbaa */ colors: string[] }[];
  palette_at: number;
  revision: number;
  dirty: boolean;
  undo_label: string | null;
  redo_label: string | null;
  /** Rectángulo de la selección, en píxeles finos. */
  selection: { x: number; y: number; w: number; h: number } | null;
  /** Contenido flotante (moviéndose, escalándose o girándose). */
  floating: Transform | null;
  /** Los tilesets del sprite, por orden. */
  tilesets: TilesetMeta[];
}

/** Caja de destino en píxeles finos antes de girar; giro en grados (horario) alrededor de (px, py). */
export interface Transform {
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
  px: number;
  py: number;
  flip_x: boolean;
  flip_y: boolean;
  /** Giro suavizado (RotSprite). Lo pone `setFloating`. */
  rotsprite?: boolean;
  /** Otro método de giro: «shear» o «dominant». Lo pone `setFloating`. */
  hq?: string | null;
}

/** Lo que ocupa el sprite al enseñarlo, en píxeles cuadrados: uno 2:1 cuenta el doble a lo ancho. */
export const shownSize = (m: Meta): [number, number] => [(m.width / m.subdivision) * m.pixel_ratio[0], (m.height / m.subdivision) * m.pixel_ratio[1]];

export const readMeta = (e: Engine): Meta => JSON.parse(e.meta());

/** #rrggbb(aa) → #rrggbb, para los controles de color (sin alfa por ahora). */
export const opaque = (hex: string) => hex.slice(0, 7).toLowerCase();
/** Forma corta de un color: #rrggbb si es opaco, #rrggbbaa si tiene alfa. */
export const normColor = (hex: string) => {
  const h = hex.toLowerCase();
  return h.length === 9 && h.endsWith("ff") ? h.slice(0, 7) : h;
};

/**
 * Colores para etiquetas. Son datos del documento (se guardan en el archivo),
 * no estilos de la interfaz. Los cuatro primeros son los que el motor asigna solo.
 */
export const TAG_COLORS = ["#6fcf6aff", "#c4693aff", "#71a1d0ff", "#d8b64aff", "#d0605eff", "#9a7bd0ff", "#4fb3a5ff", "#9a9a9aff"] as const;
export const TAG_COLOR_NAMES: Record<string, string> = {
  "#6fcf6aff": "Verde", "#c4693aff": "Teja", "#71a1d0ff": "Azul", "#d8b64aff": "Mostaza",
  "#d0605eff": "Rojo", "#9a7bd0ff": "Violeta", "#4fb3a5ff": "Turquesa", "#9a9a9aff": "Gris",
};
export const withAlpha = (hex: string) => (hex.length === 7 ? `${hex}ff` : hex);

/** El id de la paleta del sprite entre todas: los de las demás empiezan en 1. */
export const SPRITE_PALETTE = 0;

/** Un tramo de la paleta: los colores sin grupo (`id` null) o los de un grupo. */
export interface PaletteSection { id: number | null; name: string; start: number; colors: string[] }

/** La paleta por tramos; el primero es siempre el de sin grupo (puede estar vacío). */
export function paletteSections(m: Meta): PaletteSection[] {
  const heads = [{ id: null as number | null, name: "", start: 0 }, ...m.palette_groups];
  return heads.map((h, i) => ({ ...h, colors: m.palette.slice(h.start, heads[i + 1]?.start ?? m.palette.length).map(normColor) }));
}

/* ───────────── Esqueleto (ver crates/spritefox-core/src/rig.rs) ───────────── */

/** Cómo se va de una clave a la siguiente del mismo hueso. */
export type Ease = "smooth" | "linear" | "hold";
export type RotateMethod = "nearest" | "rotsprite" | "shear" | "dominant" | "edges";
/** Una pieza: una capa colgada de su articulación (en píxeles finos, en el frame de reposo). */
export interface BoneJson { id: number; layer: number; parent: number | null; joint: [number, number] }
/** Pose clave: giro en grados (horario) respecto del padre y desplazamiento en píxeles finos. */
export interface PoseKeyJson { frame: number; bone: number; angle: number; dx: number; dy: number; ease: Ease }
export interface RigJson { rest_frame: number; method: RotateMethod; bones: BoneJson[]; keys: PoseKeyJson[] }
export interface LocalPose { angle: number; dx: number; dy: number }
/** Lo que hizo «Generar frames»: frames escritos y conservados, cels bloqueados, si algo se recortó. */
export interface GenReport { written: number; kept: number; locked: number; clipped: boolean }
