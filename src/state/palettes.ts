/** Mis paletas: las guardadas sirven para todos los sprites. También las rampas y lo que se hace con los colores del sprite. */
import { palette_colors, palette_file, normColor, withAlpha } from "../engine/engine";
import { PALETTES } from "../engine/palettes";
import { platform, stripExt } from "../platform";
import { activeDoc, refresh, run, say, setColor, toast, undo, useApp, type Doc } from "./store";

export interface Palette {
  name: string;
  /** #rrggbb, o #rrggbbaa si no es opaco. */
  colors: string[];
  groups: { name: string; start: number }[];
}
export interface SavedPalette extends Palette { id: string }

const KEY = "spritefox.palettes";
const MAX_SAVED = 200;
const MAX_NAME = 64;

const isColor = (c: unknown) => typeof c === "string" && /^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(c);
const ok = (p: SavedPalette) =>
  typeof p.id === "string" && typeof p.name === "string" && !!p.name.trim() &&
  Array.isArray(p.colors) && p.colors.length >= 1 && p.colors.length <= 256 && p.colors.every(isColor) &&
  Array.isArray(p.groups) && p.groups.every((g) => typeof g.name === "string" && Number.isInteger(g.start) && g.start >= 0);

/** Las guardadas; lo que no se entienda se salta. */
function load(): SavedPalette[] {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as SavedPalette[]).filter((p) => {
      try {
        return ok(p);
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}

function store(palettes: SavedPalette[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(palettes));
  } catch {
    toast({ kind: "error", title: "No queda sitio para guardar más paletas." });
    return false;
  }
  useApp.setState({ palettes });
  return true;
}

useApp.setState({ palettes: load() });

const own = () => useApp.getState().palettes;
const clean = (name: string) => name.trim().slice(0, MAX_NAME);
const count = (n: number) => `${n} ${n === 1 ? "color" : "colores"}`;
export { count as colorCount };

/** Un nombre que no tenga ninguna de las mías: «Jardín», «Jardín 2»… */
export function freeName(name: string, except?: string): string {
  const taken = new Set(own().filter((p) => p.id !== except).map((p) => p.name.toLowerCase()));
  const base = clean(name) || "Paleta";
  let out = base;
  for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${base} ${i}`;
  return out;
}

/** La paleta del documento, como se guardaría. */
export const docPalette = (d: Doc): Palette => ({
  name: stripExt(d.name),
  colors: d.meta.palette.map(normColor),
  groups: d.meta.palette_groups.map(({ name, start }) => ({ name, start })),
});

export const BUILT_IN: Palette[] = PALETTES.map((p) => ({ name: p.name, colors: p.colors, groups: [] }));

export const sameColors = (a: string[], b: string[]) => a.length === b.length && a.every((c, i) => c === b[i]);
/** Cómo se llama la paleta de un sprite, si es una de las que hay. */
export const knownName = (colors: string[], mine: SavedPalette[]) => [...mine, ...BUILT_IN].find((p) => sameColors(p.colors, colors))?.name ?? null;

export function savePaletteAs(p: Palette): SavedPalette | null {
  if (own().length >= MAX_SAVED) {
    toast({ kind: "error", title: `Ya hay ${MAX_SAVED} paletas guardadas: borra alguna.` });
    return null;
  }
  const s = { ...p, id: crypto.randomUUID(), name: freeName(p.name) };
  return store([s, ...own()]) ? s : null;
}

export function renamePalette(id: string, name: string) {
  if (clean(name)) store(own().map((p) => (p.id === id ? { ...p, name: freeName(name, id) } : p)));
}

export function deletePalette(id: string) {
  const before = own();
  const i = before.findIndex((p) => p.id === id);
  if (i < 0 || !store(before.filter((p) => p.id !== id))) return;
  toast({
    title: `Paleta ${before[i].name} borrada`,
    action: { label: "Recuperar", onClick: () => { const now = own(); if (!now.some((p) => p.id === id)) store([...now.slice(0, i), before[i], ...now.slice(i)]); } },
  });
}

/** Pone en una de las mías los colores y los grupos del sprite. */
export function overwritePalette(id: string) {
  const d = activeDoc();
  if (!d || !d.meta.palette.length) return;
  const { colors, groups } = docPalette(d);
  const before = own();
  const p = before.find((x) => x.id === id);
  if (!p || !store(before.map((x) => (x.id === id ? { ...x, colors, groups } : x)))) return;
  toast({
    kind: "success", title: `${p.name} tiene ahora ${count(colors.length)}`,
    action: { label: "Deshacer", onClick: () => { store(own().map((x) => (x.id === id ? p : x))); } },
  });
}

const lines = (colors: string[]) => colors.map(withAlpha).join("\n");

/** El sprite pasa a usar esta paleta. */
export function usePalette(p: Palette) {
  const d = activeDoc();
  if (!d) return;
  try {
    d.engine.palette_load(lines(p.colors), JSON.stringify(p.groups.map((g) => [g.name, g.start])));
    refresh(d.id);
    toast({ kind: "success", title: `Paleta ${p.name}, ${count(p.colors.length)}`, action: { label: "Deshacer", onClick: undo } });
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
  }
}

/** Añade al sprite los colores que no tenga ya. */
export function addColors(colors: string[], after?: number) {
  const n = run((d) => d.engine.palette_extend(after, lines(colors)));
  if (n !== undefined) say(n ? `${n === 1 ? "Un color añadido" : `${n} colores añadidos`} a la paleta` : "La paleta ya tiene esos colores");
  return n;
}

/** Los colores del dibujo, del más usado al que menos; null si no se puede. */
export function drawnPalette(): Palette | null {
  const d = activeDoc();
  if (!d) return null;
  try {
    const colors = d.engine.used_colors().split("\n").filter(Boolean).map((c) => normColor(`#${c}`));
    if (!colors.length) {
      toast({ title: "El dibujo está vacío: aún no tiene colores." });
      return null;
    }
    return { name: `Colores de ${stripExt(d.name)}`, colors, groups: [] };
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
    return null;
  }
}

