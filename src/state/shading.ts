/**
 * Tinta de sombreado: la rampa por la que avanzan los píxeles. Son los colores
 * elegidos en la paleta o, si no hay ninguno, el grupo del color frontal.
 */
import { normColor, paletteSections } from "../engine/engine";
import { activeDoc, patchDoc, say, toast, useApp, type Doc, type ToolId } from "./store";

export interface Ramp {
  from: "chosen" | "group" | "none";
  /** El nombre del grupo. */
  group: string;
  colors: string[];
  /** Sus posiciones en la paleta. */
  at: number[];
}

/** Lo transparente no entra en una rampa, ni un color dos veces. */
function ramp(from: Ramp["from"], group: string, palette: string[], at: number[]): Ramp {
  const usable = at.filter((i, k) => !/^#.{6}00$/.test(palette[i]) && at.findIndex((j) => palette[j] === palette[i]) === k);
  return { from, group, colors: usable.map((i) => palette[i]), at: usable };
}

export function rampOf(d: Doc, fg: string): Ramp {
  const palette = d.meta.palette.map(normColor);
  const chosen = chosenAt(d);
  if (chosen.length) return ramp("chosen", "", palette, chosen);
  const i = palette.indexOf(fg);
  const g = paletteSections(d.meta).find((s) => s.id !== null && i >= s.start && i < s.start + s.colors.length);
  return g ? ramp("group", g.name, palette, g.colors.map((_, k) => g.start + k)) : { from: "none", group: "", colors: [], at: [] };
}

/** Dónde están en la paleta los colores elegidos (los que sigan en ella). */
export function chosenAt(d: Doc): number[] {
  const ramp = d.ramp ?? [];
  return ramp.length ? d.meta.palette.flatMap((c, i) => (ramp.includes(normColor(c)) ? [i] : [])) : [];
}

/** Cómo se llama la rampa, para enseñarla. */
export const rampName = (r: Ramp) =>
  r.from === "group" ? `Grupo ${r.group}` : r.from === "none" ? "Sin rampa" : r.colors.length === 1 ? "1 color elegido" : `${r.colors.length} colores elegidos`;

/** Elige colores de la paleta; sin ninguno, vuelve a valer el grupo. */
export function chooseColors(d: Doc, at: number[]) {
  const colors = [...new Set(at.map((i) => normColor(d.meta.palette[i])))];
  patchDoc(d.id, { ramp: colors });
  say(colors.length ? `${colors.length === 1 ? "Un color elegido" : `${colors.length} colores elegidos`} para sombrear` : "Ningún color elegido para sombrear");
}

/** Las que no pintan con una tinta. */
const NO_INK: ToolId[] = ["eraser", "bucket", "gradient", "pipette", "marquee", "lasso", "wand", "move", "hand", "zoom"];

export function startShading() {
  useApp.setState((s) => ({ ink: "shade", tool: NO_INK.includes(s.tool) ? "pencil" : s.tool }));
}

/** Pone o quita la tinta de sombreado. */
export function toggleShading() {
  const s = useApp.getState();
  const d = activeDoc();
  if (s.ink === "shade" && !NO_INK.includes(s.tool)) {
    useApp.setState({ ink: "compose" });
    say("Sin tinta de sombreado");
    return;
  }
  startShading();
  if (d && rampReady(d)) say(`Sombreado: ${rampName(rampOf(d, s.fg)).toLowerCase()}. Clic derecho, al revés`);
}

/** Si hay rampa para sombrear; si no, dice cómo elegirla. */
export function rampReady(d: Doc): boolean {
  if (rampOf(d, useApp.getState().fg).colors.length >= 2) return true;
  toast({ title: "Para sombrear, elige en la paleta dos colores o más: ⇧ clic para un tramo, ⌘ clic de uno en uno." });
  return false;
}
