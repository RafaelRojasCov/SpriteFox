/**
 * La herramienta Luz: los focos, sus ajustes y la vista previa. Los focos van en
 * píxeles del sprite (con decimales); al motor se le pasan en píxeles finos.
 * La vista previa no es del documento: solo existe mientras la herramienta está
 * activa y se calcula en el motor (`light_preview`) sin tocar nada.
 */
import { create } from "zustand";
import { lightPixels } from "../engine/engine";
import { activeDoc, chosenLayers, refresh, say, useApp, type Doc, type ToolId } from "./store";

export interface LightSpec {
  x: number;
  y: number;
  /** A qué altura del dibujo, en píxeles. */
  height: number;
  /** Hasta dónde llega, en píxeles. */
  radius: number;
  /** 0–2 (1 = 100 %). */
  intensity: number;
  /** #rrggbb */
  color: string;
}

export type Scope = "layer" | "frame" | "all";
export const MAX_LIGHTS = 4;

export interface LightPreset {
  id: string;
  name: string;
  color: [number, number, number];
  intensity: number;
  radius: number;
  height: number;
  ambient: number;
  falloff: number;
  steps: number;
  dither: boolean;
  hue_shift: number;
}

interface Settings {
  ambient: number;
  falloff: number;
  steps: number;
  dither: boolean;
  volume: "flat" | "rounded";
  paletteOnly: boolean;
  hueShift: number;
  darken: boolean;
  /** 0 = no protege nada. */
  protect: number;
  selectionOnly: boolean;
  follow: boolean;
  scope: Scope;
  asLayer: boolean;
  /** El último ajuste preparado que se eligió, si no se ha tocado nada después. */
  preset: string | null;
  /** Lo del primer foco, en proporción al lienzo: es lo que se recuerda. */
  intensity: number;
  color: string;
  radiusFrac: number;
  heightFrac: number;
}

interface LightState extends Settings {
  docId: string | null;
  lights: LightSpec[];
  sel: number;
  /** La herramienta con la que se estaba antes de la luz. */
  back: ToolId;
  /** Lo último que dijo el motor si no pudo hacer la vista previa. */
  problem: string | null;
}

const KEY = "spritefox.light";

const DEFAULTS: Settings = {
  ambient: 1, falloff: 2, steps: 0, dither: false, volume: "rounded", paletteOnly: false, hueShift: 0, darken: false, protect: 0,
  selectionOnly: true, follow: false, scope: "layer", asLayer: false, preset: null,
  intensity: 1, color: "#ffffff", radiusFrac: 0.5, heightFrac: 0.5,
};

function saved(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    const out = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (typeof raw[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = raw[k];
    // Seguir el ratón no se recuerda: arrancar con el foco pegado al puntero desconcierta.
    out.follow = false;
    return out;
  } catch {
    return { ...DEFAULTS };
  }
}

export const useLight = create<LightState>(() => ({ ...saved(), docId: null, lights: [], sel: 0, back: "pencil", problem: null }));
export const setLight = useLight.setState;


const SETTINGS = Object.keys(DEFAULTS) as (keyof Settings)[];
useLight.subscribe((s, p) => {
  if (SETTINGS.every((k) => s[k] === p[k])) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(SETTINGS.map((k) => [k, s[k]]))));
  } catch {
    /* sin almacenamiento: no se recuerda y ya */
  }
});

export const side = (d: Doc) => Math.max(d.meta.width, d.meta.height) / d.meta.subdivision;

/** Un foco nuevo con lo último que se usó, en el centro del lienzo (o donde se diga). */
export function newLight(d: Doc, at?: { x: number; y: number }): LightSpec {
  const s = useLight.getState();
  const r = Math.max(2, Math.round(s.radiusFrac * side(d)));
  return {
    x: at?.x ?? d.meta.width / d.meta.subdivision / 2,
    y: at?.y ?? d.meta.height / d.meta.subdivision / 2,
    radius: r,
    height: Math.max(0, Math.round(s.heightFrac * r)),
    intensity: s.intensity,
    color: s.color,
  };
}

/** Pone los focos si es otro documento (o no hay ninguno). */
export function ensureLights(d: Doc) {
  const s = useLight.getState();
  if (s.docId === d.id && s.lights.length) return;
  setLight({ docId: d.id, lights: [newLight(d)], sel: 0, problem: null });
}

/** Cambia el foco elegido y recuerda sus proporciones para la próxima vez. */
export function patchLight(d: Doc, patch: Partial<LightSpec>) {
  const s = useLight.getState();
  const lights = s.lights.map((l, i) => (i === s.sel ? { ...l, ...patch } : l));
  const l = lights[s.sel];
  const remembered = s.sel === 0 ? { intensity: l.intensity, color: l.color, radiusFrac: l.radius / side(d), heightFrac: l.radius > 0 ? l.height / l.radius : 0 } : {};
  setLight({ lights, preset: null, ...remembered });
}