/** Guarda en las mías las paletas de uno o varios archivos. */
export async function importPalettes() {
  let files;
  try {
    files = await platform.openFiles("palette", true);
  } catch (err) {
    toast({ kind: "error", title: String((err as Error).message ?? err) });
    return;
  }
  const done: string[] = [];
  for (const f of [...files].reverse()) {
    try {
      const colors = palette_colors(f.bytes).split("\n").filter(Boolean).map((c) => normColor(`#${c}`));
      const p = savePaletteAs({ name: stripExt(f.name), colors, groups: [] });
      if (!p) return;
      done.push(p.name);
    } catch (err) {
      toast({ kind: "error", title: `No se pudo importar ${f.name}. ${String((err as Error).message ?? err)}` });
      return;
    }
  }
  if (done.length) toast({ kind: "success", title: done.length === 1 ? `${done[0]} está en tus paletas` : `${done.length} paletas importadas` });
}

export async function exportPalette(p: Palette) {
  try {
    const t = await platform.pickSave(`${p.name.replace(/[/\\:]/g, "-")}.gpl`, "palette");
    if (!t) return;
    const format = /\.(pal|hex)$/i.exec(t.name)?.[1].toLowerCase() ?? "gpl";
    await platform.write(t, new TextEncoder().encode(palette_file(lines(p.colors), format, stripExt(t.name))));
    toast({ kind: "success", title: `Paleta guardada en ${t.name}` });
  } catch (err) {
    toast({ kind: "error", title: `No se pudo guardar la paleta. ${String((err as Error).message ?? err)}` });
  }
}

/** Pasa al color siguiente (o anterior) de la paleta. */
export function stepColor(dir: 1 | -1) {
  const d = activeDoc();
  if (!d?.meta.palette.length) return;
  const s = useApp.getState();
  const colors = d.meta.palette.map(normColor);
  const i = colors.indexOf(s[s.colorTarget]);
  const to = i < 0 ? (dir > 0 ? 0 : colors.length - 1) : (i + dir + colors.length) % colors.length;
  setColor(s.colorTarget, colors[to]);
  say(`Color ${to}, ${colors[to]}`);
}

/* ───────────── Rampas ───────────── */

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** sRGB (0–255) → OKLab, donde pasos iguales se ven iguales. */
function toLab([r, g, b]: number[]): number[] {
  const [R, G, B] = [r, g, b].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function fromLab([L, a, b]: number[]): number[] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((v) => Math.round(Math.max(0, Math.min(1, fromLinear(v))) * 255));
}

/** `n` colores de `from` a `to`, los dos incluidos. */
export function ramp(from: string, to: string, n: number): string[] {
  const parse = (hex: string) => [1, 3, 5, 7].map((i) => parseInt(withAlpha(hex).slice(i, i + 2), 16));
  const [a, b] = [parse(from), parse(to)];
  const [A, B] = [toLab(a), toLab(b)];
  return Array.from({ length: n }, (_, i) => {
    if (i === 0) return normColor(from);
    if (i === n - 1) return normColor(to);
    const t = i / (n - 1);
    const rgb = fromLab(A.map((v, k) => v + (B[k] - v) * t));
    const alpha = Math.round(a[3] + (b[3] - a[3]) * t);
    return normColor("#" + [...rgb, alpha].map((v) => v.toString(16).padStart(2, "0")).join(""));
  });
}