export function addLight(d: Doc) {
  const s = useLight.getState();
  if (s.lights.length >= MAX_LIGHTS) return;
  // Algo desplazado del anterior, para que se vea que es otro.
  const prev = s.lights[s.sel];
  const at = prev ? { x: prev.x + Math.max(2, prev.radius / 3), y: prev.y } : undefined;
  setLight({ lights: [...s.lights, newLight(d, at)], sel: s.lights.length, preset: null });
}

export function removeLight() {
  const s = useLight.getState();
  if (s.lights.length <= 1) return;
  setLight({ lights: s.lights.filter((_, i) => i !== s.sel), sel: Math.max(0, s.sel - 1), preset: null });
}

export function applyPreset(d: Doc, p: LightPreset) {
  const s = useLight.getState();
  const r = Math.max(2, Math.round(p.radius * side(d)));
  const first = s.lights[0] ?? newLight(d);
  const light: LightSpec = { ...first, radius: r, height: Math.round(p.height * r), intensity: p.intensity, color: rgbHex(p.color) };
  setLight({
    lights: [light], sel: 0, preset: p.id, ambient: p.ambient, falloff: p.falloff, steps: p.steps, dither: p.dither, hueShift: p.hue_shift, darken: true,
    intensity: p.intensity, color: light.color, radiusFrac: p.radius, heightFrac: p.height,
  });
}

const rgbHex = (c: number[]) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) || 0);

/** Los ajustes en el JSON que entiende el motor. */
export function engineOpts(d: Doc): string {
  const s = useLight.getState();
  const k = d.meta.subdivision;
  return JSON.stringify({
    lights: s.lights.map((l) => ({
      x: l.x * k, y: l.y * k, height: l.height * k, radius: l.radius * k, intensity: l.intensity, color: hexRgb(l.color),
    })),
    ambient: s.ambient,
    falloff: s.falloff,
    steps: s.steps,
    dither: s.dither,
    volume: s.volume,
    palette_only: s.paletteOnly || d.meta.color_mode === "indexed",
    hue_shift: s.hueShift,
    darken: s.darken,
    protect: s.protect,
    selection_only: s.selectionOnly,
  });
}

/** Las capas donde se pone la luz: las elegidas, o todas las de imagen si se pone en el frame o en todos. */
export function targets(d: Doc, scope = useLight.getState().scope): number[] {
  if (scope === "layer") return chosenLayers(d);
  return d.meta.layers.filter((l) => l.kind === "image" && l.normal_of == null).map((l) => l.id);
}

/** ¿Está la herramienta en marcha en este documento? */
export const lightOn = (d: Doc) => {
  const s = useApp.getState();
  return s.tool === "light" && s.activeId === d.id;
};

/** El frame con la luz puesta, o null si la herramienta no está en marcha o no se puede. */
export function lightPreview(d: Doc): Uint8ClampedArray<ArrayBuffer> | null {
  if (!lightOn(d)) return null;
  ensureLights(d);
  try {
    const px = lightPixels(d.engine, targets(d), d.frame, engineOpts(d));
    if (useLight.getState().problem) queueMicrotask(() => setLight({ problem: null }));
    return px;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (useLight.getState().problem !== msg) queueMicrotask(() => setLight({ problem: msg }));
    return null;
  }
}

/** ¿Tiene la capa activa un mapa de normales para ese frame? */
export function hasNormals(d: Doc): boolean {
  return chosenLayers(d).some((id) => d.meta.layers.some((l) => l.normal_of === id) && d.meta.cels.some((c) => c.frame === d.frame && !c.empty && d.meta.layers.some((l) => l.normal_of === id && l.id === c.layer)));
}

/** Sale de la herramienta: la vista previa desaparece y el documento queda como estaba. */
export function discardLight() {
  const { back } = useLight.getState();
  useApp.setState({ tool: back === "light" ? "pencil" : back });
}

export function applyLight(): boolean {
  const d = activeDoc();
  const s = useLight.getState();
  if (!d || !lightOn(d)) return false;
  const [from, to] = s.scope === "all" ? [0, d.meta.frames.length - 1] : [d.frame, d.frame];
  try {
    const changed = d.engine.light_apply(Uint32Array.from(targets(d)), from, to, engineOpts(d), s.asLayer);
    refresh(d.id);
    say(changed ? (s.asLayer ? "Luz puesta en una capa nueva" : "Luz aplicada") : "La luz no toca ningún píxel: nada cambió");
    if (changed) discardLight();
    return changed;
  } catch (e) {
    say(e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** Avisa de cualquier cambio que pida repintar el lienzo: los focos, sus ajustes o la herramienta. */
export function onLightChange(fn: () => void): () => void {
  const a = useLight.subscribe(() => useApp.getState().tool === "light" && fn());
  const b = useApp.subscribe((s, p) => {
    if ((s.tool === "light") !== (p.tool === "light") || (s.tool === "light" && s.activeId !== p.activeId)) fn();
  });
  return () => {
    a();
    b();
  };
}

let presetList: LightPreset[] | null = null;
export function presets(Engine: { light_presets(): string }): LightPreset[] {
  return (presetList ??= JSON.parse(Engine.light_presets()) as LightPreset[]);
}

if (import.meta.env.DEV) Object.assign(window, { __light: useLight, __lightOpts: engineOpts });
